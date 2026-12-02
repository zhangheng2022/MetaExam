import { beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ImportManager } from '../../apps/web/src/questions/imports';
import { api } from '../../apps/web/src/api';

vi.mock('../../apps/web/src/api', () => ({ api: vi.fn(), apiResponse: vi.fn() }));
const request = vi.mocked(api);
beforeEach(() => {
  request.mockReset();
});

function report(expiresAt: string, errors = 0) {
  const summary = {
    id: 'synthetic-import',
    filename: '合成题库.xlsx',
    status: 'ready',
    total: 2,
    errors,
    duplicates: 1,
    createdAt: new Date().toISOString(),
    expiresAt,
  };
  request.mockImplementation(async (url, method) => {
    if (method === 'POST') return {};
    if (url.includes('/synthetic-import?')) return { summary, rows: { items: [], total: 0 } };
    return { items: [summary], total: 1 };
  });
}

test('预检不会自动入库，显式确认提交默认跳过重复策略', async () => {
  report(new Date(Date.now() + 60_000).toISOString());
  const changed = vi.fn();
  const screen = await render(
    <ImportManager bankId="synthetic-bank" writable close={vi.fn()} changed={changed} />,
  );
  await screen.getByRole('button', { name: '查看报告' }).click();
  await expect.element(screen.getByText('预检完成，请核对题目再确认')).toBeVisible();
  expect(request.mock.calls.some(([, method]) => method === 'POST')).toBe(false);
  await screen.getByRole('button', { name: '确认导入' }).click();
  await expect.poll(() => changed.mock.calls.length).toBe(1);
  expect(request).toHaveBeenCalledWith(
    '/question-banks/synthetic-bank/imports/synthetic-import/confirm',
    'POST',
    { duplicatePolicy: 'skip' },
  );
});

test.each([
  ['过期', new Date(0).toISOString(), 0, true],
  ['错误行', new Date(Date.now() + 60_000).toISOString(), 1, true],
  ['无写权限', new Date(Date.now() + 60_000).toISOString(), 0, false],
] as const)('%s 阻止确认导入', async (_label, expiresAt, errors, writable) => {
  report(expiresAt, errors);
  const screen = await render(
    <ImportManager bankId="synthetic-bank" writable={writable} close={vi.fn()} changed={vi.fn()} />,
  );
  await screen.getByRole('button', { name: '查看报告' }).click();
  await expect.element(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
  expect(request.mock.calls.some(([, method]) => method === 'POST')).toBe(false);
});
