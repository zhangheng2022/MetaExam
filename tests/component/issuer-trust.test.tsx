import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { IssuerApp } from '../../packages/ui/src/issuer';
test('修改机器码立即清除上一次激活码', async () => {
  const sign = vi.fn().mockResolvedValue({ code: 'activation-a' }),
    copy = vi.fn().mockResolvedValue(true);
  const screen = await render(<IssuerApp bridge={{ sign, copy }} />);
  const input = screen.getByLabelText('服务器机器码');
  await input.fill('machine-a');
  await screen.getByRole('button', { name: '生成激活码' }).click();
  await screen.getByRole('button', { name: '复制激活码' }).click();
  expect(copy).toHaveBeenCalledWith('activation-a');
  await input.fill('machine-b');
  await expect.element(screen.getByLabelText('永久激活码')).not.toBeInTheDocument();
});
