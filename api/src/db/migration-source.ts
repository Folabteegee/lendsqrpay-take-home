import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { Knex } from 'knex';

const MIGRATION_FILE = /^\d{14}_[\w-]+\.(ts|js)$/;

export function createMigrationSource(
  directory: string,
  load: (file: string) => Promise<Knex.Migration> = async (file) => require(file) as Knex.Migration,
  include: (file: string) => boolean = () => true,
): Knex.MigrationSource<string> {
  const files = () =>
    readdirSync(directory)
      .filter((file) => MIGRATION_FILE.test(file) && !file.endsWith('.d.ts') && include(file))
      .sort();

  return {
    getMigrations: async () => files(),
    getMigrationName: (file) => path.basename(file, path.extname(file)),
    getMigration: (file) => load(path.join(directory, file)),
  };
}
