import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { useLoan, useRepayLoan } from '@/hooks/use-loans';
import { api } from '@/lib/api-client';

vi.mock('@/lib/api-client', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));

describe('LP-107: the dashboard shows stale or foreign loan data', () => {
  const setup = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    return { client, wrapper };
  };

  it("never shows one loan's data under another", async () => {
    vi.mocked(api.get).mockImplementation(async (path: string) =>
      path === '/loans/1' ? { data: { id: 1 } } : new Promise(() => undefined),
    );
    const { wrapper } = setup();
    const { result, rerender } = renderHook(({ id }) => useLoan(id), { wrapper, initialProps: { id: 1 } });
    await waitFor(() => expect(result.current.data?.id).toBe(1));
    rerender({ id: 2 });
    expect(result.current.data).toBeUndefined();
  });

  it('refreshes loan, wallet and history after a repayment', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { reference: 'RPY-1', amount: 50, loan: { id: 7, outstanding: 50 } } });
    const { client, wrapper } = setup();
    for (const key of [['loan', 7], ['loans'], ['wallet'], ['transactions', 1, 10]]) client.setQueryData(key, { stale: true });
    const { result } = renderHook(() => useRepayLoan(7), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(50);
    });
    expect(client.getQueryData(['loan', 7])).toEqual({ id: 7, outstanding: 50 });
    for (const key of [['loans'], ['wallet'], ['transactions', 1, 10]]) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    }
  });
});
