import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { useTransfer } from '@/hooks/use-transfer';
import { ApiError, api } from '@/lib/api-client';

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api-client')>()),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

const values = { accountNumber: '9000000003', amount: 500 };

describe('LP-102: the Idempotency-Key the dashboard sends', () => {
  const setup = () => {
    vi.mocked(api.post).mockReset();
    const client = new QueryClient();
    return renderHook(() => useTransfer(), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    }).result;
  };
  const keys = () => vi.mocked(api.post).mock.calls.map(([, , options]) => options?.headers?.['Idempotency-Key']);
  const send = async (hook: ReturnType<typeof setup>, body: typeof values, outcome: Error | null) => {
    if (outcome) vi.mocked(api.post).mockRejectedValueOnce(outcome);
    else vi.mocked(api.post).mockResolvedValueOnce({ data: { reference: 'TRF-1' } });
    await act(async () => {
      await hook.current.mutateAsync(body).catch(() => undefined);
    });
  };

  it('stays the same while the outcome is unknown', async () => {
    const hook = setup();
    await send(hook, values, new ApiError(0, 'NETWORK_ERROR', 'offline'));
    await send(hook, values, new ApiError(500, 'INTERNAL_ERROR', 'boom'));
    await send(hook, values, new ApiError(409, 'IDEMPOTENCY_REQUEST_IN_PROGRESS', 'busy'));
    await send(hook, values, null);
    expect(new Set(keys()).size).toBe(1);
  });

  it('changes once the outcome is known or the transfer is different', async () => {
    const hook = setup();
    await send(hook, values, new ApiError(422, 'INSUFFICIENT_FUNDS', 'too low'));
    await send(hook, values, new ApiError(0, 'NETWORK_ERROR', 'offline'));
    await send(hook, { ...values, amount: 600 }, null);
    await send(hook, { ...values, amount: 600 }, null);
    expect(new Set(keys()).size).toBe(4);
  });
});
