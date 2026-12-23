export type InstalmentStatus = 'pending' | 'partially_paid' | 'paid';

export interface Instalment {
  number: number;
  dueDate: string;
  principal: number;
  interest: number;
  amount: number;
  amountPaid: number;
  status: InstalmentStatus;
  paidAt: string | null;
  /**
   * Late fees sit beside amountPaid, not in it: the previous version closes an instalment when amountPaid reaches amount,
   * and copies fields it does not know when it rewrites the schedule. Missing means none.
   */
  lateFee?: number;
  lateFeePaid?: number;
}

export type LoanStatus = 'active' | 'overdue' | 'closed';

export interface LoanRow {
  id: number;
  reference: string;
  user_id: number;
  wallet_id: number;
  principal: number;
  interest_rate: number;
  interest: number;
  total_repayable: number;
  amount_paid: number;
  /** amount_paid covers principal and interest only. Late fees are tracked in the two columns below. */
  late_fees: number;
  late_fees_paid: number;
  late_fees_accrued_on: string | Date | null;
  auto_repay_enabled?: boolean | number;
  auto_repay_next_attempt_at?: Date | null;
  tenure_months: number;
  status: LoanStatus;
  schedule: Instalment[] | string;
  next_due_date: string | Date | null;
  disbursed_at: Date;
  closed_at: Date | null;
  created_at: Date;
  updated_at: Date;
}
