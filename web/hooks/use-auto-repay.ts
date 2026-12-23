'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api } from '@/lib/api-client';
import type { AppNotification, AutoRepayAttempt, AutoRepayStatus, LoanDetail } from '@/lib/types';

const IN_PROGRESS_POLL_MS = 3_000;
const IDLE_POLL_MS = 30_000;

/** Polls quickly while an attempt is running, slowly while one is ahead, and not at all when Auto-repay is off. */
export function autoRepayPollInterval(status: AutoRepayStatus | undefined): number | false {
  if (!status?.enabled || !status.nextAttempt) {
    return false;
  }
  return status.attemptInProgress ? IN_PROGRESS_POLL_MS : IDLE_POLL_MS;
}

export function useSetAutoRepay(loanId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean) =>
      (await api.put<{ data: Pick<AutoRepayStatus, 'enabled' | 'nextAttempt'> }>(`/loans/${loanId}/auto-repay`, { enabled })).data,
    onSuccess: (saved) => {
      queryClient.setQueryData<LoanDetail>(['loan', loanId], (loan) =>
        loan?.autoRepay ? { ...loan, autoRepay: { ...loan.autoRepay, ...saved, attemptInProgress: false } } : loan,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['loan', loanId] }),
  });
}

export function useAutoRepayAttempts(loanId: number, status: AutoRepayStatus) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['auto-repay-attempts', loanId],
    queryFn: async ({ signal }) => (await api.get<{ data: AutoRepayAttempt[] }>(`/loans/${loanId}/auto-repay/attempts`, { signal })).data,
    staleTime: 0,
    refetchInterval: autoRepayPollInterval(status),
  });

  // A new attempt may have moved money, so everything that shows a balance is out of date.
  const latest = query.data ? (query.data[0]?.id ?? 0) : undefined;
  const seen = useRef(latest);
  useEffect(() => {
    if (seen.current !== undefined && latest !== undefined && latest !== seen.current) {
      for (const queryKey of [['loan', loanId], ['loans'], ['wallet'], ['transactions'], ['notifications']]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    }
    seen.current = latest;
  }, [latest, loanId, queryClient]);

  return query;
}

export function useNotifications() {
  return useQuery({
    queryKey: ['notifications'],
    queryFn: async () => (await api.get<{ data: AppNotification[] }>('/notifications?limit=5')).data,
    refetchInterval: IDLE_POLL_MS,
  });
}
