import { RecoilRoot } from 'recoil';
import { QueryKeys } from 'librechat-data-provider';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CreditsReturn from '../Return';

const mockShowToast = jest.fn();
jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: mockShowToast }),
}));

function Where() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}

function mount(path: string) {
  const client = new QueryClient();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <RecoilRoot>
        <MemoryRouter initialEntries={[path]}>
          <CreditsReturn />
          <Where />
        </MemoryRouter>
      </RecoilRoot>
    </QueryClientProvider>,
  );
  return invalidate;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockShowToast.mockReset();
});
afterEach(() => jest.useRealTimers());

describe('CreditsReturn', () => {
  it('confirms a payment, reads the balance now and once more, and drops the parameter', () => {
    const invalidate = mount('/c/new?credits=paid&x=1');
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ status: 'success' }));
    expect(screen.getByRole('status')).toHaveTextContent('/c/new?x=1');
    expect(invalidate).toHaveBeenCalledWith([QueryKeys.balance]);
    const calls = invalidate.mock.calls.length;
    act(() => {
      jest.advanceTimersByTime(5_000);
    });
    expect(invalidate.mock.calls.length).toBeGreaterThan(calls);
    expect(mockShowToast).toHaveBeenCalledTimes(1);
  });

  it('says nothing was charged after a cancelled payment', () => {
    const invalidate = mount('/c/new?credits=cancelled');
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ status: 'info' }));
    expect(invalidate).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(/^\/c\/new$/);
  });

  it('does nothing for any other address', () => {
    mount('/c/new?credits=other');
    expect(mockShowToast).not.toHaveBeenCalled();
  });
});
