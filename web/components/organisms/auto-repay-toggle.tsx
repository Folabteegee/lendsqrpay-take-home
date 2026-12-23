'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/atoms/button';
import { Spinner } from '@/components/atoms/spinner';
import { useSetAutoRepay } from '@/hooks/use-auto-repay';
import { formatDateTime, formatNaira } from '@/lib/format';
import type { AutoRepayStatus } from '@/lib/types';

export function AutoRepayToggle({ loanId, status }: { loanId: number; status: AutoRepayStatus }) {
  const [confirming, setConfirming] = useState(false);
  const save = useSetAutoRepay(loanId);
  const { enabled, nextAttempt, preview, attemptInProgress } = status;
  const upcoming = enabled ? nextAttempt : preview;

  const confirm = () =>
    save.mutate(!enabled, {
      onSuccess: () => {
        setConfirming(false);
        toast.success(enabled ? 'Auto-repay is off' : 'Auto-repay is on');
      },
      onError: (error) => toast.error(error.message),
    });

  return (
    <section className="grid gap-4 rounded-2xl border p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 id="auto-repay-title" className="text-base font-semibold">
            Auto-repay
          </h2>
          <p className="text-sm text-muted-foreground">
            {attemptInProgress
              ? 'Collecting your repayment now…'
              : enabled && nextAttempt
                ? `Next: ${formatNaira(nextAttempt.amount)} on ${formatDateTime(nextAttempt.at)}`
                : 'Pay each instalment from your wallet on its due date.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-labelledby="auto-repay-title"
          disabled={save.isPending || confirming}
          onClick={() => setConfirming(true)}
          className={`relative h-6 w-11 shrink-0 rounded-full outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-50 ${enabled ? 'bg-brand' : 'bg-input'}`}
        >
          <span className={`absolute top-0.5 left-0.5 size-5 rounded-full bg-white transition-transform ${enabled ? 'translate-x-5' : ''}`} />
        </button>
      </div>

      {confirming ? (
        <div role="alertdialog" aria-labelledby="auto-repay-confirm" aria-describedby="auto-repay-detail" className="grid gap-3 rounded-xl bg-muted p-4">
          <p id="auto-repay-confirm" className="text-sm font-medium">
            {enabled ? 'Turn off Auto-repay?' : 'Turn on Auto-repay?'}
          </p>
          <p id="auto-repay-detail" className="text-sm text-muted-foreground">
            {enabled ? (
              attemptInProgress ? (
                'The collection that has already started will finish. There will be no others.'
              ) : upcoming ? (
                <>
                  We will not collect {formatNaira(upcoming.amount)} on {formatDateTime(upcoming.at)}. You will need to repay it yourself.
                </>
              ) : null
            ) : upcoming ? (
              <>
                We will first take <strong>{formatNaira(upcoming.amount)}</strong> from your wallet on <strong>{formatDateTime(upcoming.at)}</strong>{' '}
                (Lagos time). If your balance is lower, we take what is there and try again later.
              </>
            ) : null}
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant={enabled ? 'destructive' : 'brand'} disabled={save.isPending} onClick={confirm} autoFocus>
              {save.isPending ? <Spinner /> : null}
              {enabled ? 'Turn off' : 'Turn on'}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={save.isPending} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
