import { db } from '../../src/db/knex';

/**
 * How the version now in production repays a loan, copied from commit dae7c0d (schedule.ts and repayment.service.ts).
 * It knows nothing about late fees. Keep it as it is: these tests stand in for old instances during a rollout.
 */
export async function repayWithPreviousVersion(loanId: number, amount: number): Promise<void> {
  const round = (value: number) => Math.round(value * 100) / 100;
  await db.transaction(async (trx) => {
    const loan = await trx('loans').where({ id: loanId }).forUpdate().first();
    const wallet = await trx('wallets').where({ id: loan.wallet_id }).forUpdate().first();
    let remaining = amount;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const schedule = loan.schedule.map((instalment: any) => {
      if (remaining <= 0 || instalment.status === 'paid') return instalment;
      const applied = Math.min(round(instalment.amount - instalment.amountPaid), remaining);
      remaining = round(remaining - applied);
      const amountPaid = round(instalment.amountPaid + applied);
      const paid = amountPaid >= instalment.amount;
      return { ...instalment, amountPaid, status: paid ? 'paid' : 'partially_paid', paidAt: paid ? new Date().toISOString() : instalment.paidAt };
    });
    const amountPaid = round(loan.amount_paid + amount);
    const closed = amountPaid >= loan.total_repayable;
    const reference = `RPY-OLD-${loanId}-${Math.random().toString(36).slice(2)}`;
    await trx('wallets').where({ id: wallet.id }).update({ balance: round(wallet.balance - amount) });
    await trx('ledger_entries').insert({ wallet_id: wallet.id, direction: 'debit', amount, category: 'loan_repayment', reference });
    await trx('repayments').insert({ reference, loan_id: loanId, wallet_id: wallet.id, amount, source: 'manual' });
    await trx('loans').where({ id: loanId }).update({
      schedule: JSON.stringify(schedule),
      amount_paid: amountPaid,
      next_due_date: closed ? null : (schedule.find((i: { status: string }) => i.status !== 'paid')?.dueDate ?? null),
      status: closed ? 'closed' : loan.status,
      closed_at: closed ? new Date() : null,
    });
  });
}
