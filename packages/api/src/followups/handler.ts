import { Router } from 'express';
import { followUpsConfigSchema } from 'librechat-data-provider';
import type { AppConfig, IUser } from '@librechat/data-schemas';
import type { TFollowUpsConfig } from 'librechat-data-provider';
import type { Request, Response } from 'express';
import type { FollowUpsErrorCode, FollowUpsService } from './service';
import type { LimiterDependencies } from '~/middleware/limiter';
import type { TurnSource } from '~/agents/scope';
import { createLimiter } from '~/middleware/limiter';

type FollowUpsRequest = Request & { user?: IUser; config?: AppConfig };

/** The status each stable code answers with. */
const STATUS: Record<FollowUpsErrorCode | 'invalid', number> = {
  invalid: 400,
  disabled: 404,
  not_found: 404,
  not_configured: 503,
  failed: 502,
};

const ID = /^[\w-]{1,128}$/;

function readId(value: unknown): string | null {
  return typeof value === 'string' && ID.test(value) ? value : null;
}

/** The deployment's suggestion settings, defaults included when `librechat.yaml` sets none. */
export function readFollowUpsConfig(config?: AppConfig): TFollowUpsConfig {
  return config?.followUps ?? followUpsConfigSchema.parse({});
}

/** Startup flag: whether the client should ask for suggestions at all. */
export function followUpsCapabilities(config?: AppConfig): { followUpsEnabled?: true } {
  return readFollowUpsConfig(config).enabled ? { followUpsEnabled: true } : {};
}

export interface FollowUpsRouterDeps {
  generate: FollowUpsService;
  limiter: Pick<LimiterDependencies, 'limiterCache' | 'removePorts'>;
}

/**
 * `POST /` with `{ conversationId, messageId, parentMessageId }`: suggestions for a reply the
 * caller owns. Answers `{ suggestions }`, or `{ code }` with a status the client maps to copy.
 * Mount after authentication and the app-config middleware.
 */
export function createFollowUpsRouter({ generate, limiter }: FollowUpsRouterDeps): Router {
  const router = Router();
  const budget = createLimiter(limiter, {
    namespace: 'followups',
    window: 1,
    max: (req) => readFollowUpsConfig((req as FollowUpsRequest).config).maxPerMinute,
    key: (req) => (req as FollowUpsRequest).user?.id,
    handler: async (_req, res) => {
      res.status(429).json({ code: 'limited' });
    },
  });

  router.post('/', budget, async (request: Request, res: Response) => {
    const req = request as FollowUpsRequest;
    const user = req.user?.id;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const conversationId = readId(body.conversationId);
    const messageId = readId(body.messageId);
    const parentMessageId = readId(body.parentMessageId);
    if (user == null || conversationId == null || messageId == null || parentMessageId == null) {
      res.status(STATUS.invalid).json({ code: 'invalid' });
      return;
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    res.on('close', abort);
    try {
      const result = await generate({
        req: req as unknown as TurnSource & { config?: AppConfig },
        user,
        config: readFollowUpsConfig(req.config),
        conversationId,
        messageId,
        parentMessageId,
        signal: controller.signal,
      });
      if (res.writableEnded || controller.signal.aborted) {
        return;
      }
      if (result.ok) {
        res.json({ suggestions: result.value });
        return;
      }
      res.status(STATUS[result.error.code]).json({ code: result.error.code });
    } finally {
      res.off('close', abort);
    }
  });

  return router;
}
