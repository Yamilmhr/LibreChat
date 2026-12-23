import { logger } from '@librechat/data-schemas';
import { Constants, EModelEndpoint } from 'librechat-data-provider';
import { initializeModel, createMetadataAggregator } from '@librechat/agents';
import type { AppConfig, MessageTurn } from '@librechat/data-schemas';
import type { ClientOptions, Providers } from '@librechat/agents';
import type { TFollowUpsConfig } from 'librechat-data-provider';
import type { CollectedMetadataEntry } from '~/agents/activityLabels/host';
import type { EndpointTokenConfig } from '~/types/tokens';
import type { RecordUsageDeps } from '~/agents/usage';
import type { TurnSource } from '~/agents/scope';
import type { EndpointDbMethods } from '~/types';
import { mapCollectedMetadataToUsage } from '~/agents/activityLabels/host';
import { getBalanceConfig, getTransactionsConfig } from '~/app/config';
import { getProviderConfig } from '~/endpoints/config/providers';
import { buildFollowUpsPrompt, parseFollowUps } from './prompt';
import { recordCollectedUsage } from '~/agents/usage';
import { getSafeErrorMetadata } from '~/utils/errors';
import { buildSideModel } from '~/agents/sideModel';
import { answerText } from '~/agents/events/reply';
import { countTokens } from '~/utils/tokenizer';

/** Output cap for the suggestion call: a few short questions in JSON. */
const MAX_OUTPUT_TOKENS = 200;
/** Suggestion sets kept per server, so a reload does not pay for the same set again. */
const CACHE_SIZE = 500;

export type FollowUpsErrorCode = 'disabled' | 'not_found' | 'not_configured' | 'failed';

export type FollowUpsResult =
  | { ok: true; value: string[] }
  | { ok: false; error: { code: FollowUpsErrorCode } };

export interface FollowUpsTurn {
  conversationId: string;
  messageId: string;
  parentMessageId: string;
}

type Invokable = {
  invoke: (input: string, config?: object) => Promise<{ content?: unknown }>;
};

export interface FollowUpsDeps {
  /** Reads a reply and its question for the owner; `null` when the pair is not readable. */
  getMessageTurn: (params: FollowUpsTurn & { user: string }) => Promise<MessageTurn | null>;
  /** Key lookups for endpoints whose users supply their own keys. */
  db: EndpointDbMethods;
  /** Spends the call's tokens the way every other side call does. */
  usage: RecordUsageDeps;
  /** Builds the chat model; tests pass a fake. Default: `initializeModel`. */
  createModel?: (input: { provider: Providers; clientOptions: ClientOptions }) => Invokable;
}

export interface FollowUpsInput extends FollowUpsTurn {
  req: TurnSource & { config?: AppConfig };
  user: string;
  config: TFollowUpsConfig;
  signal?: AbortSignal;
}

/** Suggestions for one reply. */
export type FollowUpsService = (input: FollowUpsInput) => Promise<FollowUpsResult>;

function text(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((part) => (typeof part === 'string' ? part : ((part as { text?: unknown })?.text ?? '')))
    .filter((part): part is string => typeof part === 'string')
    .join('');
}

/** The endpoint and model the call runs on, or `null` when the config names none it can use. */
function target(
  config: TFollowUpsConfig,
  turn: MessageTurn,
  appConfig?: AppConfig,
): { endpoint: string; model?: string } | null {
  const endpoint = config.endpoint ?? turn.response.endpoint;
  if (!endpoint || endpoint === EModelEndpoint.agents) {
    return null;
  }
  if (config.model != null && config.model !== Constants.CURRENT_MODEL) {
    return { endpoint, model: config.model };
  }
  const endpoints = appConfig?.endpoints as Record<string, { titleModel?: string } | undefined>;
  const titleModel = endpoints?.[endpoint]?.titleModel;
  if (config.model == null && titleModel != null && titleModel !== Constants.CURRENT_MODEL) {
    return { endpoint, model: titleModel };
  }
  /** The reply's own model only fits when the call runs on the reply's endpoint. */
  if (endpoint !== turn.response.endpoint) {
    return config.model == null ? { endpoint } : null;
  }
  return { endpoint, model: turn.response.model };
}

/**
 * Suggests what the reader might ask after a reply: one small model call over the reply and
 * the question it answered, billed like a title. Results are kept per reply, so asking again
 * for the same reply costs nothing; a failed call is not kept, so a later ask can retry.
 */
export function createFollowUpsService(deps: FollowUpsDeps): FollowUpsService {
  const cache = new Map<string, string[]>();
  const createModel =
    deps.createModel ??
    ((input: { provider: Providers; clientOptions: ClientOptions }) =>
      initializeModel(input) as unknown as Invokable);

  function remember(key: string, value: string[]): void {
    cache.set(key, value);
    if (cache.size > CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest != null) {
        cache.delete(oldest);
      }
    }
  }

  async function bill(input: {
    user: string;
    turn: FollowUpsTurn;
    appConfig?: AppConfig;
    model?: string;
    provider: string;
    collected: CollectedMetadataEntry[];
    prompt: string;
    output: string;
    endpointTokenConfig?: EndpointTokenConfig;
  }): Promise<void> {
    let usage = mapCollectedMetadataToUsage(input.collected, input.provider).filter(
      (item) => (item.input_tokens ?? 0) > 0 || (item.output_tokens ?? 0) > 0,
    );
    if (usage.length === 0) {
      /** Local servers often report no usage; count it the way the title path's estimate does. */
      const [input_tokens, output_tokens] = await Promise.all([
        countTokens(input.prompt),
        countTokens(input.output),
      ]);
      usage = [{ input_tokens, output_tokens }];
    }
    await recordCollectedUsage(deps.usage, {
      user: input.user,
      conversationId: input.turn.conversationId,
      messageId: input.turn.messageId,
      collectedUsage: usage.map((item) => ({ ...item, model: input.model })),
      model: input.model,
      context: 'followups',
      balance: getBalanceConfig(input.appConfig),
      transactions: getTransactionsConfig(input.appConfig),
      endpointTokenConfig: input.endpointTokenConfig,
    });
  }

  return async function generate({
    req,
    user,
    config,
    signal,
    ...turn
  }: FollowUpsInput): Promise<FollowUpsResult> {
    if (!config.enabled) {
      return { ok: false, error: { code: 'disabled' } };
    }
    const key = `${user}:${turn.messageId}`;
    const cached = cache.get(key);
    if (cached != null) {
      return { ok: true, value: cached };
    }

    const pair = await deps.getMessageTurn({ user, ...turn });
    if (pair == null) {
      return { ok: false, error: { code: 'not_found' } };
    }
    const question = answerText(pair.request).trim();
    const answer = answerText(pair.response).trim();
    if (question.length === 0 || answer.length === 0) {
      remember(key, []);
      return { ok: true, value: [] };
    }

    const appConfig = req.config;
    const resolved = target(config, pair, appConfig);
    if (resolved == null) {
      return { ok: false, error: { code: 'not_configured' } };
    }

    let providerConfig: ReturnType<typeof getProviderConfig>;
    try {
      providerConfig = getProviderConfig({ provider: resolved.endpoint, appConfig });
    } catch (error) {
      logger.warn('[followups] Unknown endpoint', {
        endpoint: resolved.endpoint,
        ...getSafeErrorMetadata(error),
      });
      return { ok: false, error: { code: 'not_configured' } };
    }

    const prompt = buildFollowUpsPrompt({
      question,
      answer,
      count: config.count,
      maxChars: config.maxContextChars,
      template: config.prompt,
    });
    const timeout = AbortSignal.timeout(config.timeoutMs);
    const callSignal =
      signal != null && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeout])
        : timeout;

    let output: string;
    let model: Awaited<ReturnType<typeof buildSideModel>>;
    const { handleLLMEnd, collected } = createMetadataAggregator();
    try {
      model = await buildSideModel({
        req,
        providerConfig,
        endpoint: resolved.endpoint,
        agentEndpoint: pair.response.endpoint ?? resolved.endpoint,
        model: resolved.model,
        agent: { provider: resolved.endpoint, endpoint: resolved.endpoint, model: resolved.model },
        ids: turn,
        db: deps.db,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      });
      const chat = createModel({
        provider: model.provider,
        clientOptions: { ...model.clientOptions, streaming: false } as ClientOptions,
      });
      const response = await chat.invoke(prompt, {
        signal: callSignal,
        callbacks: [{ handleLLMEnd }],
      });
      output = text(response?.content);
    } catch (error) {
      if (signal?.aborted === true) {
        return { ok: false, error: { code: 'failed' } };
      }
      logger.warn('[followups] Suggestion call failed', {
        endpoint: resolved.endpoint,
        model: resolved.model,
        ...getSafeErrorMetadata(error),
      });
      return { ok: false, error: { code: 'failed' } };
    }

    await bill({
      user,
      turn,
      appConfig,
      model: resolved.model,
      provider: model.provider,
      collected: collected as CollectedMetadataEntry[],
      prompt,
      output,
      endpointTokenConfig: model.endpointTokenConfig as EndpointTokenConfig | undefined,
    }).catch((error: unknown) => {
      logger.error('[followups] Error recording usage', getSafeErrorMetadata(error));
    });

    const suggestions = parseFollowUps(output, config.count);
    remember(key, suggestions);
    return { ok: true, value: suggestions };
  };
}
