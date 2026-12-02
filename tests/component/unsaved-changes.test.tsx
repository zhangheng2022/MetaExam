import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { createMemoryRouter, RouterProvider, Link } from 'react-router';
import { UnsavedChangesGuard } from '../../apps/web/src/unsaved-changes';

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
