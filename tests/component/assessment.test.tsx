import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { AttemptPage } from '../../apps/web/src/attempts/page';
import { GradingPage } from '../../apps/web/src/grading/pages';
import { api, RequestError } from '../../apps/web/src/api';
import { syntheticEssay } from '../support/factories';

vi.mock('../../apps/web/src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../apps/web/src/api')>()),
  api: vi.fn(),
}));
const request = vi.mocked(api);
let router: ReturnType<typeof createMemoryRouter> | undefined;
beforeEach(() => {
  request.mockReset();
});
afterEach(() => {
  router?.dispose();
});

test('倒计时持续更新，答案保存冲突保留输入并锁定编辑，重新读取必须明确确认', async () => {
  const question = {
    stem: '合成简答题',
    score: 5,
    content: { type: 'essay' },
    images: [],
    answer: null,
    revision: 0,
    savedAt: null,
  };
  request.mockImplementation(async (url, method) => {
    if (method === 'PUT') throw new RequestError(409, 'ANSWER_CONFLICT', '答案已在另一窗口更新');
    if (url.includes('/questions/')) return question;
    return {
      id: 'attempt',
      name: '合成考试',
      status: 'active',
      serverTime: new Date().toISOString(),
      deadlineAt: new Date(Date.now() + 600_000).toISOString(),
      answeredCount: 0,
      items: [{ position: 1, answered: false, reviewMarked: false, reviewRevision: 0 }],
    };
  });
  router = createMemoryRouter([{ path: '/attempts/:attemptId', element: <AttemptPage /> }], {
    initialEntries: ['/attempts/attempt'],
  });
  await render(<RouterProvider router={router} />);
  await expect.element(page.getByText(/剩余 9 分 \d+ 秒/)).toBeVisible();
  const answer = page.getByRole('textbox', { name: '简答题答案' });
  await answer.fill('保留我的本地答案');
  await page.getByRole('button', { name: '保存答案', exact: true }).click();
  await expect.element(page.getByText('答案已在另一窗口更新')).toBeVisible();
  await expect.element(answer).toHaveValue('保留我的本地答案');
  await expect.element(answer).toBeDisabled();
  await expect.element(page.getByRole('button', { name: '保存答案', exact: true })).toBeDisabled();
  expect(request.mock.calls.filter(([, method]) => method === 'PUT')).toHaveLength(1);
  await page.getByRole('button', { name: '重新读取', exact: true }).click();
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: '保留输入' }).click();
  await expect.element(answer).toHaveValue('保留我的本地答案');
});

test('阅卷必填校验阻止空评分，服务失败保留分数与评语供重试', async () => {
  request.mockImplementation(async (url, method) => {
    if (method === 'PUT') throw new Error('评分保存失败，请重试');
    if (url.includes('/questions/'))
      return {
        displayName: '合成考生',
        username: 'student',
        itemCount: 1,
        publishedAt: null,
        pendingPositions: [1],
        items: [
          {
            position: 1,
            mode: 'manual',
            maxScore: 5,
            score: null,
            comment: '',
            revision: 3,
            answer: { type: 'essay', text: '合成答案' },
            question: syntheticEssay(),
          },
        ],
      };
    if (url.includes('/candidates'))
      return {
        items: [
          {
            id: 'student',
            attemptId: 'attempt',
            username: 'student',
            displayName: '合成考生',
            state: 'pending',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 20,
      };
    return {
      name: '合成考试',
      totalScore: 5,
      endsAt: new Date().toISOString(),
      rosterCount: 1,
      submittedCount: 1,
      activeCount: 0,
      pendingCount: 1,
      readyCount: 0,
      absentCount: 0,
      canPublish: false,
      publishedAt: null,
      revision: 1,
    };
  });
  router = createMemoryRouter([{ path: '/grading/:examId', element: <GradingPage /> }], {
    initialEntries: ['/grading/exam'],
  });
  await render(<RouterProvider router={router} />);
  await page.getByRole('button', { name: '查看答卷' }).click();
  await page.getByRole('button', { name: '保存评分', exact: true }).click();
  await expect.element(page.getByText('请填写得分', { exact: true })).toBeVisible();
  expect(request.mock.calls.some(([, method]) => method === 'PUT')).toBe(false);
  await page.getByLabelText('本题得分', { exact: true }).fill('3.5');
  await page.getByLabelText('评语（发布后学生可见）').fill('合成评语');
  await page.getByRole('button', { name: '保存评分', exact: true }).click();
  await expect.element(page.getByText('评分保存失败，请重试')).toBeVisible();
  await expect.element(page.getByLabelText('本题得分', { exact: true })).toHaveValue('3.5');
  expect(request).toHaveBeenCalledWith('/grading/exams/exam/attempts/attempt/questions/1', 'PUT', {
    score: 3.5,
    comment: '合成评语',
    revision: 3,
  });
});
