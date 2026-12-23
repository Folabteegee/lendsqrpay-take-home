'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { ApiError, api } from '@/lib/api-client';
import type { TransferReceipt } from '@/lib/types';

export interface TransferValues {
  accountNumber: string;
  amount: number;
  narration?: string;
}

/** A definite answer. Anything else (offline, 5xx, still in progress) may have moved money, so the key must be reused. */
function isFinal(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.code !== 'IDEMPOTENCY_REQUEST_IN_PROGRESS';
}

export function useTransfer() {
  const queryClient = useQueryClient();
  const pending = useRef<{ transfer: string; key: string } | null>(null);

  const keyFor = (values: TransferValues) => {
    const transfer = JSON.stringify([values.accountNumber, values.amount, values.narration ?? null]);
    if (pending.current?.transfer !== transfer) {
      pending.current = { transfer, key: crypto.randomUUID() };
    }
    return pending.current.key;
  };

  return useMutation({
    mutationFn: async (values: TransferValues) =>
      (
        await api.post<{ data: TransferReceipt }>('/wallet/transfers', values, {
          headers: { 'Idempotency-Key': keyFor(values) },
          retries: 2,
        })
      ).data,
    onSuccess: () => {
      pending.current = null;
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
    },
    onError: (error) => {
      if (isFinal(error)) {
        pending.current = null;
      }
    },
  });
}
