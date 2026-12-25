import { RecoilRoot } from 'recoil';
import userEvent from '@testing-library/user-event';
import { dataService } from 'librechat-data-provider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import type { TSpendResponse } from 'librechat-data-provider';
import Spend from '../Spend';
import store from '~/store';

jest.mock('librechat-data-provider', () => {
  const actual =
    jest.requireActual<typeof import('librechat-data-provider')>('librechat-data-provider');
  return { ...actual, dataService: { ...actual.dataService } };
});
let mockDisplay = 'credits';
jest.mock('~/hooks/useBalanceDisplay', () => ({
  __esModule: true,
  default: () => ({ display: mockDisplay }),
}));

const heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
heatmap[2][14] = 400;
const spend: TSpendResponse = {
  days: 30,
  heatmap,
  total: 400,
  models: [
    { model: 'claude', credits: 300, tokens: 30 },
    { model: null, credits: 100, tokens: 10 },
  ],
};
let getSpend: jest.SpyInstance;

const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RecoilRoot
        initializeState={({ set }) => {
          set(store.queriesEnabled, true);
          set(store.lang, 'en');
        }}
      >
        <Spend />
      </RecoilRoot>
    </QueryClientProvider>,
  );
const rows = async () =>
  within(await screen.findByRole('list', { name: 'Usage by model' })).getAllByRole('listitem');

describe('Spend', () => {
  beforeEach(() => {
    mockDisplay = 'credits';
    getSpend = jest.spyOn(dataService, 'getSpend').mockResolvedValue(spend);
  });

  it('lists what each model took and when', async () => {
    mount();
    expect(screen.getByTestId('spend-loading')).toBeInTheDocument();
    const [first, second] = await rows();
    expect(first).toHaveTextContent('claude');
    expect(first).toHaveTextContent('300');
    expect(first).toHaveTextContent('75%');
    expect(second).toHaveTextContent('Unknown');
    expect(screen.getByText(/Tuesday at 2:00.*400/)).toBeInTheDocument();
  });

  it('asks for another period in the time zone of the browser', async () => {
    mount();
    await rows();
    await userEvent.click(screen.getByRole('radio', { name: '7 days' }));
    await waitFor(() =>
      expect(getSpend).toHaveBeenLastCalledWith({
        days: 7,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    );
  });

  it('adds the smaller models up in one row', async () => {
    const models = Array.from({ length: 9 }, (_, index) => ({
      model: `m${index}`,
      credits: 10,
      tokens: 1,
    }));
    getSpend.mockResolvedValue({ ...spend, models, total: 90 });
    mount();
    const all = await rows();
    expect(all).toHaveLength(7);
    expect(all[6]).toHaveTextContent('Other models');
    expect(all[6]).toHaveTextContent('30');
  });

  it('shows shares only where the deployment shows balances as a share', async () => {
    mockDisplay = 'percent';
    mount();
    const [first] = await rows();
    expect(first).toHaveTextContent(/^claude75%$/);
    expect(document.body).not.toHaveTextContent('300');
    expect(document.body).not.toHaveTextContent('400');
  });

  it('says when nothing was spent', async () => {
    getSpend.mockResolvedValue({ ...spend, models: [], total: 0 });
    mount();
    expect(await screen.findByText('No activity in this period')).toBeInTheDocument();
  });

  it('says when the models used were free', async () => {
    const models = [{ model: 'local', credits: 0, tokens: 76 }];
    getSpend.mockResolvedValue({ ...spend, models, total: 0 });
    mount();
    expect(await screen.findByText(/cost no credits/)).toBeInTheDocument();
  });

  it('offers another try after a failure', async () => {
    getSpend.mockRejectedValueOnce(new Error('offline'));
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent('Your usage could not be loaded.');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await rows()).toHaveLength(2);
  });
});
