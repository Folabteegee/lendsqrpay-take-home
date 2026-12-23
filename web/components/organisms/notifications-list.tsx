'use client';

import { useNotifications } from '@/hooks/use-auto-repay';
import { formatDateTime } from '@/lib/format';

/** Shows nothing until there is something to tell, which also covers the feature being switched off. */
export function NotificationsList() {
  const { data: notifications } = useNotifications();
  if (!notifications?.length) {
    return null;
  }
  return (
    <section className="rounded-2xl border" aria-labelledby="notifications-title">
      <h2 id="notifications-title" className="px-6 pt-5 text-base font-semibold">
        Notifications
      </h2>
      <ul className="divide-y px-6 py-2">
        {notifications.map((notification) => (
          <li key={notification.id} className="space-y-0.5 py-3.5">
            <div className="flex items-baseline justify-between gap-4">
              <p className="text-sm font-medium">{notification.title}</p>
              <time dateTime={notification.createdAt} className="shrink-0 text-[13px] text-muted-foreground">
                {formatDateTime(notification.createdAt)}
              </time>
            </div>
            <p className="text-sm text-muted-foreground">{notification.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
