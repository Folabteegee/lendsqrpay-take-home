'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { Skeleton } from '@/components/atoms/skeleton';
import { ErrorState } from '@/components/molecules/error-state';
import { PageHeader } from '@/components/molecules/page-header';
import { AttemptTimeline } from '@/components/organisms/attempt-timeline';
import { AutoRepayToggle } from '@/components/organisms/auto-repay-toggle';
import { LoanOverview } from '@/components/organisms/loan-overview';
import { RepayForm } from '@/components/organisms/repay-form';
import { RepaymentSchedule } from '@/components/organisms/repayment-schedule';
import { useLoan } from '@/hooks/use-loans';
import { formatNaira } from '@/lib/format';

export default function LoanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: loan, isPending, isError, refetch } = useLoan(Number(id));

  return (
    <div className="grid gap-8">
      <Link href="/loans" className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" />
        All loans
      </Link>
      {isPending ? (
        <div className="grid gap-6">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-44 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : isError ? (
        <ErrorState message="We could not load this loan." onRetry={() => refetch()} />
      ) : (
        <>
          <PageHeader title={`${formatNaira(loan.principal)} loan`} description={`Total to repay ${formatNaira(loan.totalRepayable)}`} />
          <LoanOverview loan={loan} />
          <div className="grid items-start gap-8 lg:grid-cols-[1fr_340px]">
            <div className="grid gap-8">
              <RepaymentSchedule schedule={loan.schedule} />
              {loan.autoRepay ? <AttemptTimeline loanId={loan.id} status={loan.autoRepay} /> : null}
            </div>
            {loan.status !== 'closed' ? (
              <div className="grid gap-8">
                <RepayForm key={loan.id} loan={loan} />
                {loan.autoRepay ? <AutoRepayToggle key={loan.id} loanId={loan.id} status={loan.autoRepay} /> : null}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
