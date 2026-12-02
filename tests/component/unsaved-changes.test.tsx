import { createRef, useState } from 'react';
import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { createMemoryRouter, RouterProvider, Link } from 'react-router';
import { LogoutGuardContext, UnsavedChangesGuard } from '../../apps/web/src/unsaved-changes';

test.each([false, true])('离开编辑页时保留未保存修改，busy=%s', async (busy) => {
  const router = createMemoryRouter([
    {
      path: '/',
      element: (
        <>
          <UnsavedChangesGuard dirty busy={busy} />
          <Link to="/next">下一页</Link>
        </>
      ),
    },
    { path: '/next', element: <h1>已离开</h1> },
  ]);
  await render(<RouterProvider router={router} />);
  await page.getByRole('link', { name: '下一页' }).click();
  await expect.element(page.getByRole('dialog')).toBeVisible();
  if (busy) await expect.element(page.getByRole('button', { name: '放弃修改' })).toBeDisabled();
  await page.getByRole('button', { name: '继续编辑' }).click();
  expect(router.state.location.pathname).toBe('/');
  if (!busy) {
    await page.getByRole('link', { name: '下一页' }).click();
    await page.getByRole('button', { name: '放弃修改' }).click();
    await expect.element(page.getByRole('heading', { name: '已离开' })).toBeVisible();
  }
  router.dispose();
});

test('退出时保护草稿，保存中禁止放弃，保存完成后才执行确认的退出', async () => {
  const guardRef = createRef<((logout: () => void) => void) | null>();
  const logout = vi.fn();
  let finishSave!: () => void;
  const saved = new Promise<void>((resolve) => {
    finishSave = resolve;
  });

  function Editor() {
    const [draft, setDraft] = useState('');
    const [committed, setCommitted] = useState('');
    const [busy, setBusy] = useState(false);
    return (
      <LogoutGuardContext.Provider value={guardRef}>
        <UnsavedChangesGuard dirty={draft !== committed} busy={busy} />
        <input aria-label="草稿" value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button
          onClick={async () => {
            setBusy(true);
            await saved;
            setCommitted(draft);
            setBusy(false);
          }}
        >
          保存
        </button>
        <button onClick={() => (guardRef.current ? guardRef.current(logout) : logout())}>
          退出账号
        </button>
      </LogoutGuardContext.Provider>
    );
  }
  const router = createMemoryRouter([{ path: '/', element: <Editor /> }]);
  try {
    await render(<RouterProvider router={router} />);
    const draft = page.getByRole('textbox', { name: '草稿' });
    const leave = page.getByRole('button', { name: '退出账号' });
    await draft.fill('未保存的答卷');
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await leave.click();
    await page.getByRole('button', { name: '继续编辑' }).click();
    expect(logout).not.toHaveBeenCalled();
    await expect.element(draft).toHaveValue('未保存的答卷');
    await leave.click();
    await page.getByRole('button', { name: '放弃修改' }).click();
    expect(logout).toHaveBeenCalledTimes(1);

    await page.getByRole('button', { name: '保存', exact: true }).click();
    await leave.click();
    await expect.element(page.getByRole('button', { name: '放弃修改' })).toBeDisabled();
    expect(logout).toHaveBeenCalledTimes(1);
    finishSave();
    await page.getByRole('button', { name: '退出登录', exact: true }).click();
    expect(logout).toHaveBeenCalledTimes(2);
    expect(guardRef.current).toBeNull();
  } finally {
    router.dispose();
  }
});
