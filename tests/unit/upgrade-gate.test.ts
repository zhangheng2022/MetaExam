import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import * as fs from 'node:fs';
import { upgradePending } from '../../packages/db/src/maintenance-gate';

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, statSync: vi.fn(actual.statSync) };
});

test('upgrade gate opens only when its marker is absent, not when access fails', () => {
  const stat = vi
    .spyOn(fs, 'statSync')
    .mockImplementation(() => ({ isFile: () => true }) as fs.Stats);
  try {
    assert.equal(upgradePending('C:/MetaExam-test/runtime'), true);
    for (const code of ['EACCES', 'EPERM', 'EIO', 'ENOTDIR']) {
      stat.mockImplementation(() => {
        throw Object.assign(new Error('filesystem failure'), { code });
      });
      assert.equal(upgradePending('C:/MetaExam-test/runtime'), true, code);
    }
    stat.mockImplementation(() => {
      throw Object.assign(new Error('absent'), { code: 'ENOENT' });
    });
    assert.equal(upgradePending('C:/MetaExam-test/runtime'), false);
  } finally {
    stat.mockRestore();
  }
});
