import type { Request, RequestHandler, Response, Router } from 'express';
import type { TStartupConfig } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import type { CreditsRouterDeps } from './handler';
import type { CreditsDeps } from './service';
import { createCreditsRouter, createPaymentWebhook, creditsCapabilities } from './handler';
import { createCreditsService } from './service';
import { createStripeFromEnv } from './stripe';

export interface CreditsSetup {
  /** The person's and the admins' routes, after authentication and the app config. */
  router: Router;
  /** Stripe's deliveries, before every body parser. Answers 404 while Stripe has no keys. */
  webhook: RequestHandler | Router;
}

/** Everything the app mounts for credit top-up, with the card provider read from `env`. */
export function createCredits({
  env,
  ...deps
}: Omit<CreditsDeps, 'provider'> &
  Omit<CreditsRouterDeps, 'service' | 'domainClient'> & {
    env: Record<string, string | undefined>;
  }): CreditsSetup {
  const provider = createStripeFromEnv(env);
  const service = createCreditsService({ ...deps, provider });
  const missing: RequestHandler = (_req: Request, res: Response) => {
    res.status(404).json({ code: 'checkout_unavailable' });
  };
  return {
    router: createCreditsRouter({
      service,
      requireAdmin: deps.requireAdmin,
      limiter: deps.limiter,
      domainClient: env.DOMAIN_CLIENT ?? '',
    }),
    webhook: provider ? createPaymentWebhook({ service, provider }) : missing,
  };
}

/** The startup field for one tenant's config: card payment is offered once Stripe has keys. */
export function creditsStartup(
  config: AppConfig | undefined,
  env: Record<string, string | undefined>,
): Pick<TStartupConfig, 'credits'> {
  return creditsCapabilities(config, { checkout: createStripeFromEnv(env) != null });
}
