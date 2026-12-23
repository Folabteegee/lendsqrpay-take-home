import { z } from 'zod';

export const transactionsQuerySchema = z.object({
  walletId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  // Reaches ORDER BY, so only these two words may pass.
  sort: z.string().trim().toLowerCase().pipe(z.enum(['asc', 'desc'])).default('desc'),
});

export type TransactionsQuery = z.infer<typeof transactionsQuerySchema>;
