import { test, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

test('旧用例迁移清单无遗漏或重复入口，原断言数量没有减少', () => {
  const inventory: { files: { old: string; current: string; assertions: number }[] } = JSON.parse(
    readFileSync('tests/migration-map.json', 'utf8'),
  );
  expect(inventory.files).toHaveLength(103);
  expect(new Set(inventory.files.map((file) => file.old)).size).toBe(inventory.files.length);
  expect(new Set(inventory.files.map((file) => file.current)).size).toBe(inventory.files.length);
  for (const file of inventory.files) {
    expect(existsSync(file.current), file.current).toBe(true);
    expect(existsSync(file.old), `旧入口不应残留：${file.old}`).toBe(false);
    expect(
      (readFileSync(file.current, 'utf8').match(/assert\./g) ?? []).length,
      file.current,
    ).toBeGreaterThanOrEqual(file.assertions);
  }
});
