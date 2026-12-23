import knex, { Knex } from 'knex';
import { config } from '../config';

export function createKnexConfig(overrides: Partial<Knex.MySql2ConnectionConfig> = {}): Knex.Config {
  return {
    client: 'mysql2',
    connection: {
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.database,
      ...(config.db.sslCa ? { ssl: { ca: config.db.sslCa } } : {}),
      timezone: 'Z',
      decimalNumbers: true,
      supportBigNumbers: true,
      charset: 'utf8mb4',
      allowPublicKeyRetrieval: config.db.allowPublicKeyRetrieval,
      ...overrides,
    } as Knex.MySql2ConnectionConfig,
    pool: config.db.pool,
    acquireConnectionTimeout: 10000,
  };
}

export const db = knex(createKnexConfig());

export type Executor = Knex | Knex.Transaction;
