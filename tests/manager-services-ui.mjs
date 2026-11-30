import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const home = await mkdtemp(path.join(tmpdir(), 'MetaExam-services-ui-'));
let desktop;
try {
  await writeFile(path.join(home, 'config.json'), JSON.stringify({ api: { port: 1 } }));
  desktop = await electron.launch({
    executablePath: path.resolve('apps/desktop/node_modules/electron/dist/electron.exe'),
    args: [
      'tests/fixtures/manager-services-entry.mjs',
      '--user-data-dir=' + path.join(home, 'profile'),
    ],
    env: {
      ...process.env,
      METAEXAM_CONFIG: path.join(home, 'config.json'),
      METAEXAM_DESKTOP_SMOKE: '',
    },
  });
  const page = await desktop.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.getByText('服务控制与连接信息', { exact: true }).click();
  await page.getByText('连接详情', { exact: true }).click();
  await page.getByText('http://192.0.2.20:3000/login', { exact: true }).waitFor();
  const password = page.getByTestId('database-password');
  assert.equal(await password.textContent(), '••••••••');
  await page.getByRole('button', { name: '显示密码', exact: true }).click();
  await page
    .getByText('请从系统托盘退出管理器，再右键选择“以管理员身份运行”。', { exact: true })
    .waitFor();
  assert.equal(await password.textContent(), '••••••••');
  await desktop.evaluate(() => {
    globalThis.serviceFixture.elevated = true;
  });
  await page.getByRole('button', { name: '显示密码', exact: true }).click();
  await page.getByText('temporary-ui-password', { exact: true }).waitFor();
  await page.getByText('连接详情', { exact: true }).click();
  await page.getByText('连接详情', { exact: true }).click();
  assert.equal(await password.textContent(), '••••••••');
  await page.clock.install();
  await page.getByRole('button', { name: '显示密码', exact: true }).click();
  await page.getByText('temporary-ui-password', { exact: true }).waitFor();
  await page.clock.fastForward(61000);
  assert.equal(await password.textContent(), '••••••••');
  await page.getByRole('button', { name: '复制密码', exact: true }).click();
  await page.getByText('密码已复制，60 秒后尝试清空剪贴板', { exact: true }).waitFor();
  assert.equal(
    await desktop.evaluate(() => globalThis.serviceFixture.clipboard),
    'temporary-ui-password',
  );
  await desktop.evaluate(() => {
    globalThis.serviceFixture.holdPassword = true;
  });
  await page.getByRole('button', { name: '显示密码', exact: true }).click();
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  await desktop.evaluate(() => globalThis.serviceFixture.releasePassword());
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
  await page.getByRole('button', { name: '显示密码', exact: true }).waitFor();
  assert.equal(await password.textContent(), '••••••••');
  await page.getByRole('button', { name: '停止服务', exact: true }).click();
  await page.getByText('已取消操作', { exact: true }).waitFor();
  assert.ok(!(await desktop.evaluate(() => globalThis.serviceFixture.calls.includes('stop'))));
  await desktop.evaluate(() => {
    globalThis.serviceFixture.confirmed = true;
  });
  await page.getByRole('button', { name: '启动服务', exact: true }).click();
  await page.getByText('服务操作已完成', { exact: true }).waitFor();
  assert.equal(await page.getByText('运行中', { exact: true }).count(), 3);
  await page.getByRole('button', { name: '重启服务', exact: true }).click();
  await page.getByText('服务操作已完成', { exact: true }).waitFor();
  assert.ok(await desktop.evaluate(() => globalThis.serviceFixture.calls.includes('restart')));
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(380, 600));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mkdir('artifacts/local-manager', { recursive: true });
  await page.screenshot({ path: 'artifacts/local-manager/services-024.png', fullPage: true });
  assert.deepEqual(errors, []);
  console.log(
    'Manager services UI: permissions, passwords, timeout, hidden response, cancellation, service recovery and narrow layout passed',
  );
} finally {
  await desktop?.close();
  if (
    path.dirname(home) === path.resolve(tmpdir()) &&
    path.basename(home).startsWith('MetaExam-services-ui-')
  )
    await rm(home, { recursive: true, force: true });
}
