import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { createDatabase, loadConfig } from '../../packages/db/dist/index.js';
import { acquireResource } from './resources.mts';
export function isolatedDatabase(
  initialize?: (db: ReturnType<typeof createDatabase>) => Promise<void>,
) {
  return acquireResource(
    () => createIsolatedDatabase(initialize),
    (fixture) => fixture.close(),
  );
}

async function createIsolatedDatabase(
  initialize?: (db: ReturnType<typeof createDatabase>) => Promise<void>,
) {
  const original = loadConfig();
  const name = 'metaexam_test_' + randomUUID().replaceAll('-', '');
  const owner = createDatabase({
    ...original,
    database: { ...original.database, database: 'postgres' },
  });
  let created = false;
  let closing: Promise<void> | undefined;
  let home: string | undefined;
  let db: ReturnType<typeof createDatabase> | undefined;
  const dispose = async () => {
    const errors: unknown[] = [];
    try {
      if (db && !db.pool.ended) await db.pool.end();
    } catch (error) {
      errors.push(error);
    }
    try {
      if (created) {
        if (!/^metaexam_test_[a-f0-9]{32}$/.test(name)) throw new Error('Unsafe test database');
        await owner.pool.query('DROP DATABASE IF EXISTS ' + name + ' WITH (FORCE)');
        created = false;
      }
    } catch (error) {
      errors.push(error);
    }
    try {
      if (!owner.pool.ended) await owner.pool.end();
    } catch (error) {
      errors.push(error);
    }
    try {
      if (
        home &&
        path.dirname(home) === path.resolve(tmpdir()) &&
        path.basename(home).startsWith('MetaExam-db-test-')
      )
        rmSync(home, { recursive: true, force: true });
    } catch (error) {
      errors.push(error);
    }
    if (errors.length) throw new AggregateError(errors, 'TEST_DATABASE_CLEANUP_FAILED');
  };
  const close = () => (closing ??= dispose());
  try {
    await owner.pool.query('CREATE DATABASE ' + name);
    created = true;
    home = mkdtempSync(path.join(tmpdir(), 'MetaExam-db-test-'));
    const trustFile = path.join(home, 'public-keys.json');
    writeFileSync(trustFile, '{}');
    const config = {
      // The synthetic API identity is independent of the development configuration.
      api: {
        host: '127.0.0.1',
        port: Number(original.api.port),
        webDir: original.api.webDir,
        managementToken: randomBytes(32).toString('hex'),
      },
      production: false,
      leaseSeconds: 5,
      home,
      trustFile,
      database: { ...original.database, database: name },
    };
    db = createDatabase(config);
    await initialize?.(db);
    return {
      db,
      config,
      close,
    };
  } catch (error) {
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'TEST_DATABASE_SETUP_FAILED', {
        cause: cleanupError,
      });
    }
    throw error;
  }
}
