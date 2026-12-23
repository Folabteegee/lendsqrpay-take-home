'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/atoms/button';
import { Input } from '@/components/atoms/input';
import { Money } from '@/components/atoms/money';
import { Spinner } from '@/components/atoms/spinner';
import { FormField } from '@/components/molecules/form-field';
import { useTransfer } from '@/hooks/use-transfer';
import { useWallet } from '@/hooks/use-wallet';
import { formatNaira } from '@/lib/format';

const schema = z.object({
  accountNumber: z.string().regex(/^\d{10}$/, 'Account number must be 10 digits'),
  amount: z.coerce.number<string>().min(100, 'Minimum transfer is ₦100.00'),
  narration: z.string().max(200, 'Keep the note under 200 characters').optional(),
});

type FormInput = z.input<typeof schema>;
type FormOutput = z.output<typeof schema>;

function estimateFee(amount: number) {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 0;
  }
  return Math.min(Math.max(amount * 0.005, 10), 100);
}

export function TransferForm() {
  const transfer = useTransfer();
  const { data: wallet } = useWallet();
  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(schema),
    defaultValues: { accountNumber: '', amount: '', narration: '' },
  });
  const { errors } = form.formState;
  const amount = Number(form.watch('amount'));
  const fee = estimateFee(amount);

  const onSubmit = form.handleSubmit((values) => {
    transfer.mutate(
      { accountNumber: values.accountNumber, amount: values.amount, narration: values.narration || undefined },
      {
        onSuccess: (receipt) => {
          toast.success(`Sent ${formatNaira(receipt.amount)} to ${receipt.recipient.accountNumber}`);
          form.reset();
        },
        onError: (error) => toast.error(error.message),
      },
    );
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6 rounded-2xl border p-6 sm:p-8">
      <FormField id="accountNumber" label="Recipient account number" error={errors.accountNumber?.message}>
        <Input inputMode="numeric" maxLength={10} placeholder="10-digit LendsqrPay account" {...form.register('accountNumber')} />
      </FormField>
      <FormField
        id="amount"
        label="Amount"
        error={errors.amount?.message}
        hint={wallet ? `Available: ${formatNaira(wallet.balance)}` : undefined}
      >
        <Input inputMode="decimal" placeholder="0.00" {...form.register('amount')} />
      </FormField>
      <FormField id="narration" label="Note (optional)" error={errors.narration?.message}>
        <Input placeholder="What is this for?" {...form.register('narration')} />
      </FormField>

      <dl className="grid gap-2 rounded-xl bg-muted px-4 py-3 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Fee</dt>
          <dd>
            <Money amount={fee} />
          </dd>
        </div>
        <div className="flex justify-between font-medium">
          <dt>Total</dt>
          <dd>
            <Money amount={(Number.isFinite(amount) ? amount : 0) + fee} />
          </dd>
        </div>
      </dl>

      <Button type="submit" size="lg" variant="brand" disabled={transfer.isPending}>
        {transfer.isPending ? <Spinner /> : null}
        Send money
      </Button>

      {transfer.data ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <CheckCircle2 className="size-4 text-success" />
          Last transfer {transfer.data.reference} · balance now <Money amount={transfer.data.balanceAfter} />
        </p>
      ) : null}
    </form>
  );
}
