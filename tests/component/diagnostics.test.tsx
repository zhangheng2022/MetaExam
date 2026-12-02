import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { DiagnosticActions } from '../../packages/ui/src/diagnostic-actions';
import type { DiagnosticBridge } from '../../packages/contracts/src';

test('诊断执行期间禁用其他操作，失败可恢复且不泄露底层异常', async () => {
  let reject!: (reason: Error) => void;
  const check = vi.fn(
    () =>
      new Promise<Awaited<ReturnType<DiagnosticBridge['checkDiagnostics']>>>((_resolve, fail) => {
        reject = fail;
      }),
  );
  const exported = vi
    .fn<DiagnosticBridge['exportDiagnostics']>()
    .mockResolvedValue({ status: 'cancelled' });
  const checked = vi.fn().mockResolvedValue(undefined);
  const screen = await render(
    <DiagnosticActions
      bridge={{ checkDiagnostics: check, exportDiagnostics: exported }}
      onChecked={checked}
    />,
  );
  await screen.getByRole('button', { name: '检查诊断' }).click();
  await expect.element(screen.getByRole('button', { name: '导出诊断报告' })).toBeDisabled();
  reject(new Error('OPERATION_BUSY password=NEVER_DISPLAY_SECRET'));
  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('已有维护操作正在执行，请等待完成。');
  await expect.element(screen.getByRole('alert')).not.toHaveTextContent('NEVER_DISPLAY_SECRET');
  await expect.element(screen.getByRole('button', { name: '导出诊断报告' })).toBeEnabled();
  expect(check).toHaveBeenCalledTimes(1);
  expect(checked).not.toHaveBeenCalled();
  await screen.getByRole('button', { name: '导出诊断报告' }).click();
  expect(exported).toHaveBeenCalledTimes(1);
  expect(checked).not.toHaveBeenCalled();
});
