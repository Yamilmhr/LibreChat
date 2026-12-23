import { Providers } from '@librechat/agents';
import { EModelEndpoint } from 'librechat-data-provider';
import type { ClientOptions } from '@librechat/agents';
import type { IUser } from '@librechat/data-schemas';
import type { ProviderConfigResult } from '~/endpoints/config/providers';
import type { EndpointDbMethods, OpenAIConfiguration } from '~/types';
import type { TurnSource } from '~/agents/scope';
import { createSafeUser, createSafeAgent } from '~/utils/env';
import { resolveRequestTenantId } from '~/middleware/tenant';
import { resolveConfigHeaders } from '~/utils/headers';
import { omitTitleOptions } from '~/agents/client';

/** Azure resolution reads an instance name that only some configs carry. */
type MaybeAzureConfig = ClientOptions & {
  azureOpenAIApiInstanceName?: string;
  configuration?: OpenAIConfiguration;
};

/** A small model call beside a conversation (an activity label, follow-up suggestions). */
export interface SideModel {
  provider: Providers;
  clientOptions: ClientOptions;
  /** Token config of the endpoint the side call runs on, for pricing. */
  endpointTokenConfig?: unknown;
  /** True when the side call runs on the conversation's own endpoint. */
  sameEndpoint?: boolean;
}

export interface BuildSideModelParams {
  req: TurnSource;
  /** The resolved config of the endpoint the side call runs on. */
  providerConfig: ProviderConfigResult;
  /** That endpoint's name. */
  endpoint: string;
  /** The conversation's own endpoint, to report `sameEndpoint`. */
  agentEndpoint: string;
  model?: string;
  /** The conversation's agent: the provider fallback and header placeholders. */
  agent: { id?: string; provider?: string; endpoint?: string; model?: string };
  /** Request-scoped ids for header placeholder resolution. */
  ids: { messageId?: string; conversationId?: string; parentMessageId?: string };
  db: EndpointDbMethods;
  /** Output cap that replaces the primary generation's caps. */
  maxOutputTokens: number;
}

/**
 * Resolves provider and sanitized client options for a side call, mirroring `titleConvo`: the
 * endpoint's options without the primary generation's thinking, streaming and output caps, a
 * small output cap of its own, and the request's header placeholders resolved.
 */
export async function buildSideModel({
  req,
  providerConfig,
  endpoint,
  agentEndpoint,
  model,
  agent,
  ids,
  db,
  maxOutputTokens,
}: BuildSideModelParams): Promise<SideModel> {
  const options = await providerConfig.getOptions({
    req,
    endpoint,
    model_parameters: { model },
    db,
  });
  const llmConfig = options.llmConfig as MaybeAzureConfig | undefined;
  let provider = (options.provider ??
    providerConfig.overrideProvider ??
    agent.provider) as Providers;
  if (endpoint === EModelEndpoint.azureOpenAI && llmConfig?.azureOpenAIApiInstanceName == null) {
    provider = Providers.OPENAI;
  } else if (
    endpoint === EModelEndpoint.azureOpenAI &&
    llmConfig?.azureOpenAIApiInstanceName != null &&
    provider !== Providers.AZURE
  ) {
    provider = Providers.AZURE;
  }
  /** Sanitized copy, exactly like the title path: the label often runs a
   *  DIFFERENT (cheaper) model than the primary generation, so
   *  primary-generation options must not ride along. `omitTitleOptions`
   *  drops thinking/streaming/output-cap keys that can make the label
   *  request fail outright on the substitute model — or spend extended
   *  thinking on a 4–9 word header and blow the settlement window. The
   *  `modelKwargs` output caps go for the same reason (copied, not mutated:
   *  `llmConfig` is shared with the memoized provider resolution). */
  const rawOptions = { ...(llmConfig ?? {}) } as MaybeAzureConfig & {
    maxTokens?: number;
    modelKwargs?: Record<string, unknown>;
    clientOptions?: { defaultHeaders?: unknown };
  };
  /** Top-level `maxTokens` too, exactly like the title path — it is not in
   *  `omitTitleOptions`, and a primary cap sized for the agent's model can
   *  be unsupported or absurd on the substitute label model. */
  delete rawOptions.maxTokens;
  if (rawOptions.modelKwargs != null) {
    const modelKwargs = { ...rawOptions.modelKwargs };
    delete modelKwargs.max_completion_tokens;
    delete modelKwargs.max_output_tokens;
    rawOptions.modelKwargs = modelKwargs;
  }
  /** The filter drops the Anthropic `clientOptions` carrier, so restore it
   *  WHENEVER it exists — by the SAME reference. It holds client
   *  CONSTRUCTION options, not generation parameters: proxy
   *  `defaultHeaders`, and for user-provided base URLs the SSRF-safe
   *  `fetchOptions` (guarded Undici dispatcher, `redirect: 'error'`).
   *  Restoring only when headers were present silently stripped those
   *  guards from label calls to user-controlled URLs, re-opening DNS
   *  rebinding/redirect paths the endpoint validation exists to block; the
   *  same-reference restore also lets `resolveConfigHeaders` mutate the
   *  object the client is actually built from. */
  const anthropicCarrier = rawOptions.clientOptions;
  const clientOptions = Object.fromEntries(
    Object.entries(rawOptions).filter(([key]) => !omitTitleOptions.has(key)),
  ) as MaybeAzureConfig & {
    clientOptions?: { defaultHeaders?: unknown };
    modelKwargs?: Record<string, unknown>;
  };
  if (anthropicCarrier != null && clientOptions.clientOptions == null) {
    clientOptions.clientOptions = anthropicCarrier;
  }
  /** Replace the stripped primary caps with a SMALL one — see
   *  {@link maxOutputTokens} — routed with the SAME model/API
   *  conversion as the OpenAI builder (endpoints/openai/llm.ts): GPT-5+
   *  rejects `max_tokens`, so its cap goes to `modelKwargs`
   *  (responses-API aware); o-series reasoning models get NO cap at all,
   *  matching the title path, since they reject `max_tokens` and have no
   *  stable kwargs cap across API surfaces (the 200-char persistence bound
   *  still applies); Google-family wrappers read `maxOutputTokens`. */
  const isGpt5Plus = model != null && /\bgpt-[5-9](?:\.\d+)?\b/i.test(model);
  const isOSeries = model != null && /\bo[1-9](?:[-.]|\b)/i.test(model);
  if (provider === Providers.GOOGLE || provider === Providers.VERTEXAI) {
    (clientOptions as { maxOutputTokens?: number }).maxOutputTokens = maxOutputTokens;
  } else if (isGpt5Plus) {
    const paramName =
      (rawOptions as { useResponsesApi?: boolean }).useResponsesApi === true
        ? 'max_output_tokens'
        : 'max_completion_tokens';
    clientOptions.modelKwargs = {
      ...(clientOptions.modelKwargs ?? {}),
      [paramName]: maxOutputTokens,
    };
  } else if (!isOSeries) {
    (clientOptions as { maxTokens?: number }).maxTokens = maxOutputTokens;
  }
  if (options.configOptions) {
    clientOptions.configuration = options.configOptions;
  }
  /** Resolve request-based header placeholders across provider-specific
   *  header locations, mirroring titleConvo — proxies that key on
   *  conversation/user metadata need them on label calls too. */
  resolveConfigHeaders({
    llmConfig: clientOptions,
    user: createSafeUser(req.user as IUser | undefined),
    tenantId: resolveRequestTenantId(req),
    body: ids,
    agent: createSafeAgent(agent),
  });
  return {
    provider,
    clientOptions: clientOptions as ClientOptions,
    /** Priced with the side call's endpoint rates, not the agent's. */
    endpointTokenConfig: options.endpointTokenConfig,
    sameEndpoint: endpoint === agentEndpoint,
  };
}
