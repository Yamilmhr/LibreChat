import { RecoilRoot } from 'recoil';
import userEvent from '@testing-library/user-event';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { TAdminAccount } from 'librechat-data-provider';
import type { AxiosResponse } from 'axios';
import List from '../List';

const mockShowToast = jest.fn();
jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: mockShowToast }),
}));
jest.mock('~/hooks/AuthContext', () => ({
  useAuthContext: () => ({ user: { id: 'admin' } }),
}));

const ok = <T,>(data: T): AxiosResponse<T> => ({
  data,
  status: 200,
  statusText: 'OK',
  headers: {},
  config: { headers: new AxiosHeaders() },
});

const account = (id: string, fields: Partial<TAdminAccount> = {}): TAdminAccount => ({
  id,
  name: id,
  email: `${id}@uni.example`,
  role: 'USER',
  provider: 'local',
  status: 'active',
  sessions: 1,
  spent: 0,
  credits: 2_000_000,
  createdAt: '2026-07-01T00:00:00.000Z',
  ...fields,
});

const admin = account('admin', { role: 'ADMIN' });
const reza = account('reza', { status: 'pending' });
const sara = account('sara');

let get: jest.SpyInstance;
let patch: jest.SpyInstance;
let put: jest.SpyInstance;

function show(accounts = [admin, reza, sara], total = accounts.length, error?: Error) {
  get = jest.spyOn(axios, 'get').mockImplementation(async (url) => {
    if (!url.includes('/api/admin/accounts')) {
      return ok({ balance: { enabled: true, display: 'credits' }, interface: {} });
    }
    if (error) {
      throw error;
    }
    return ok({ accounts, total, counts: { active: 2, pending: 1, suspended: 0, rejected: 0 } });
  });
  patch = jest.spyOn(axios, 'patch').mockResolvedValue(ok({ account: sara }));
  put = jest.spyOn(axios, 'put').mockResolvedValue(ok({ account: sara }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <RecoilRoot>
      <QueryClientProvider client={client}>
        <List />
      </QueryClientProvider>
    </RecoilRoot>,
  );
}

const row = async (name: string) => {
  const email = await screen.findByText(`${name}@uni.example`);
  return within(email.closest('li') as HTMLElement);
};
const sent = (spy: jest.SpyInstance) => {
  const [url, body] = spy.mock.calls[0];
  return [url, typeof body === 'string' ? JSON.parse(body) : body];
};

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
  mockShowToast.mockClear();
});

describe('Accounts', () => {
  it('approves a waiting account', async () => {
    show();
    await userEvent.click((await row('reza')).getByRole('button', { name: /^Approve/ }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(sent(patch)).toEqual(['/api/admin/accounts/reza/status', { status: 'active' }]);
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ status: 'success' })),
    );
  });

  it('suspends only after a confirmation', async () => {
    show();
    const item = await row('sara');
    await userEvent.click(item.getByRole('button', { name: /^Suspend/ }));
    expect(patch).not.toHaveBeenCalled();
    expect(item.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(item.getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(sent(patch)).toEqual(['/api/admin/accounts/sara/status', { status: 'suspended' }]);
  });

  it('offers no way to suspend the admin who is looking', async () => {
    show();
    const item = await row('admin');
    expect(item.getByText('You')).toBeInTheDocument();
    expect(item.queryByRole('button', { name: /^Suspend/ })).not.toBeInTheDocument();
  });

  it('sets the credits of an account, down to nothing', async () => {
    show();
    const item = await row('sara');
    const open = await item.findByRole('button', { name: /^Set credits/ });
    await userEvent.click(open);
    const field = item.getByRole('spinbutton');
    expect(field).toHaveValue(2_000_000);
    await userEvent.clear(field);
    expect(item.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(field, '0');
    await userEvent.click(item.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(sent(put)).toEqual(['/api/admin/accounts/sara/credits', { credits: 0 }]);
  });

  it('narrows to the waiting accounts, and pages', async () => {
    show([reza], 45);
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        expect.stringContaining('status=pending'),
        expect.anything(),
      ),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Older' }));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(expect.stringContaining('offset=20'), expect.anything()),
    );
  });

  it('says so when a change is refused', async () => {
    show();
    patch.mockRejectedValueOnce(
      new AxiosError('refused', '403', undefined, undefined, {
        ...ok({ code: 'forbidden' }),
        status: 403,
      }),
    );
    await userEvent.click((await row('reza')).getByRole('button', { name: /^Reject/ }));
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith({
        status: 'error',
        message: "Only an admin can change an admin's account.",
      }),
    );
  });

  it('says so when the list cannot load', async () => {
    show([], 0, new Error('down'));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
  });
});
