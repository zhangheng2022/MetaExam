import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { IdentityForm } from '../../packages/ui/src/identity';

test('登录必填校验阻止空请求，成功请求只提交规范字段', async () => {
  const submit = vi.fn().mockResolvedValue(undefined);
  const screen = await render(<IdentityForm mode="login" onSubmit={submit} />);
  await screen.getByRole('button', { name: /登\s*录/ }).click();
  await expect.element(screen.getByText('请输入用户名', { exact: true })).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
  await screen.getByLabelText('用户名', { exact: true }).fill('teacher');
  await screen.getByLabelText('密码', { exact: true }).fill('123456');
  await screen.getByRole('button', { name: /登\s*录/ }).click();
  await expect
    .poll(() => submit.mock.calls)
    .toEqual([[{ username: 'teacher', password: '123456' }]]);
  await expect.element(screen.getByLabelText('密码', { exact: true })).toHaveValue('');
});

test('强制改密校验确认值，失败后可重试且清空密码', async () => {
  const submit = vi.fn().mockRejectedValue(new Error('密码更新失败'));
  const screen = await render(<IdentityForm mode="password" onSubmit={submit} />);
  await screen.getByLabelText('原密码', { exact: true }).fill('123456');
  await screen.getByLabelText('新密码', { exact: true }).fill('654321');
  await screen.getByLabelText('确认密码', { exact: true }).fill('654322');
  await screen.getByRole('button', { name: '保存新密码', exact: true }).click();
  await expect.element(screen.getByText('两次密码不一致')).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
  await screen.getByLabelText('确认密码', { exact: true }).fill('654321');
  await screen.getByRole('button', { name: '保存新密码', exact: true }).click();
  await expect.element(screen.getByText('密码更新失败')).toBeVisible();
  expect(submit).toHaveBeenCalledExactlyOnceWith({ oldPassword: '123456', newPassword: '654321' });
  await expect.element(screen.getByLabelText('原密码', { exact: true })).toHaveValue('');
});

test('登录请求处理中阻止重复提交', async () => {
  let finish!: () => void;
  const submit = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const screen = await render(<IdentityForm mode="login" onSubmit={submit} />);
  await screen.getByLabelText('用户名', { exact: true }).fill('teacher');
  await screen.getByLabelText('密码', { exact: true }).fill('123456');
  await screen.getByRole('button', { name: /登\s*录/ }).click();
  await expect.element(screen.getByLabelText('用户名', { exact: true })).toBeDisabled();
  expect(submit).toHaveBeenCalledTimes(1);
  finish();
  await expect.element(screen.getByLabelText('用户名', { exact: true })).toBeEnabled();
});
