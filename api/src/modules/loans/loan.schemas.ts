import { z } from 'zod';
import { config } from '../../config';
import { isValidAmount } from '../../lib/money';

export const applyForLoanSchema = z.object({
  principal: z
    .number()
    .refine(isValidAmount, 'Principal must be a positive value with at most 2 decimal places')
    .refine((value) => value >= config.loans.minPrincipal, `Minimum loan is NGN ${config.loans.minPrincipal}`)
    .refine((value) => value <= config.loans.maxPrincipal, `Maximum loan is NGN ${config.loans.maxPrincipal}`),
  tenureMonths: z.number().int().min(1).max(config.loans.maxTenureMonths),
});

export const loanIdParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const repaymentSchema = z.object({
  amount: z.number().refine(isValidAmount, 'Amount must be a positive value with at most 2 decimal places'),
});

export const autoRepaySchema = z.object({ enabled: z.boolean() });

export type ApplyForLoanInput = z.infer<typeof applyForLoanSchema>;
export type RepaymentInput = z.infer<typeof repaymentSchema>;
