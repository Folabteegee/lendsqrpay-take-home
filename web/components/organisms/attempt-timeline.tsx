'use client';

import { CalendarClock } from 'lucide-react';
import { Badge } from '@/components/atoms/badge';
import { Skeleton } from '@/components/atoms/skeleton';
import { Spinner } from '@/components/atoms/spinner';
import { EmptyState } from '@/components/molecules/empty-state';
import { ErrorState } from '@/components/molecules/error-state';
import { useAutoRepayAttempts } from '@/hooks/use-auto-repay';
import { formatDateTime, formatNaira } from '@/lib/format';
import type { AttemptResult, AutoRepayStatus } from '@/lib/types';

const results: Record<AttemptResult, { label: string; variant: 'success' | 'warning' | 'secondary' | 'destructive' }> = {
  collected: { label: 'Collected', variant: 'success' },
  partial: { label: 'Part collected', variant: 'warning' },
  nothing_collected: { label: 'Nothing collected', variant: 'secondary' },
  failed: { label: 'Failed', variant: 'destructive' },
};

const reasons: Record<string, string> = {
  insufficient_funds: 'Your wallet balance was too low',
  wallet_unavailable: 'Your wallet is not active',
  internal_error: 'Something went wrong on our side',
};

export function AttemptTimeline({ loanId, status }: { loanId: number; status: AutoRepayStatus }) {
  const { data: attempts, isPending, isError, refetch } = useAutoRepayAttempts(loanId, status);

  return (
    <section className="rounded-2xl border" aria-labelledby="attempts-title">
      <h2 id="attempts-title" className="px-6 pt-5 pb-2 text-base font-semibold">
        Auto-repay history
      </h2>
      {status.attemptInProgress ? (
        <p role="status" className="flex items-center gap-2 px-6 py-2 text-sm text-muted-foreground">
          <Spinner /> Attempt in progress
        </p>
      ) : null}
      {isPending ? (
        <div className="grid gap-3 px-6 py-4" aria-busy aria-label="Loading attempts">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : isError ? (
        <ErrorState message="We could not load your Auto-repay history." onRetry={() => refetch()} />
      ) : attempts.length === 0 ? (
        <EmptyState icon={CalendarClock} title="No attempts yet" description="Each time we collect a repayment for you, it will show here." />
      ) : (
        <ol className="divide-y px-6 pb-2">
          {attempts.map((attempt) => (
            <li key={attempt.id} className="flex items-start justify-between gap-4 py-3.5">
              <div className="space-y-0.5">
                <time dateTime={attempt.scheduledAt} className="text-sm font-medium">
                  {formatDateTime(attempt.scheduledAt)}
                </time>
                <p className="text-[13px] text-muted-foreground">
                  {formatNaira(attempt.amountCollected)} of {formatNaira(attempt.amountAttempted)}
                  {attempt.reason ? ` · ${reasons[attempt.reason] ?? attempt.reason}` : ''}
                </p>
              </div>
              <Badge variant={results[attempt.result].variant}>{results[attempt.result].label}</Badge>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
