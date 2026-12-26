import {
  envVarRegex,
  EModelEndpoint,
  extractEnvVariable,
  getEnabledEndpoints,
  normalizeEndpointName,
} from 'librechat-data-provider';
import type { TCustomConfig } from 'librechat-data-provider';
import { isEnabled } from '~/utils/common';

type Spec = NonNullable<NonNullable<TCustomConfig['modelSpecs']>['list']>[number];

/** Whether a value still names an environment variable once resolved, so the variable is unset. */
const isUnset = (value?: string): boolean =>
  value != null && envVarRegex.test(extractEnvVariable(value));

/** Whether the server holds a key for a built-in endpoint; one configured elsewhere counts as held. */
function hasKey(endpoint: string): boolean {
  const { env } = process;
  switch (endpoint) {
    case EModelEndpoint.openAI:
      return Boolean(env.OPENAI_API_KEY);
    case EModelEndpoint.anthropic:
      return Boolean(env.ANTHROPIC_API_KEY) || isEnabled(env.ANTHROPIC_USE_VERTEX);
    case EModelEndpoint.google:
      return Boolean(env.GOOGLE_KEY || env.GOOGLE_SERVICE_KEY_FILE);
    default:
      return true;
  }
}

/** `spec` on the first of its own endpoint and its `fallbacks` that is served, else `null`. */
function pickTarget(
  { fallbacks, ...spec }: Spec,
  isServed: (endpoint: string) => boolean,
): Spec | null {
  if (isServed(spec.preset?.endpoint ?? '')) {
    return spec;
  }
  const target = fallbacks?.find((entry) => isServed(entry?.endpoint ?? ''));
  return target ? { ...spec, preset: { ...spec.preset, ...target } } : null;
}

/**
 * `config` without the custom endpoints marked `optional` whose key or base URL names an unset
 * environment variable, so one librechat.yaml can list many providers and serve the ones that
 * have a key. A model spec that lists `fallbacks` moves to the first endpoint served, or is left
 * out when there is none; any other spec is left out only with the optional endpoint it selects.
 *
 * Returns the same object when the config uses neither field.
 */
export function serveKeyed(config: TCustomConfig): TCustomConfig {
  const custom = config.endpoints?.custom ?? [];
  const kept = custom.filter(
    (endpoint) =>
      endpoint.optional !== true || !(isUnset(endpoint.apiKey) || isUnset(endpoint.baseURL)),
  );
  const list = config.modelSpecs?.list ?? [];
  if (kept.length === custom.length && !list.some((spec) => spec.fallbacks?.length)) {
    return config;
  }

  const names = (endpoints: typeof custom) =>
    new Set(endpoints.map(({ name }) => normalizeEndpointName(name ?? '')));
  const served = names(kept);
  const listed = names(custom);
  const enabled = new Set<string>(getEnabledEndpoints());
  const isServed = (endpoint: string) => {
    const name = normalizeEndpointName(endpoint);
    return served.has(name) || (!listed.has(name) && enabled.has(name) && hasKey(name));
  };
  const isRemoved = (endpoint: string) => {
    const name = normalizeEndpointName(endpoint);
    return listed.has(name) && !served.has(name);
  };

  const specs = list.flatMap((spec) => {
    if (spec.fallbacks?.length) {
      return pickTarget(spec, isServed) ?? [];
    }
    return isRemoved(spec.preset?.endpoint ?? '') ? [] : spec;
  });
  const next = { ...config, endpoints: { ...config.endpoints, custom: kept } } as TCustomConfig;
  if (config.modelSpecs == null || list.length === 0) {
    return next;
  }
  if (specs.length > 0) {
    next.modelSpecs = { ...config.modelSpecs, list: specs };
  } else {
    delete next.modelSpecs;
  }
  return next;
}
