import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { AttemptTimeline } from '@/components/organisms/attempt-timeline';
import { api } from '@/lib/api-client';
import type { AutoRepayAttempt, AutoRepayStatus } from '@/lib/types';

vi.mock('@/lib/api-client', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));

const idle: AutoRepayStatus = { enabled: true, nextAttempt: { at: '2025-05-10T07:00:00.000Z', amount: 1 }, preview: null, attemptInProgress: false };
const attempts: AutoRepayAttempt[] = [
  { id: 2, scheduledAt: '2025-04-10T13:00:00.000Z', amountAttempted: 10_000, amountCollected: 10_000, result: 'collected', reason: null },
  { id: 1, scheduledAt: '2025-04-10T07:00:00.000Z', amountAttempted: 23_000, amountCollected: 13_000, result: 'partial', reason: 'insufficient_funds' },
];

const show = (status = idle) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AttemptTimeline loanId={7} status={status} />
    </QueryClientProvider>,
  );
  return client;
};

describe('AttemptTimeline', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset(); // braces matter: a returned function would run as clean-up
  });
  afterEach(() => vi.useRealTimers());

  it('shows a loading state, then every attempt, newest first', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: attempts });
    show();
    expect(screen.getByLabelText('Loading attempts')).toBeInTheDocument();

    const items = await screen.findAllByRole('listitem');
    expect(items[0]).toHaveTextContent(/10 Apr.*14:00.*Collected/);
    expect(items[1]).toHaveTextContent(/08:00.*13,000\.00 of .*23,000\.00 · Your wallet balance was too low.*Part collected/);
  });

  it('shows an empty state', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: [] });
    show();
    expect(await screen.findByText('No attempts yet')).toBeInTheDocument();
  });

  it('shows an error and recovers on retry', async () => {
    vi.mocked(api.get).mockRejectedValueOnce(new Error('down')).mockResolvedValue({ data: attempts });
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not load');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByRole('listitem')).toHaveLength(2);
  });

  it('polls while an attempt is in progress and refreshes balances when it lands', async () => {
    vi.useFakeTimers();
    vi.mocked(api.get).mockResolvedValueOnce({ data: [] }).mockResolvedValue({ data: attempts });
    const client = show({ ...idle, attemptInProgress: true });
    client.setQueryData(['wallet'], { balance: 1 });
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByRole('status')).toHaveTextContent('Attempt in progress');
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);

    await act(() => vi.advanceTimersByTimeAsync(3_100));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(client.getQueryState(['wallet'])?.isInvalidated).toBe(true);
  });
});
