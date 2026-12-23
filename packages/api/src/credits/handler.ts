import express, { Router } from 'express';
import { creditsConfigSchema } from 'librechat-data-provider';
import type { TCreditsConfig, TCreditErrorCode, TStartupConfig } from 'librechat-data-provider';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppConfig, IUser } from '@librechat/data-schemas';
import type { CreditsCaller, CreditsResult, CreditsService } from './service';
import type { LimiterDependencies } from '~/middleware/limiter';
import type { PaymentProvider } from './provider';
import { createLimiter } from '~/middleware/limiter';

type CreditsRequest = Request & { user?: IUser; config?: AppConfig };

/** The status each stable code answers with. */
const STATUS: Record<TCreditErrorCode, number> = {
  disabled: 404,
  invalid: 400,
  unknown_package: 400,
  too_many_pending: 409,
  not_found: 404,
  not_pending: 409,
  busy: 409,
  no_user: 404,
  checkout_unavailable: 503,
  checkout_failed: 502,
  limited: 429,
};

const ID = /^[a-f0-9]{24}$/i;

/** The deployment's credit settings, defaults included when `librechat.yaml` sets none. */
export function readCreditsConfig(config?: AppConfig): TCreditsConfig {
  return config?.credits ?? creditsConfigSchema.parse({});
}

/** Credits mean something only on top of a balance. */
function isEnabled(config?: AppConfig): boolean {
  return readCreditsConfig(config).enabled && config?.balance?.enabled === true;
}

/** Startup field: what the client may offer, and nothing when top-up is off. */
export function creditsCapabilities(
  config: AppConfig | undefined,
  { checkout }: { checkout: boolean },
): Pick<TStartupConfig, 'credits'> {
  if (!isEnabled(config)) {
    return {};
  }
  const credits = readCreditsConfig(config);
  return {
    credits: {
      packages: credits.packages,
      ...(credits.instructions && { instructions: credits.instructions }),
      requests: credits.requests.enabled,
      checkout:
        checkout && credits.stripe.enabled && credits.packages.some((item) => item.price != null),
    },
  };
}

export interface CreditsRouterDeps {
  service: CreditsService;
  /** Lets through only people who may manage users; mounted in front of the admin routes. */
  requireAdmin: RequestHandler;
  limiter: Pick<LimiterDependencies, 'limiterCache' | 'removePorts'>;
  /** Where the payment page sends the person back to. */
  domainClient: string;
}

function send<T>(res: Response, result: CreditsResult<T>, wrap: (value: T) => object): void {
  if (result.ok) {
    res.json(wrap(result.value));
    return;
  }
  res.status(STATUS[result.error.code]).json({ code: result.error.code });
}

/**
 * The person's orders, their requests and checkouts, and the admin review. Mount after
 * authentication and the app-config middleware. Every route answers 404 `disabled` while top-up
 * is off for the caller's tenant.
 */
export function createCreditsRouter({
  service,
  requireAdmin,
  limiter,
  domainClient,
}: CreditsRouterDeps): Router {
  const router = Router();
  const budget = createLimiter(limiter, {
    namespace: 'credits',
    window: 1,
    max: (req) => readCreditsConfig((req as CreditsRequest).config).maxPerMinute,
    key: (req) => (req as CreditsRequest).user?.id,
    handler: async (_req, res) => {
      res.status(429).json({ code: 'limited' });
    },
  });

  const callers = new WeakMap<Request, CreditsCaller>();
  const caller = (req: Request): CreditsCaller => callers.get(req) as CreditsCaller;
  const id = (req: Request): string | null => {
    const value = req.params.id;
    return typeof value === 'string' && ID.test(value) ? value : null;
  };

  router.use((request: Request, res: Response, next: NextFunction) => {
    const req = request as CreditsRequest;
    const user = req.user;
    if (!user?.id) {
      res.status(401).json({ code: 'invalid' });
      return;
    }
    if (!isEnabled(req.config)) {
      res.status(STATUS.disabled).json({ code: 'disabled' });
      return;
    }
    callers.set(request, {
      user: { id: user.id, ...(user.email && { email: user.email }) },
      credits: readCreditsConfig(req.config),
      balance: req.config?.balance,
    });
    next();
  });

  router.get('/orders', async (req, res) => {
    res.json({ orders: await service.list(caller(req)) });
  });

  router.post('/requests', budget, async (req, res) => {
    send(res, await service.request(caller(req), req.body), (order) => ({ order }));
  });

  router.post('/orders/:id/cancel', async (req, res) => {
    const order = id(req);
    if (!order) {
      res.status(STATUS.not_found).json({ code: 'not_found' });
      return;
    }
    send(res, await service.cancel(caller(req), order), (value) => ({ order: value }));
  });

  router.post('/checkout', budget, async (req, res) => {
    const base = domainClient.replace(/\/+$/, '');
    const result = await service.checkout(caller(req), req.body, {
      successUrl: `${base}/c/new?credits=paid`,
      cancelUrl: `${base}/c/new?credits=cancelled`,
    });
    send(res, result, (value) => value);
  });

  router.get('/admin/orders', requireAdmin, async (req, res) => {
    const status = req.query.status === 'pending' ? 'pending' : undefined;
    res.json({ orders: await service.adminList(status) });
  });

  router.post('/admin/orders/:id/approve', requireAdmin, async (req, res) => {
    const order = id(req);
    if (!order) {
      res.status(STATUS.not_found).json({ code: 'not_found' });
      return;
    }
    send(res, await service.approve(caller(req), order), (value) => ({ order: value }));
  });

  router.post('/admin/orders/:id/reject', requireAdmin, async (req, res) => {
    const order = id(req);
    if (!order) {
      res.status(STATUS.not_found).json({ code: 'not_found' });
      return;
    }
    send(res, await service.reject(caller(req), order, req.body), (value) => ({ order: value }));
  });

  router.post('/admin/grants', requireAdmin, async (req, res) => {
    send(res, await service.grant(caller(req), req.body), (order) => ({ order }));
  });

  return router;
}

/**
 * The provider's deliveries. Mount before every body parser: the signature covers the raw body.
 * Answers 2xx once a delivery is handled or safely ignored, 400 for a bad signature, and 5xx when
 * it should come again.
 */
export function createPaymentWebhook({
  service,
  provider,
}: {
  service: CreditsService;
  provider: PaymentProvider;
}): Router {
  const router = Router();
  router.post('/', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const event = provider.readEvent(body, req.headers);
    if (!event) {
      res.status(400).json({ code: 'invalid' });
      return;
    }
    const result = await service.pay(event);
    if (result.ok) {
      res.json({ received: true });
      return;
    }
    res.status(503).json({ code: result.error.code });
  });
  return router;
}
