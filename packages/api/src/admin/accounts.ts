import { Router } from 'express';
import { logger, isValidObjectIdString } from '@librechat/data-schemas';
import { SystemRoles, ACCOUNT_STATUSES } from 'librechat-data-provider';
import type { TAdminAccount, TAccountDecision, TAccountErrorCode } from 'librechat-data-provider';
import type { AccountMethods, IUser } from '@librechat/data-schemas';
import type { Response, RequestHandler } from 'express';
import type { UserGenerationControl } from '~/user/generations';
import type { ServerRequest } from '~/types/http';
import type { RecordAuditEntry } from './audit';
import { stopUserGenerations } from '~/user/generations';
import { getSafeErrorMetadata } from '~/utils/errors';
import { createAdminAuditEmitter } from './audit';
import { parsePagination } from './pagination';

const DAY = 86_400_000;
const SPENDING_DAYS = 30;
const MAX_SEARCH = 200;
/** One million dollars: far above any real allowance, and exact as a number. */
const MAX_CREDITS = 1_000_000_000_000;
const DECISIONS: readonly TAccountDecision[] = ['active', 'suspended', 'rejected'];

const HTTP_STATUS: Record<TAccountErrorCode, number> = {
  invalid: 400,
  not_found: 404,
  self: 409,
  forbidden: 403,
  balance_disabled: 409,
};

export interface AdminAccountsDeps {
  db: AccountMethods & {
    /** Evicts the cached auth document of the account it changes. */
    updateUser: (
      userId: string,
      data: Partial<IUser>,
      expected?: object,
      options?: { preserveExpiresAt?: boolean },
    ) => Promise<object | null>;
    deleteAllUserSessions: (input: { userId: string }) => Promise<object>;
    upsertBalanceFields: (
      userId: string,
      fields: { tokenCredits: number },
    ) => Promise<object | null>;
    recordAuditEntry?: RecordAuditEntry;
  };
  generationJobs: UserGenerationControl;
  /** Lets through only people who may manage users. */
  requireAdmin: RequestHandler;
}

type AccountsRequest = Omit<ServerRequest, 'body' | 'params'> & {
  body: ServerRequest['body'] & { status?: unknown; credits?: unknown };
  params: { id: string };
};

const refuse = (res: Response, code: TAccountErrorCode) =>
  res.status(HTTP_STATUS[code]).json({ code });

const since = () => new Date(Date.now() - SPENDING_DAYS * DAY);

/**
 * Accounts for admins: who has one, whether it may be used, and what it has spent and has left.
 * Mount after authentication and the app-config middleware.
 */
export function createAdminAccounts({
  db,
  generationJobs,
  requireAdmin,
}: AdminAccountsDeps): Router {
  const router = Router();
  const audit = createAdminAuditEmitter({
    recordAuditEntry: db.recordAuditEntry,
    logPrefix: '[adminAccounts]',
  });

  const handle =
    (run: (req: AccountsRequest, res: Response) => Promise<unknown>): RequestHandler =>
    async (req, res) => {
      try {
        await run(req as AccountsRequest, res);
      } catch (error) {
        logger.error('[adminAccounts] Request failed', getSafeErrorMetadata(error));
        res.status(500).json({ code: 'failed' });
      }
    };

  /** The account a change is for, or null once the response says why it cannot be changed. */
  async function target(req: AccountsRequest, res: Response): Promise<TAdminAccount | null> {
    const id = req.params.id;
    const account = isValidObjectIdString(id) ? await db.getAccount(id, since()) : null;
    if (!account) {
      refuse(res, 'not_found');
      return null;
    }
    /** Someone who only manages users must not be able to change an administrator. */
    if (account.role === SystemRoles.ADMIN && req.user?.role !== SystemRoles.ADMIN) {
      refuse(res, 'forbidden');
      return null;
    }
    return account;
  }

  /** Signs the account out everywhere and stops what it is running. */
  async function end(id: string, tenantId?: string): Promise<void> {
    await db.deleteAllUserSessions({ userId: id });
    /** A run may take a while to unwind; the account is already closed. */
    void stopUserGenerations(id, tenantId, generationJobs).catch((error: unknown) => {
      logger.warn('[adminAccounts] Could not stop all runs', getSafeErrorMetadata(error));
    });
  }

  router.use(requireAdmin);

  router.get(
    '/',
    handle(async (req, res) => {
      const { limit, offset } = parsePagination(req.query);
      const { status, search } = req.query;
      const known = ACCOUNT_STATUSES.find((item) => item === status);
      const text = typeof search === 'string' ? search.trim() : '';
      if ((status !== undefined && !known) || text.length > MAX_SEARCH) {
        return refuse(res, 'invalid');
      }
      const [list, counts] = await Promise.all([
        db.listAccounts({
          status: known,
          limit,
          offset,
          since: since(),
          ...(text && { search: text }),
        }),
        db.countAccounts(),
      ]);
      return res.json({ ...list, counts });
    }),
  );

  router.patch(
    '/:id/status',
    handle(async (req, res) => {
      const status = DECISIONS.find((item) => item === req.body?.status);
      if (!status) {
        return refuse(res, 'invalid');
      }
      const account = await target(req, res);
      if (!account) {
        return;
      }
      if (account.id === (req.user?._id?.toString() ?? req.user?.id)) {
        return refuse(res, 'self');
      }
      if (account.status !== status) {
        /** An unverified account keeps the expiry that removes it if it is never verified. */
        const updated = await db.updateUser(
          account.id,
          { status },
          {},
          { preserveExpiresAt: true },
        );
        if (!updated) {
          return refuse(res, 'not_found');
        }
        await audit(req, {
          action: 'user.status_changed',
          target: { type: 'user', id: account.id, name: account.name ?? account.email },
          metadata: { from: account.status, to: status },
        });
      }
      if (status !== 'active') {
        await end(account.id, req.user?.tenantId);
      }
      return res.json({
        account: { ...account, status, ...(status !== 'active' && { sessions: 0 }) },
      });
    }),
  );

  router.put(
    '/:id/credits',
    handle(async (req, res) => {
      const credits: unknown = req.body?.credits;
      if (
        typeof credits !== 'number' ||
        !Number.isSafeInteger(credits) ||
        credits < 0 ||
        credits > MAX_CREDITS
      ) {
        return refuse(res, 'invalid');
      }
      if (!req.config?.balance?.enabled) {
        return refuse(res, 'balance_disabled');
      }
      const account = await target(req, res);
      if (!account) {
        return;
      }
      await db.upsertBalanceFields(account.id, { tokenCredits: credits });
      await audit(req, {
        action: 'user.credits_set',
        target: { type: 'user', id: account.id, name: account.name ?? account.email },
        metadata: { from: account.credits ?? null, to: credits },
      });
      return res.json({ account: { ...account, credits } });
    }),
  );

  return router;
}
