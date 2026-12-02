import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import type { IssuerBridge, IssuerSnapshot } from '../../packages/contracts/src';
import { IssuerApp } from '../../packages/ui/src/issuer';

test('签发器只为可用密钥和有效的客户版本导出正式公钥清单', async () => {
  let unlocked = false;
  const snapshot: IssuerSnapshot = {
    ledgerId: 'fixture',
    reviewRequired: false,
    customers: [],
    instances: [],
    requests: [],
    packages: [],
    licenses: [],
    keys: [
      { kid: 'key-school', environment: 'production', fingerprint: 'a'.repeat(64), enabled: true },
      { kid: 'internal-test', environment: 'test', fingerprint: 'b'.repeat(64), enabled: false },
    ],
  };
  const exportTrust = vi.fn().mockResolvedValue({ ok: true, value: null });
  const actions: Partial<IssuerBridge> = {
    status: async () => ({ ok: true as const, value: { initialized: true, unlocked } }),
    unlock: async () => {
      unlocked = true;
      return { ok: true as const, value: null };
    },
    snapshot: async () => ({ ok: true as const, value: snapshot }),
    exportTrust,
  };
  const screen = await render(<IssuerApp bridge={actions as IssuerBridge} />);
  await screen.getByLabelText('口令', { exact: true }).fill('local fixture password');
  await screen.getByRole('button', { name: /解\s*锁/ }).click();
  await screen.getByRole('tab', { name: '设置', exact: true }).click();
  await screen.getByRole('button', { name: '签名密钥', exact: true }).click();
  const exportButton = screen.getByRole('button', { name: '导出正式公钥清单' });
  await expect.element(exportButton).toBeDisabled();
  const version = screen.getByLabelText('客户包版本');
  await version.fill('0.1');
  await expect.element(exportButton).toBeDisabled();
  await version.fill('0.1.53');
  await exportButton.click();
  expect(exportTrust).toHaveBeenCalledExactlyOnceWith('key-school', '0.1.53');
  await expect
    .element(
      screen
        .getByRole('row')
        .filter({ hasText: 'internal-test' })
        .getByText('已停用', { exact: true }),
    )
    .toBeVisible();
});
