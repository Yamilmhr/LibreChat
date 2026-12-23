import { EModelEndpoint, followUpsConfigSchema } from 'librechat-data-provider';
import type { AppConfig, MessageTurn } from '@librechat/data-schemas';
import type { TFollowUpsConfig } from 'librechat-data-provider';
import type { FollowUpsDeps } from '../service';
import { createFollowUpsService } from '../service';

const appConfig = {
  endpoints: {
    [EModelEndpoint.custom]: [
      {
        name: 'Ollama',
        baseURL: 'http://ollama:11434/v1',
        apiKey: 'ollama',
        models: { default: ['qwen2.5:1.5b'] },
        titleModel: 'qwen2.5:1.5b',
      },
    ],
  },
} as unknown as AppConfig;

const turn: MessageTurn = {
  request: { text: 'What is a photovoltaic cell?' },
  response: {
    text: '',
    content: [{ type: 'text', text: 'A photovoltaic cell turns light into electricity.' }],
    endpoint: 'Ollama',
    model: 'qwen2.5:1.5b',
  },
};

const ids = { conversationId: 'convo-1', messageId: 'reply-1', parentMessageId: 'question-1' };

function config(overrides: Partial<TFollowUpsConfig> = {}): TFollowUpsConfig {
  return followUpsConfigSchema.parse({ enabled: true, ...overrides });
}

function setup(reply: string | (() => Promise<{ content?: unknown }>), pair = turn) {
  const invoke = jest.fn(async (_prompt: string, options?: { callbacks?: unknown[] }) => {
    const callbacks = (options?.callbacks ?? []) as Array<{
      handleLLMEnd?: (output: unknown) => void;
    }>;
    callbacks.forEach((callback) =>
      callback.handleLLMEnd?.({
        generations: [],
        llmOutput: { tokenUsage: { promptTokens: 120, completionTokens: 30 } },
      }),
    );
    return typeof reply === 'string' ? { content: reply } : reply();
  });
  const createModel = jest.fn((_input: unknown) => ({ invoke }));
  const spendTokens = jest.fn(async () => undefined);
  const spendStructuredTokens = jest.fn(async () => undefined);
  const getMessageTurn = jest.fn(async () => pair);
  const deps: FollowUpsDeps = {
    getMessageTurn,
    db: { getUserKey: jest.fn(), getUserKeyValues: jest.fn() },
    usage: { spendTokens, spendStructuredTokens } as unknown as FollowUpsDeps['usage'],
    createModel: createModel as unknown as FollowUpsDeps['createModel'],
  };
  const generate = createFollowUpsService(deps);
  const req = { user: { id: 'user-1' }, config: appConfig, body: {} } as never;
  return { generate, req, invoke, createModel, spendTokens, spendStructuredTokens, getMessageTurn };
}

describe('createFollowUpsService', () => {
  it('suggests questions from the reply and its question', async () => {
    const { generate, req, invoke, createModel } = setup(
      '```json\n{"follow_ups": ["How efficient are they?", "What are they made of?", "How efficient are they?", "Can I see an example?"]}\n```',
    );

    const result = await generate({ req, user: 'user-1', config: config(), ...ids });

    expect(result).toEqual({
      ok: true,
      value: ['How efficient are they?', 'What are they made of?', 'Can I see an example?'],
    });
    const prompt = invoke.mock.calls[0][0];
    expect(prompt).toContain('What is a photovoltaic cell?');
    expect(prompt).toContain('turns light into electricity');
    expect(prompt).toContain('Suggest 3 follow-up questions');
    const { clientOptions } = createModel.mock.calls[0][0] as {
      clientOptions: { model?: string; streaming?: boolean; maxTokens?: number };
    };
    expect(clientOptions).toMatchObject({
      model: 'qwen2.5:1.5b',
      streaming: false,
      maxTokens: 200,
    });
  });

  it('bills the call to the reply with its own context', async () => {
    const { generate, req, spendTokens, spendStructuredTokens } = setup('["Why?"]');

    await generate({ req, user: 'user-1', config: config(), ...ids });

    const calls = [...spendTokens.mock.calls, ...spendStructuredTokens.mock.calls] as unknown as [
      Record<string, unknown>,
    ][];
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0][0]).toMatchObject({
      user: 'user-1',
      conversationId: 'convo-1',
      messageId: 'reply-1',
      context: 'followups',
      model: 'qwen2.5:1.5b',
    });
  });

  it('asks the model once per reply', async () => {
    const { generate, req, invoke, getMessageTurn } = setup('["Why?", "How?"]');

    await generate({ req, user: 'user-1', config: config(), ...ids });
    const again = await generate({ req, user: 'user-1', config: config(), ...ids });

    expect(again).toEqual({ ok: true, value: ['Why?', 'How?'] });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(getMessageTurn).toHaveBeenCalledTimes(1);
  });

  it('keeps one reader from seeing another reader’s cached set', async () => {
    const { generate, req, getMessageTurn } = setup('["Why?"]');
    await generate({ req, user: 'user-1', config: config(), ...ids });
    getMessageTurn.mockResolvedValueOnce(null as never);

    const other = await generate({ req, user: 'user-2', config: config(), ...ids });

    expect(other).toEqual({ ok: false, error: { code: 'not_found' } });
    expect(getMessageTurn).toHaveBeenLastCalledWith({ user: 'user-2', ...ids });
  });

  it('honours the configured count and prompt', async () => {
    const { generate, req, invoke } = setup('1. First?\n2. Second?\n3. Third?');

    const result = await generate({
      req,
      user: 'user-1',
      config: config({ count: 2, prompt: 'Give {{count}} questions as a list.' }),
      ...ids,
    });

    expect(result).toEqual({ ok: true, value: ['First?', 'Second?'] });
    expect(invoke.mock.calls[0][0]).toMatch(/^Give 2 questions as a list\./);
  });

  it('answers disabled without reading anything', async () => {
    const { generate, req, getMessageTurn } = setup('[]');

    const result = await generate({
      req,
      user: 'user-1',
      config: followUpsConfigSchema.parse({}),
      ...ids,
    });

    expect(result).toEqual({ ok: false, error: { code: 'disabled' } });
    expect(getMessageTurn).not.toHaveBeenCalled();
  });

  it('needs an endpoint for an agent reply', async () => {
    const { generate, req, invoke } = setup('[]', {
      ...turn,
      response: { ...turn.response, endpoint: EModelEndpoint.agents, model: 'agent_abc' },
    });

    const result = await generate({ req, user: 'user-1', config: config(), ...ids });

    expect(result).toEqual({ ok: false, error: { code: 'not_configured' } });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('runs an agent reply on the configured endpoint and model', async () => {
    const { generate, req, createModel } = setup('["Next?"]', {
      ...turn,
      response: { ...turn.response, endpoint: EModelEndpoint.agents, model: 'agent_abc' },
    });

    const result = await generate({
      req,
      user: 'user-1',
      config: config({ endpoint: 'Ollama', model: 'qwen2.5:1.5b' }),
      ...ids,
    });

    expect(result).toEqual({ ok: true, value: ['Next?'] });
    expect(createModel.mock.calls[0][0]).toMatchObject({
      clientOptions: { model: 'qwen2.5:1.5b' },
    });
  });

  it('reports an unknown endpoint as not configured', async () => {
    const { generate, req } = setup('[]');

    const result = await generate({
      req,
      user: 'user-1',
      config: config({ endpoint: 'Missing', model: 'x' }),
      ...ids,
    });

    expect(result).toEqual({ ok: false, error: { code: 'not_configured' } });
  });

  it('returns a stable code, not the provider error, and retries later', async () => {
    let fail = true;
    const { generate, req, invoke } = setup(async () => {
      if (fail) {
        throw new Error('401 Unauthorized: key sk-secret is invalid');
      }
      return { content: '["Why?"]' };
    });

    const failed = await generate({ req, user: 'user-1', config: config(), ...ids });
    fail = false;
    const retried = await generate({ req, user: 'user-1', config: config(), ...ids });

    expect(failed).toEqual({ ok: false, error: { code: 'failed' } });
    expect(JSON.stringify(failed)).not.toContain('sk-secret');
    expect(retried).toEqual({ ok: true, value: ['Why?'] });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('suggests nothing for a reply with no text, without a model call', async () => {
    const { generate, req, invoke } = setup('[]', {
      ...turn,
      response: { ...turn.response, content: [{ type: 'tool_call' }] },
    });

    const result = await generate({ req, user: 'user-1', config: config(), ...ids });

    expect(result).toEqual({ ok: true, value: [] });
    expect(invoke).not.toHaveBeenCalled();
  });
});
