import { expect, test } from 'vitest';
import { createDatabase, loadConfig } from '../../packages/db/dist/index.js';
import { isolatedDatabase } from '../support/database-fixture.mts';
import { withResources as runScope } from '../support/resources.mts';
import { withResources } from '../support/vitest.mts';

test('两个并发数据库及管理令牌互相隔离，正常结束后均被回收', async () => {
  const names: string[] = [];
  const tokens: string[] = [];
  const originalToken = loadConfig().api.managementToken;
  await Promise.all(
    ['left', 'right'].map((value) =>
      withResources(async () => {
        const fixture = await isolatedDatabase();
        names.push(fixture.config.database.database);
        tokens.push(fixture.config.api.managementToken);
        await fixture.db.pool.query('CREATE TABLE isolation_probe (value text NOT NULL)');
        await fixture.db.pool.query('INSERT INTO isolation_probe VALUES ($1)', [value]);
        expect((await fixture.db.pool.query('SELECT value FROM isolation_probe')).rows).toEqual([
          { value },
        ]);
        await Promise.all([fixture.close(), fixture.close()]);
      }),
    ),
  );
  expect(new Set(names).size).toBe(2);
  expect(new Set(tokens).size).toBe(2);
  expect(tokens.every((token) => token !== originalToken && /^[a-f0-9]{64}$/.test(token))).toBe(
    true,
  );
  await expectGone(names);
});

test('初始化部分失败与业务中途失败均回收已创建数据库', async () => {
  const names: string[] = [];
  await expect(
    withResources(async () => {
      await isolatedDatabase(async (db) => {
        names.push(
          (await db.pool.query<{ name: string }>('SELECT current_database() AS name')).rows[0]!
            .name,
        );
        throw new Error('synthetic initialization failure');
      });
    }),
  ).rejects.toThrow('synthetic initialization failure');
  await expect(
    withResources(async () => {
      const fixture = await isolatedDatabase();
      names.push(fixture.config.database.database);
      throw new Error('synthetic mid-test failure');
    }),
  ).rejects.toThrow('synthetic mid-test failure');
  await expectGone(names);
});

test('关闭作用域会等待正在创建的数据库并回收它', async () => {
  const names: string[] = [];
  let closeScope!: () => Promise<void>;
  await runScope(
    async () => {
      const pending = isolatedDatabase();
      const closing = closeScope();
      const fixture = await pending;
      names.push(fixture.config.database.database);
      await closing;
      expect(fixture.db.pool.ended).toBe(true);
    },
    (scope) => {
      closeScope = () => scope.close();
    },
  );
  await expectGone(names);
});

async function expectGone(names: string[]) {
  const config = loadConfig();
  const owner = createDatabase({
    ...config,
    database: { ...config.database, database: 'postgres' },
  });
  try {
    expect(
      (
        await owner.pool.query('SELECT datname FROM pg_database WHERE datname = ANY($1::text[])', [
          names,
        ])
      ).rows,
    ).toEqual([]);
  } finally {
    await owner.pool.end();
  }
}
