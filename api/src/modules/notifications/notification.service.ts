import type { Knex } from 'knex';
import { db } from '../../db/knex';
import { logger } from '../../lib/logger';

export interface Notification {
  userId: number;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  createdAt: Date;
}

/** Email, SMS or push. In-app notifications do not go through here: they are stored with the event they report. */
export interface NotificationChannel {
  readonly name: string;
  send(notification: Notification): Promise<void>;
}

const logChannel: NotificationChannel = {
  name: 'log',
  send: async ({ userId, type }) => logger.info({ userId, type }, 'notification sent (stub)'),
};

const channels: NotificationChannel[] = [logChannel];

export async function storeNotification(trx: Knex.Transaction, notification: Notification): Promise<Notification> {
  const { userId, createdAt, data, ...rest } = notification;
  await trx('notifications').insert({ ...rest, user_id: userId, data: JSON.stringify(data), created_at: createdAt });
  return notification;
}

/** Called after commit, never inside the transaction: a slow or broken provider must not hold locks or undo a payment. */
export function deliver(notification: Notification): void {
  for (const channel of channels) {
    channel.send(notification).catch((error) => logger.warn({ err: error, channel: channel.name }, 'notification not delivered'));
  }
}

export async function listNotifications(userId: number, limit: number) {
  const rows = await db('notifications').where({ user_id: userId }).orderBy('id', 'desc').limit(limit);
  return rows.map((row) => ({ id: row.id, type: row.type, title: row.title, body: row.body, data: row.data, createdAt: row.created_at }));
}
