import { z } from 'zod';
import { logger } from '@librechat/data-schemas';
import { SPEND_DAYS } from 'librechat-data-provider';
import type { SpendMethods } from '@librechat/data-schemas';
import type { Response } from 'express';
import type { ServerRequest } from '~/types';
import { isTimeZone } from './handlers';

const query = z.object({
  days: z.coerce
    .number()
    .refine((days) => SPEND_DAYS.some((allowed) => allowed === days))
    .default(30),
  timeZone: z.string().max(100).refine(isTimeZone).default('UTC'),
});

/** The signed-in user's own spend. The user comes from the session alone, so nothing in the
 *  request can name another. */
export function createSpendHandler({ getSpend }: Pick<SpendMethods, 'getSpend'>) {
  return async (req: ServerRequest, res: Response): Promise<void> => {
    const userId = req.user?.id;
    if (!userId) {
      res.sendStatus(401);
      return;
    }
    const parsed = query.safeParse(req.query);
    if (!parsed.success) {
      res.sendStatus(400);
      return;
    }
    try {
      res.json(await getSpend({ userId, ...parsed.data }));
    } catch {
      logger.error('[Balance] Failed to load spend');
      res.sendStatus(500);
    }
  };
}
