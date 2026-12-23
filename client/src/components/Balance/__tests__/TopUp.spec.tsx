import { RecoilRoot } from 'recoil';
import userEvent from '@testing-library/user-event';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { TAdminCreditOrder, TCreditOrder } from 'librechat-data-provider';
import type { AxiosResponse } from 'axios';
import type { ReactNode } from 'react';
import Review from '../Review';
import TopUp from '../TopUp';

const mockShowToast = jest.fn();
jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: mockShowToast }),
}));

function ok<T>(data: T): AxiosResponse<T> {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config: { headers: new AxiosHeaders() },
  };
}

function refused(status: number, code: string): AxiosError {
  const response = { ...ok({ code }), status };
  return new AxiosError('refused', String(status), undefined, undefined, response);
}

const startup = (credits: object) => ({
  balance: { enabled: true, display: 'credits' },
  interface: {},
  credits: {
    packages: [
      { id: 'starter', credits: 5_000_000, price: { amount: 5, currency: 'eur' } },
      { id: 'semester', credits: 20_000_000, label: 'Semester' },
    ],
    instructions: 'Transfer to the association account, then send a request.',
    requests: true,
    checkout: false,
    ...credits,
  },
});

const order: TCreditOrder = {
  id: 'a'.repeat(24),
  kind: 'request',
  status: 'pending',
  credits: 5_000_000,
  createdAt: '2026-07-01T00:00:00.000Z',
};

/** The body of the last call to a path; the request layer sends it as a JSON string. */
function posted(path: string): unknown {
  const call = [...post.mock.calls].reverse().find(([url]) => url === path);
  return call && typeof call[1] === 'string' ? JSON.parse(call[1]) : call?.[1];
}

let get: jest.SpyInstance;
let post: jest.SpyInstance;

function setup({
  credits = {},
  orders = [order] as TCreditOrder[],
  admin = [] as TAdminCreditOrder[],
} = {}) {
  get = jest.spyOn(axios, 'get').mockImplementation(async (url: string) => {
    if (url === '/api/config') return ok(startup(credits));
    if (url === '/api/credits/orders') return ok({ orders });
    if (url.startsWith('/api/credits/admin/orders')) return ok({ orders: admin });
    throw new Error(`Unexpected GET ${url}`);
  });
  post = jest.spyOn(axios, 'post').mockResolvedValue(ok({ order }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, cacheTime: 0 } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <RecoilRoot>{children}</RecoilRoot>
      </QueryClientProvider>
    );
  }
  return { Wrapper, client };
}

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
  mockShowToast.mockReset();
});

describe('TopUp', () => {
  it('shows the instructions, the packages and the earlier requests', async () => {
    const { Wrapper } = setup();
    render(<TopUp />, { wrapper: Wrapper });
    expect(await screen.findByText(/Transfer to the association account/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /5,000,000 credits · €5\.00/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Semester' })).toBeInTheDocument();
    const list = await screen.findByRole('region', { name: 'Your requests and payments' });
    expect(within(list).getByText('Waiting')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pay by card' })).not.toBeInTheDocument();
  });

  it('sends a request for the chosen package with the note', async () => {
    const user = userEvent.setup();
    const { Wrapper } = setup();
    render(<TopUp />, { wrapper: Wrapper });
    await user.click(await screen.findByRole('radio', { name: 'Semester' }));
    await user.type(screen.getByLabelText('Note for the admin (optional)'), ' Paid on Monday ');
    await user.click(screen.getByRole('button', { name: 'Request credits' }));
    await waitFor(() =>
      expect(posted('/api/credits/requests')).toEqual({
        packageId: 'semester',
        note: 'Paid on Monday',
      }),
    );
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ status: 'success' })),
    );
  });

  it('says why a request was refused', async () => {
    const user = userEvent.setup();
    const { Wrapper } = setup();
    render(<TopUp />, { wrapper: Wrapper });
    post.mockRejectedValueOnce(refused(409, 'too_many_pending'));
    await user.click(await screen.findByRole('button', { name: 'Request credits' }));
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith({
        status: 'error',
        message: expect.stringMatching(/most requests waiting/),
      }),
    );
  });

  it('cancels a waiting request', async () => {
    const user = userEvent.setup();
    const { Wrapper } = setup();
    render(<TopUp />, { wrapper: Wrapper });
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        `/api/credits/orders/${order.id}/cancel`,
        undefined,
        expect.anything(),
      ),
    );
  });

  it('offers card payment only for a priced package, and goes only to an https page', async () => {
    const user = userEvent.setup();
    const assign = jest.fn();
    const { Wrapper } = setup({ credits: { checkout: true } });
    render(<TopUp go={assign} />, { wrapper: Wrapper });
    const pay = await screen.findByRole('button', { name: 'Pay by card' });
    post.mockResolvedValueOnce(ok({ url: 'javascript:alert(1)' }));
    await user.click(pay);
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' })),
    );
    expect(assign).not.toHaveBeenCalled();

    post.mockResolvedValueOnce(ok({ url: 'https://checkout.stripe.com/c/1' }));
    await user.click(pay);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/1'));

    await user.click(screen.getByRole('radio', { name: 'Semester' }));
    expect(screen.queryByRole('button', { name: 'Pay by card' })).not.toBeInTheDocument();
  });

  it('shows a retry when the requests cannot be loaded', async () => {
    const { Wrapper } = setup();
    get.mockImplementation(async (url: string) => {
      if (url === '/api/config') return ok(startup({}));
      throw refused(500, 'x');
    });
    render(<TopUp />, { wrapper: Wrapper });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your requests could not be loaded.',
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('renders nothing while top-up is off', async () => {
    const { Wrapper } = setup();
    get.mockImplementation(async (url: string) => {
      if (url === '/api/config') return ok({ balance: { enabled: true } });
      return ok({ orders: [] });
    });
    const { container } = render(<TopUp />, { wrapper: Wrapper });
    await waitFor(() => expect(get).toHaveBeenCalledWith('/api/config', expect.anything()));
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Review', () => {
  const waiting: TAdminCreditOrder = {
    ...order,
    note: 'Paid by transfer',
    user: { id: 'u1', name: 'Sara', email: 'sara@example.com' },
  };

  it('lists waiting requests and approves one', async () => {
    const user = userEvent.setup();
    const { Wrapper } = setup({ admin: [waiting] });
    render(<Review />, { wrapper: Wrapper });
    expect(await screen.findByText('Sara')).toBeInTheDocument();
    expect(screen.getByText('Paid by transfer')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        `/api/credits/admin/orders/${order.id}/approve`,
        undefined,
        expect.anything(),
      ),
    );
  });

  it('rejects with a reason', async () => {
    const user = userEvent.setup();
    const { Wrapper } = setup({ admin: [waiting] });
    render(<Review />, { wrapper: Wrapper });
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    await user.type(screen.getByLabelText(/Reason, shown to the person/), 'No transfer found');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() =>
      expect(posted(`/api/credits/admin/orders/${order.id}/reject`)).toEqual({
        reason: 'No transfer found',
      }),
    );
  });

  it('says when nothing is waiting', async () => {
    const { Wrapper } = setup();
    render(<Review />, { wrapper: Wrapper });
    expect(await screen.findByText('No requests are waiting.')).toBeInTheDocument();
  });

  it('grants whole credits to an email, and says when no account has it', async () => {
    const user = userEvent.setup();
    const { Wrapper } = setup();
    render(<Review />, { wrapper: Wrapper });
    const submit = await screen.findByRole('button', { name: 'Add credits' });
    await user.type(screen.getByLabelText('Email'), 'sara@example.com');
    await user.type(screen.getByLabelText('Credits'), '1.5');
    expect(submit).toBeDisabled();
    await user.clear(screen.getByLabelText('Credits'));
    await user.type(screen.getByLabelText('Credits'), '2000000');
    post.mockRejectedValueOnce(refused(404, 'no_user'));
    await user.click(submit);
    await waitFor(() =>
      expect(posted('/api/credits/admin/grants')).toEqual({
        email: 'sara@example.com',
        credits: 2_000_000,
      }),
    );
    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith({
        status: 'error',
        message: 'No account has that email.',
      }),
    );
  });
});
