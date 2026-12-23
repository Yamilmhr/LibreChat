import { logger } from '@librechat/data-schemas';
import { Constants, inputTokensIncludesCache } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import type { TEndpoint } from 'librechat-data-provider';
import type { ActivityLabelLLM } from './runtime';
import type { EndpointDbMethods } from '~/types';
import type { TurnSource } from '~/agents/scope';
import { getProviderConfig } from '~/endpoints/config/providers';
import { buildSideModel } from '~/agents/sideModel';

/** Additive label fields may precede the rebuilt data-provider artifact in a
 * package-local typecheck, so keep the endpoint view structural here. */
type ActivityEndpoint = TEndpoint & {
  activityPhaseLabel?: boolean;
  activityPhaseModel?: string;
  activityPhaseEndpoint?: string;
  activityPhasePrompt?: string;
  activityPhaseMaxPerRun?: number;
  reasoningLabel?: boolean;
  reasoningLabelModel?: string;
  reasoningLabelEndpoint?: string;
  reasoningLabelPrompt?: string;
  reasoningLabelMinChars?: number;
  reasoningLabelUpdateChars?: number;
  reasoningLabelUpdateIntervalMs?: number;
  reasoningLabelMaxPerRun?: number;
};

/** Cache-token details in the LangChain-standard normalized shape. */
interface CacheTokenDetails {
  cache_read?: number;
  cache_creation?: number;
}

/** Aggregated LLM metadata entries (shape varies by provider SDK). */
export interface CollectedMetadataEntry {
  usage?: {
    prompt_tokens?: number;
    input_tokens?: number;
    inputTokens?: number;
    completion_tokens?: number;
    output_tokens?: number;
    outputTokens?: number;
    /** Anthropic raw usage. */
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
    /** OpenAI raw usage. */
    prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  };
  tokenUsage?: { promptTokens?: number; completionTokens?: number };
  usage_metadata?: {
    input_tokens?: number;
    output_tokens?: number;
    input_token_details?: CacheTokenDetails;
  };
}

export interface ActivityLabelUsage {
  input_tokens?: number;
  output_tokens?: number;
  /** Normalized cache tokens — `computeUsageCostUSD` and the transaction
   *  path read this shape first, so carrying it prices cached label calls
   *  at cache rates instead of the ordinary input rate (or not at all). */
  input_token_details?: CacheTokenDetails;
}

/**
 * Normalizes provider-specific aggregated metadata into the usage shape
 * `recordCollectedUsage` expects, cache-token details included — dropping
 * them made Anthropic cache tokens vanish from billing and charged OpenAI
 * cache reads at the full input rate. Mirrors the title path's inline
 * mapping otherwise.
 *
 * Raw Anthropic usage reports input apart from its cache counts and raw OpenAI
 * usage reports it with them inside, whichever provider served the call. The
 * input total is returned the way `provider` is billed, so the provider stamped
 * on the result must be the one passed here.
 */
export function mapCollectedMetadataToUsage(
  collected: CollectedMetadataEntry[],
  provider?: string,
): ActivityLabelUsage[] {
  const subset = inputTokensIncludesCache(provider);
  return collected.map((item) => {
    let input_tokens: number | undefined;
    let output_tokens: number | undefined;
    let cache_read: number | undefined;
    let cache_creation: number | undefined;
    if (item.usage) {
      input_tokens = item.usage.prompt_tokens ?? item.usage.input_tokens ?? item.usage.inputTokens;
      output_tokens =
        item.usage.completion_tokens ?? item.usage.output_tokens ?? item.usage.outputTokens;
      cache_read =
        item.usage.cache_read_input_tokens ?? item.usage.prompt_tokens_details?.cached_tokens;
      cache_creation =
        item.usage.cache_creation_input_tokens ??
        item.usage.prompt_tokens_details?.cache_write_tokens;
      const separate =
        item.usage.cache_read_input_tokens != null ||
        item.usage.cache_creation_input_tokens != null;
      const cached = (cache_read ?? 0) + (cache_creation ?? 0);
      if (input_tokens != null && separate && subset) input_tokens += cached;
      if (input_tokens != null && !separate && !subset)
        input_tokens = Math.max(0, input_tokens - cached);
    } else if (item.tokenUsage) {
      input_tokens = item.tokenUsage.promptTokens;
      output_tokens = item.tokenUsage.completionTokens;
    } else if (item.usage_metadata) {
      input_tokens = item.usage_metadata.input_tokens;
      output_tokens = item.usage_metadata.output_tokens;
      cache_read = item.usage_metadata.input_token_details?.cache_read;
      cache_creation = item.usage_metadata.input_token_details?.cache_creation;
    }
    return {
      input_tokens,
      output_tokens,
      ...(cache_read != null || cache_creation != null
        ? { input_token_details: { cache_read, cache_creation } }
        : {}),
    };
  });
}

/** The agent fields the label model resolution needs. */
export interface ActivityLabelAgent {
  id?: string;
  endpoint?: string;
  provider?: string;
  model?: string;
  model_parameters?: { model?: string };
}

export interface ResolveActivityLabelModelParams {
  req: TurnSource;
  agent: ActivityLabelAgent;
  /** The PUBLIC endpoint the request came in on (e.g. `agents`) when it
   *  differs from the agent's rewritten provider endpoint — its config block
   *  wins per field over the provider's. */
  publicEndpoint?: string;
  /** Request-scoped ids for header placeholder resolution. */
  ids: { messageId?: string; conversationId?: string; parentMessageId?: string };
  db: EndpointDbMethods;
}

/** Generation cap for label calls — ~25x the largest legitimate 4–9 word
 *  header, so truncation can never clip a real label. Replaces the stripped
 *  primary caps: with NO cap, a model that ignores the instruction (or is
 *  steered by injection in untrusted tool output) generates and BILLS its
 *  provider-default output on every batch; `normalizeLabelOutput` bounds
 *  only what persists, not what the provider generates. */
const LABEL_MAX_OUTPUT_TOKENS = 256;

/** Effective activity-label settings for one endpoint. */
export interface ResolvedActivityConfig {
  enabled: boolean;
  model?: string;
  endpoint?: string;
  prompt?: string;
  maxPerRun?: number;
  charLimit?: number;
}

/** Effective parent activity-phase settings for one endpoint. */
export interface ResolvedActivityPhaseConfig {
  enabled: boolean;
  model?: string;
  endpoint?: string;
  prompt?: string;
  maxPerRun?: number;
  charLimit?: number;
}

/** Effective live reasoning-label settings for one endpoint. */
export interface ResolvedReasoningLabelConfig {
  enabled: boolean;
  model?: string;
  endpoint?: string;
  prompt?: string;
  minChars?: number;
  updateChars?: number;
  updateIntervalMs?: number;
  maxPerRun?: number;
}

/**
 * Reads ONE endpoint setting, global-then-named, rather than picking a whole
 * config object — the same per-field resolution titles use
 * (`resolveTitleConfig`).
 *
 * Selecting wholesale means any `endpoints.all` block — even one carrying
 * nothing but `headers` — shadows the named/custom endpoint entirely, so a
 * single unrelated global setting silently hides every activity field AND the
 * `titleModel` fallback. Global still wins per field, so a real
 * `all.activityLabel` keeps overriding the endpoint.
 */
function pickEndpointField<K extends keyof ActivityEndpoint>(
  appConfig: AppConfig | undefined,
  endpoint: string,
  customEndpointConfig: Partial<ActivityEndpoint> | undefined,
  key: K,
  publicEndpoint?: string,
): ActivityEndpoint[K] | undefined {
  const endpoints = appConfig?.endpoints as
    | (Record<string, ActivityEndpoint | undefined> & { all?: ActivityEndpoint })
    | undefined;
  const all = endpoints?.all as Partial<ActivityEndpoint> | undefined;
  /** The PUBLIC endpoint the request came in on, when it differs from the
   *  backing provider. `initializeAgent` rewrites `agent.endpoint` to the
   *  provider (an agents-endpoint run backed by OpenAI reads `openAI`), so
   *  without this an admin's `endpoints.agents.activityLabel: true` — valid
   *  config, since `agentsEndpointSchema` inherits every activity field —
   *  is silently ignored. Public wins per field over the backing provider,
   *  mirroring how request-path options resolve. */
  const publicBlock =
    publicEndpoint != null && publicEndpoint !== endpoint
      ? (endpoints?.[publicEndpoint] as Partial<ActivityEndpoint> | undefined)
      : undefined;
  const named = (endpoints?.[endpoint] ?? customEndpointConfig) as
    | Partial<ActivityEndpoint>
    | undefined;
  return all?.[key] ?? publicBlock?.[key] ?? named?.[key];
}

export function resolveActivityConfig(
  appConfig: AppConfig | undefined,
  endpoint: string,
  customEndpointConfig?: Partial<TEndpoint>,
  publicEndpoint?: string,
): ResolvedActivityConfig {
  const pick = <K extends keyof ActivityEndpoint>(key: K): ActivityEndpoint[K] | undefined =>
    pickEndpointField(appConfig, endpoint, customEndpointConfig, key, publicEndpoint);
  return {
    enabled: pick('activityLabel') === true,
    model: pick('activityModel'),
    endpoint: pick('activityEndpoint'),
    prompt: pick('activityPrompt'),
    maxPerRun: pick('activityMaxPerRun'),
    charLimit: pick('activityCharLimit'),
    /** `titleModel` is the documented fallback below, not a field here. */
  };
}

export function resolveActivityPhaseConfig(
  appConfig: AppConfig | undefined,
  endpoint: string,
  customEndpointConfig?: Partial<TEndpoint>,
  publicEndpoint?: string,
): ResolvedActivityPhaseConfig {
  const pick = <K extends keyof ActivityEndpoint>(key: K): ActivityEndpoint[K] | undefined =>
    pickEndpointField(appConfig, endpoint, customEndpointConfig, key, publicEndpoint);
  return {
    enabled: pick('activityPhaseLabel') === true,
    model: pick('activityPhaseModel') ?? pick('activityModel'),
    endpoint: pick('activityPhaseEndpoint') ?? pick('activityEndpoint'),
    prompt: pick('activityPhasePrompt'),
    maxPerRun: pick('activityPhaseMaxPerRun'),
    charLimit: pick('activityCharLimit'),
  };
}

export function resolveReasoningLabelConfig(
  appConfig: AppConfig | undefined,
  endpoint: string,
  customEndpointConfig?: Partial<TEndpoint>,
  publicEndpoint?: string,
): ResolvedReasoningLabelConfig {
  const pick = <K extends keyof ActivityEndpoint>(key: K): ActivityEndpoint[K] | undefined =>
    pickEndpointField(appConfig, endpoint, customEndpointConfig, key, publicEndpoint);
  return {
    enabled: pick('reasoningLabel') === true,
    model: pick('reasoningLabelModel') ?? pick('activityModel'),
    endpoint: pick('reasoningLabelEndpoint') ?? pick('activityEndpoint'),
    prompt: pick('reasoningLabelPrompt'),
    minChars: pick('reasoningLabelMinChars'),
    updateChars: pick('reasoningLabelUpdateChars'),
    updateIntervalMs: pick('reasoningLabelUpdateIntervalMs'),
    maxPerRun: pick('reasoningLabelMaxPerRun'),
  };
}

/**
 * Resolves provider + client options for the label model, mirroring
 * `titleConvo`'s resolution. Model precedence: the endpoint's
 * `activityModel` > its `titleModel` > the agent's own model. When
 * `activityEndpoint` names a different endpoint, the label runs on THAT
 * endpoint's credentials (title parity); an unknown name falls back to the
 * agent's endpoint with a warning rather than failing the run.
 */
export async function resolveActivityLabelModel({
  req,
  agent,
  publicEndpoint,
  ids,
  db,
  phase = false,
  reasoning = false,
}: ResolveActivityLabelModelParams & {
  phase?: boolean;
  reasoning?: boolean;
}): Promise<ActivityLabelLLM> {
  const appConfig = req.config as AppConfig | undefined;
  const agentEndpoint = agent.endpoint ?? '';
  let providerConfig = getProviderConfig({ provider: agentEndpoint, appConfig });
  let activity: ResolvedActivityConfig | ResolvedActivityPhaseConfig | ResolvedReasoningLabelConfig;
  if (reasoning) {
    activity = resolveReasoningLabelConfig(
      appConfig,
      agentEndpoint,
      providerConfig.customEndpointConfig,
      publicEndpoint,
    );
  } else if (phase) {
    activity = resolveActivityPhaseConfig(
      appConfig,
      agentEndpoint,
      providerConfig.customEndpointConfig,
      publicEndpoint,
    );
  } else {
    activity = resolveActivityConfig(
      appConfig,
      agentEndpoint,
      providerConfig.customEndpointConfig,
      publicEndpoint,
    );
  }

  /**
   * Captured from the ORIGINATING endpoint, before any `activityEndpoint`
   * switch — matching how `titleConvo` reads its config. The documented
   * fallback is "this endpoint's `titleModel`", so reading it from the
   * destination instead would let an OpenAI endpoint configured with
   * `titleModel: claude-haiku` and `activityEndpoint: anthropic` fall through
   * to the OpenAI run model and send that name to Anthropic, failing every
   * label. The destination supplies credentials, not the model choice.
   */
  const originatingTitleModel = pickEndpointField(
    appConfig,
    agentEndpoint,
    providerConfig.customEndpointConfig,
    'titleModel',
    publicEndpoint,
  );
  let endpoint = agentEndpoint;
  if (activity.endpoint != null && activity.endpoint !== agentEndpoint) {
    try {
      providerConfig = getProviderConfig({ provider: activity.endpoint, appConfig });
      endpoint = activity.endpoint;
    } catch (error) {
      let endpointField = 'activityEndpoint';
      if (reasoning) {
        endpointField = 'reasoningLabelEndpoint';
      } else if (phase) {
        endpointField = 'activityPhaseEndpoint';
      }
      logger.warn(
        `[activityLabels] Unknown ${endpointField} "${activity.endpoint}", falling back to "${agentEndpoint}"`,
        error,
      );
      providerConfig = getProviderConfig({ provider: agentEndpoint, appConfig });
      endpoint = agentEndpoint;
    }
  }

  /** ONLY the originating endpoint's value. The documented precedence is
   *  `activityModel` → this endpoint's `titleModel` → the run model, so
   *  falling back to the DESTINATION's `titleModel` would make changing just
   *  the credential target silently change the model and its cost. The
   *  destination supplies credentials, never the model choice. */
  const titleModel = originatingTitleModel;
  /** `model_parameters.model` FIRST: `initializeAgent` merges the request's
   *  `endpointOption` override into it and the run itself gives it precedence,
   *  so the saved `agent.model` can be a stale or entirely different model.
   *  Reading it first is what makes "current model" mean the model the
   *  conversation is actually running on. */
  const runModel = agent.model_parameters?.model ?? agent.model;
  /** `current_model` means "the agent's model" for BOTH overrides — passing
   *  the literal through would send `model: "current_model"` to the provider
   *  and fail every label. An EXPLICIT `activityModel: current_model` resolves
   *  straight to the run model: the admin asked for it by name, so letting a
   *  configured `titleModel` win instead would route labels to an unintended
   *  model with different behavior and cost. The title fallback applies only
   *  when `activityModel` is absent. */
  let model: string | undefined;
  if (activity.model === Constants.CURRENT_MODEL) {
    model = runModel;
  } else if (activity.model != null) {
    model = activity.model;
  } else if (titleModel != null && titleModel !== Constants.CURRENT_MODEL) {
    model = titleModel;
  } else {
    model = runModel;
  }
  return buildSideModel({
    req,
    providerConfig,
    endpoint,
    agentEndpoint,
    model,
    agent,
    ids,
    db,
    maxOutputTokens: LABEL_MAX_OUTPUT_TOKENS,
  });
}

/** Phase-model resolution shares credentials and sanitization with child labels. */
export function resolveActivityPhaseLabelModel(
  params: ResolveActivityLabelModelParams,
): Promise<ActivityLabelLLM> {
  return resolveActivityLabelModel({ ...params, phase: true });
}

/** Reasoning-label model resolution shares credentials and sanitization with activity labels. */
export function resolveReasoningLabelModel(
  params: ResolveActivityLabelModelParams,
): Promise<ActivityLabelLLM> {
  return resolveActivityLabelModel({ ...params, reasoning: true });
}

/**
 * Bounded wait for in-flight label fills so a label resolving during the
 * final batch still reaches the durable log and the saved message before the
 * job completes. Never delays finalization past the bound; fills that lose
 * the race leave the counts-only placeholder, which renders fine.
 */
export async function settlePendingLabelFills(
  pending: Array<Promise<void>>,
  timeoutMs = 3000,
  onTimeout?: () => void,
): Promise<void> {
  if (pending.length === 0) {
    return;
  }
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeout = new Promise<void>((resolve) => {
    timerId = setTimeout(() => {
      timedOut = true;
      resolve();
    }, timeoutMs);
  });
  await Promise.race([Promise.allSettled(pending), timeout]);
  if (timerId != null) {
    clearTimeout(timerId);
  }
  if (timedOut) {
    /** Stragglers must not mutate or emit for a response that is already
     *  finalizing: the caller aborts them and closes the slot gate. */
    onTimeout?.();
  }
}
