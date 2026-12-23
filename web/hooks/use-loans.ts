'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import type { LoanDetail, LoanSummary } from '@/lib/types';
import { autoRepayPollInterval } from './use-auto-repay';

export function useLoans() {
  return useQuery({
    queryKey: ['loans'],
    queryFn: async () => (await api.get<{ data: LoanSummary[] }>('/loans')).data,
  });
}

export function useLoan(loanId: number) {
  return useQuery({
    queryKey: ['loan', loanId],
    queryFn: async ({ signal }) => (await api.get<{ data: LoanDetail }>(`/loans/${loanId}`, { signal })).data,
    staleTime: 0,
    refetchInterval: (query) => autoRepayPollInterval(query.state.data?.autoRepay),
  });
}

export function useApplyForLoan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (values: { principal: number; tenureMonths: number }) =>
      (await api.post<{ data: LoanDetail }>('/loans', values)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['loans'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
    },
  });
}

export function useRepayLoan(loanId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (amount: number) =>
      (
        await api.post<{ data: { reference: string; amount: number; loan: LoanDetail } }>(
          `/loans/${loanId}/repayments`,
          { amount },
        )
      ).data,
    onSuccess: ({ loan }) => {
      queryClient.setQueryData(['loan', loanId], loan);
    },
    // Also after an error: the request may have gone through even though the answer never arrived.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['loan', loanId] });
      void queryClient.invalidateQueries({ queryKey: ['loans'] });
      void queryClient.invalidateQueries({ queryKey: ['wallet'] });
      void queryClient.invalidateQueries({ queryKey: ['transactions'] });
    },
  });
}
