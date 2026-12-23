'use client';

import { PageHeader } from '@/components/molecules/page-header';
import { NotificationsList } from '@/components/organisms/notifications-list';
import { TransactionsList } from '@/components/organisms/transactions-list';
import { WalletSummary } from '@/components/organisms/wallet-summary';
import { useSession } from '@/hooks/use-session';

export default function HomePage() {
  const { data: user } = useSession();

  return (
    <div className="grid gap-8">
      <PageHeader title={user ? `Hello, ${user.firstName}` : 'Hello'} description="Here is where your money stands today." />
      <WalletSummary />
      <NotificationsList />
      <TransactionsList />
    </div>
  );
}
