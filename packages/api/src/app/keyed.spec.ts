import type { TCustomConfig } from 'librechat-data-provider';
import { createCustomConfigLoader } from './loader';

const KEYS = [
  'KEYED_A_KEY',
  'KEYED_B_KEY',
  'KEYED_B_URL',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_USE_VERTEX',
  'GOOGLE_KEY',
  'GOOGLE_SERVICE_KEY_FILE',
  'ENDPOINTS',
];
const saved = { ...process.env };

beforeEach(() => KEYS.forEach((key) => delete process.env[key]));
afterAll(() => {
  process.env = saved;
});

const endpoint = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  apiKey: `\${KEYED_${name}_KEY}`,
  baseURL: `https://${name.toLowerCase()}.example.com/v1`,
  models: { default: [`${name}-1`] },
  ...extra,
});
const spec = (name: string, target: string, fallbacks?: string[]) => ({
  name,
  label: name,
  preset: { endpoint: target, model: `${target}-1`, promptPrefix: 'Be brief.' },
  ...(fallbacks && {
    fallbacks: fallbacks.map((value) => ({ endpoint: value, model: `${value}-1` })),
  }),
});

/** Loads the way the server does, so the schema and the wiring are covered too. */
const load = async (custom: unknown[], list?: unknown[]): Promise<TCustomConfig> => {
  const config = await createCustomConfigLoader({
    defaultConfigPath: 'librechat.yaml',
    loadLocal: () => ({
      version: '1.0',
      endpoints: { custom },
      ...(list && { modelSpecs: { list } }),
    }),
  })(false, { mode: 'reload' });
  return config as TCustomConfig;
};
const names = (config: TCustomConfig) => config.endpoints?.custom?.map(({ name }) => name);
const targets = (config: TCustomConfig) =>
  config.modelSpecs?.list?.map(({ name, preset }) => [name, preset?.endpoint, preset?.model]);

describe('optional custom endpoints', () => {
  it('serves an optional endpoint only while its key is set', async () => {
    const custom = [endpoint('A', { optional: true }), endpoint('B', { optional: true })];
    expect(names(await load(custom))).toEqual([]);

    process.env.KEYED_B_KEY = 'sk-b';
    expect(names(await load(custom))).toEqual(['B']);

    process.env.KEYED_B_KEY = '';
    expect(names(await load(custom))).toEqual([]);
  });

  it('needs the base URL too when that names a variable', async () => {
    const custom = [endpoint('B', { optional: true, baseURL: '${KEYED_B_URL}' })];
    process.env.KEYED_B_KEY = 'sk-b';
    expect(names(await load(custom))).toEqual([]);

    process.env.KEYED_B_URL = 'https://b.example.com/v1';
    expect(names(await load(custom))).toEqual(['B']);
  });

  it('keeps an endpoint that is not optional, and its specs, without a key', async () => {
    const config = await load([endpoint('A')], [spec('fast', 'A')]);
    expect(names(config)).toEqual(['A']);
    expect(targets(config)).toEqual([['fast', 'A', 'A-1']]);
  });

  it('drops a spec with the optional endpoint it selects, and modelSpecs with the last one', async () => {
    const custom = [endpoint('A', { optional: true }), endpoint('B')];
    expect(targets(await load(custom, [spec('one', 'A'), spec('two', 'B')]))).toEqual([
      ['two', 'B', 'B-1'],
    ]);
    expect(await load(custom, [spec('one', 'A')])).not.toHaveProperty('modelSpecs');
  });
});

describe('model spec fallbacks', () => {
  const custom = [endpoint('A', { optional: true }), endpoint('B', { optional: true })];
  const list = [spec('fast', 'anthropic', ['openAI', 'google', 'A', 'B'])];

  it.each([
    ['ANTHROPIC_API_KEY', 'anthropic'],
    ['OPENAI_API_KEY', 'openAI'],
    ['GOOGLE_KEY', 'google'],
    ['KEYED_A_KEY', 'A'],
    ['KEYED_B_KEY', 'B'],
  ])('with only %s set, the spec runs on %s', async (key, target) => {
    process.env[key] = 'sk-test';
    const [fast] = (await load(custom, list)).modelSpecs?.list ?? [];
    expect(fast.preset).toMatchObject({
      endpoint: target,
      model: `${target}-1`,
      promptPrefix: 'Be brief.',
    });
    expect(fast).not.toHaveProperty('fallbacks');
  });

  it('prefers the preset, then the order of the list', async () => {
    process.env.KEYED_B_KEY = 'sk-b';
    process.env.GOOGLE_KEY = 'g';
    expect(targets(await load(custom, list))).toEqual([['fast', 'google', 'google-1']]);

    process.env.ANTHROPIC_API_KEY = 'a';
    expect(targets(await load(custom, list))).toEqual([['fast', 'anthropic', 'anthropic-1']]);
  });

  it('skips a built-in endpoint that ENDPOINTS leaves out', async () => {
    process.env.ENDPOINTS = 'agents,custom,google';
    process.env.ANTHROPIC_API_KEY = 'a';
    process.env.GOOGLE_KEY = 'g';
    expect(targets(await load(custom, list))).toEqual([['fast', 'google', 'google-1']]);
  });

  it('leaves the spec out when no provider has a key', async () => {
    expect(await load(custom, list)).not.toHaveProperty('modelSpecs');
  });
});
