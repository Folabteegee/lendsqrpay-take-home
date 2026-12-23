import path from 'node:path';
import type { Knex } from 'knex';
import { db } from './knex';
import { createMigrationSource } from './migration-source';
import { logger } from '../lib/logger';

const MIGRATIONS = path.join(__dirname, 'migrations');

const migrationConfig = {
  migrationSource: createMigrationSource(MIGRATIONS),
  tableName: 'knex_migrations',
};

/**
 * A contract migration may only run once the previous version is drained, so `latest` leaves it for `contract`. Ones that
 * have been applied stay in the list, because knex refuses to run when a completed migration is missing from it.
 */
async function withoutPendingContracts(): Promise<Knex.MigratorConfig> {
  const [completed] = (await db.migrate.list(migrationConfig)) as [{ name: string }[], unknown];
  const applied = new Set(completed.map(({ name }) => name));
  const source = createMigrationSource(MIGRATIONS, undefined, (file) => !file.includes('_contract_') || applied.has(path.parse(file).name));
  return { ...migrationConfig, migrationSource: source };
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'latest';

  if (command === 'latest') {
    const [batch, applied] = await db.migrate.latest(await withoutPendingContracts());
    logger.info({ batch, applied }, 'migrations applied');
  } else if (command === 'contract') {
    const [batch, applied] = await db.migrate.latest(migrationConfig);
    logger.info({ batch, applied }, 'contract migrations applied');
  } else if (command === 'rollback') {
    const [batch, rolledBack] = await db.migrate.rollback(migrationConfig);
    logger.info({ batch, rolledBack }, 'migrations rolled back');
  } else if (command === 'status') {
    const [completed, pending] = await db.migrate.list(migrationConfig);
    logger.info({ completed: completed.length, pending: pending.length }, 'migration status');
  } else {
    throw new Error(`Unknown migrate command: ${command}`);
  }
}

if (require.main === module) {
  main()
    .catch((error) => {
      logger.error({ err: error }, 'migration failed');
      process.exitCode = 1;
    })
    .finally(() => db.destroy());
}

export { migrationConfig };
