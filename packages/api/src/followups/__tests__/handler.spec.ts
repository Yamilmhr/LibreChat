import express from 'express';
import request from 'supertest';
import { followUpsConfigSchema } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import type { FollowUpsService } from '../service';
import { createFollowUpsRouter, followUpsCapabilities } from '../handler';

const body = { conversationId: 'convo-1', messageId: 'reply-1', parentMessageId: 'question-1' };

function app(generate: FollowUpsService, config: AppConfig = {} as AppConfig, user = 'user-1') {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    Object.assign(req, { user: { id: user }, config });
    next();
  });
  server.use(
    '/api/followups',
    createFollowUpsRouter({
      generate,
      limiter: { limiterCache: () => undefined, removePorts: (req) => req.ip },
    }),
  );
  return server;
}

const enabled = { followUps: followUpsConfigSchema.parse({ enabled: true }) } as AppConfig;

describe('createFollowUpsRouter', () => {
  it('answers the suggestions for the caller and the named reply', async () => {
    const generate = jest.fn<ReturnType<FollowUpsService>, Parameters<FollowUpsService>>(
      async () => ({ ok: true, value: ['Why?'] }),
    );

    const response = await request(app(generate, enabled)).post('/api/followups').send(body);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ suggestions: ['Why?'] });
    expect(generate.mock.calls[0][0]).toMatchObject({
      user: 'user-1',
      ...body,
      config: { enabled: true, count: 3 },
    });
  });

  it.each([
    ['disabled', 404],
    ['not_found', 404],
    ['not_configured', 503],
    ['failed', 502],
  ] as const)('maps %s to %i with its code only', async (code, status) => {
    const generate: FollowUpsService = async () => ({ ok: false, error: { code } });

    const response = await request(app(generate, enabled)).post('/api/followups').send(body);

    expect(response.status).toBe(status);
    expect(response.body).toEqual({ code });
  });

  it('rejects a body without valid ids before generating', async () => {
    const generate = jest.fn();

    const missing = await request(app(generate, enabled))
      .post('/api/followups')
      .send({ conversationId: 'convo-1', messageId: 'reply-1' });
    const injected = await request(app(generate, enabled))
      .post('/api/followups')
      .send({ ...body, messageId: { $ne: null } });

    expect(missing.status).toBe(400);
    expect(injected.status).toBe(400);
    expect(generate).not.toHaveBeenCalled();
  });

  it('limits one user to the configured calls per minute', async () => {
    const config = {
      followUps: followUpsConfigSchema.parse({ enabled: true, maxPerMinute: 1 }),
    } as AppConfig;
    const server = app(async () => ({ ok: true, value: [] }), config);

    const first = await request(server).post('/api/followups').send(body);
    const second = await request(server).post('/api/followups').send(body);

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(second.body).toEqual({ code: 'limited' });
  });
});

describe('followUpsCapabilities', () => {
  it('reports the flag only when the deployment turns suggestions on', () => {
    expect(followUpsCapabilities(undefined)).toEqual({});
    expect(followUpsCapabilities({} as AppConfig)).toEqual({});
    expect(followUpsCapabilities(enabled)).toEqual({ followUpsEnabled: true });
  });
});
