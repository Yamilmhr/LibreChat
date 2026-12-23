import express from 'express';
import request from 'supertest';
import { creditsConfigSchema } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import type { RequestHandler } from 'express';
import type { PaymentProvider } from '../provider';
import type { CreditsService } from '../service';
import { createCreditsRouter, createPaymentWebhook, creditsCapabilities } from '../handler';

const order = {
  id: 'a'.repeat(24),
  kind: 'request' as const,
  status: 'pending' as const,
  credits: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function fakeService(): jest.Mocked<CreditsService> {
  const service: CreditsService = {
    list: async () => [order],
    request: async () => ({ ok: true, value: order }),
    cancel: async () => ({ ok: true, value: order }),
    checkout: async () => ({ ok: true, value: { url: 'https://pay' } }),
    adminList: async () => [],
    approve: async () => ({ ok: true, value: order }),
    reject: async () => ({ ok: true, value: order }),
    grant: async () => ({ ok: true, value: order }),
    pay: async () => ({ ok: true, value: 'credited' }),
  };
  return Object.fromEntries(
    Object.entries(service).map(([name, run]) => [name, jest.fn(run)]),
  ) as unknown as jest.Mocked<CreditsService>;
}

const enabled = {
  balance: { enabled: true },
  credits: creditsConfigSchema.parse({
    enabled: true,
    instructions: 'Transfer to the association account.',
    packages: [{ id: 'starter', credits: 5, price: { amount: 5, currency: 'eur' } }],
    stripe: { enabled: true },
  }),
} as AppConfig;

const allow: RequestHandler = (_req, _res, next) => next();
const deny: RequestHandler = (_req, res) => {
  res.status(403).json({ message: 'Forbidden' });
};

function app(service: CreditsService, config: AppConfig = enabled, requireAdmin = deny) {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    Object.assign(req, { user: { id: 'user-1', email: 'sara@example.com' }, config });
    next();
  });
  server.use(
    '/api/credits',
    createCreditsRouter({
      service,
      requireAdmin,
      domainClient: 'https://chat.example/',
      limiter: { limiterCache: () => undefined, removePorts: (req) => req.ip },
    }),
  );
  return server;
}

describe('createCreditsRouter', () => {
  it('answers 404 disabled on every route while top-up or the balance is off', async () => {
    const service = fakeService();
    const off = { balance: { enabled: true } } as AppConfig;
    const noBalance = { credits: enabled.credits } as AppConfig;
    for (const config of [off, noBalance]) {
      const response = await request(app(service, config)).get('/api/credits/orders');
      expect(response.status).toBe(404);
      expect(response.body).toEqual({ code: 'disabled' });
    }
    expect(service.list).not.toHaveBeenCalled();
  });

  it("lists the caller's orders and passes their identity and settings", async () => {
    const service = fakeService();
    const response = await request(app(service)).get('/api/credits/orders');
    expect(response.body).toEqual({ orders: [order] });
    expect(service.list.mock.calls[0][0]).toMatchObject({
      user: { id: 'user-1', email: 'sara@example.com' },
      credits: { enabled: true },
      balance: { enabled: true },
    });
  });

  it('sends the person back to the chat after paying', async () => {
    const service = fakeService();
    const response = await request(app(service))
      .post('/api/credits/checkout')
      .send({ packageId: 'starter' });
    expect(response.body).toEqual({ url: 'https://pay' });
    expect(service.checkout.mock.calls[0][2]).toEqual({
      successUrl: 'https://chat.example/c/new?credits=paid',
      cancelUrl: 'https://chat.example/c/new?credits=cancelled',
    });
  });

  it.each([
    ['unknown_package', 400],
    ['too_many_pending', 409],
    ['checkout_unavailable', 503],
    ['checkout_failed', 502],
  ] as const)('maps %s to %i with its code only', async (code, status) => {
    const service = fakeService();
    service.request.mockResolvedValueOnce({ ok: false, error: { code } });
    const response = await request(app(service))
      .post('/api/credits/requests')
      .send({ packageId: 'x' });
    expect(response.status).toBe(status);
    expect(response.body).toEqual({ code });
  });

  it('keeps the admin routes behind the admin check', async () => {
    const service = fakeService();
    const id = 'b'.repeat(24);
    const denied = await request(app(service)).post(`/api/credits/admin/orders/${id}/approve`);
    expect(denied.status).toBe(403);
    expect(service.approve).not.toHaveBeenCalled();

    const allowed = app(service, enabled, allow);
    expect((await request(allowed).post(`/api/credits/admin/orders/${id}/approve`)).status).toBe(
      200,
    );
    expect(service.approve.mock.calls[0][1]).toBe(id);
    await request(allowed).get('/api/credits/admin/orders?status=pending');
    expect(service.adminList).toHaveBeenCalledWith('pending');
    await request(allowed).post('/api/credits/admin/grants').send({ email: 'a@b.c', credits: 1 });
    expect(service.grant.mock.calls[0][1]).toEqual({ email: 'a@b.c', credits: 1 });
  });

  it('answers not_found for a malformed order id without asking the service', async () => {
    const service = fakeService();
    const response = await request(app(service)).post('/api/credits/orders/nope/cancel');
    expect(response.status).toBe(404);
    expect(service.cancel).not.toHaveBeenCalled();
  });
});

describe('creditsCapabilities', () => {
  it('offers packages, instructions and the ways to get them only while top-up is on', () => {
    expect(creditsCapabilities(enabled, { checkout: true })).toEqual({
      credits: {
        packages: enabled.credits?.packages,
        instructions: 'Transfer to the association account.',
        requests: true,
        checkout: true,
      },
    });
    expect(creditsCapabilities(enabled, { checkout: false }).credits?.checkout).toBe(false);
    expect(
      creditsCapabilities({ credits: enabled.credits } as AppConfig, { checkout: true }),
    ).toEqual({});
  });
});

describe('createPaymentWebhook', () => {
  function hook(service: CreditsService, event: ReturnType<PaymentProvider['readEvent']>) {
    const provider: PaymentProvider = {
      id: 'stripe',
      createCheckout: jest.fn(),
      readEvent: jest.fn(() => event),
    };
    const server = express();
    server.use('/hook', createPaymentWebhook({ service, provider }));
    return { server, provider };
  }

  it('hands the raw body to the provider and acknowledges a handled delivery', async () => {
    const service = fakeService();
    const event = { type: 'paid' as const, orderId: 'o', ref: 'r', amount: 1, currency: 'eur' };
    const { server, provider } = hook(service, event);
    const response = await request(server)
      .post('/hook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', 't=1,v1=x')
      .send('{"a":1}');
    expect(response.status).toBe(200);
    const [body, headers] = (provider.readEvent as jest.Mock).mock.calls[0];
    expect(Buffer.isBuffer(body) && body.toString()).toBe('{"a":1}');
    expect(headers['stripe-signature']).toBe('t=1,v1=x');
    expect(service.pay).toHaveBeenCalledWith(event);
  });

  it('refuses an unsigned delivery and asks again for one that could not be handled', async () => {
    const service = fakeService();
    expect((await request(hook(service, null).server).post('/hook').send('{}')).status).toBe(400);
    expect(service.pay).not.toHaveBeenCalled();

    service.pay.mockResolvedValueOnce({ ok: false, error: { code: 'busy' } });
    const event = { type: 'expired' as const, orderId: 'o', ref: 'r' };
    expect((await request(hook(service, event).server).post('/hook').send('{}')).status).toBe(503);
  });
});
