import { expect, test } from 'vitest';
import {
  questionContentSchema,
  questionInputSchema,
  questionDifficultyName,
} from '../../packages/contracts/src/questions';
import {
  answerSchema,
  saveAnswerSchema,
  saveReviewMarkSchema,
} from '../../packages/contracts/src/attempts';
import { paperSaveSchema, scoreSchema } from '../../packages/contracts/src/papers';
import { examInputSchema } from '../../packages/contracts/src/exams';
import {
  auditQuerySchema,
  listSchema,
  userCreateSchema,
} from '../../packages/contracts/src/management';
import { questionBatchSchema } from '../../packages/contracts/src/lifecycle';
import { gradeSchema } from '../../packages/contracts/src/grading';

const a = '00000000-0000-4000-8000-000000000001',
  b = '00000000-0000-4000-8000-000000000002';
const options = [
  { id: a, text: 'A' },
  { id: b, text: 'B' },
];
test('选项与答案必须唯一对应，单选和多选数量遵循题型约束', () => {
  expect(questionContentSchema.safeParse({ type: 'single', options, answer: [a] }).success).toBe(
    true,
  );
  expect(
    questionContentSchema.safeParse({ type: 'multiple', options, answer: [a, b] }).success,
  ).toBe(true);
  for (const content of [
    { type: 'single', options: [options[0], options[0]], answer: [a] },
    { type: 'single', options, answer: [a, a] },
    { type: 'single', options, answer: ['00000000-0000-4000-8000-000000000003'] },
    { type: 'single', options: [options[0], { id: b, text: 'A' }], answer: [a] },
    { type: 'single', options, answer: [a, b] },
    { type: 'multiple', options, answer: [a] },
    {
      type: 'blank',
      blanks: [
        { id: a, answers: ['x'] },
        { id: a, answers: ['y'] },
      ],
      caseSensitive: false,
      trimWhitespace: true,
    },
    {
      type: 'blank',
      blanks: [{ id: a, answers: [' '] }],
      caseSensitive: false,
      trimWhitespace: true,
    },
  ])
    expect(questionContentSchema.safeParse(content).success).toBe(false);
});

test('题目完整输入保护标签、知识点、图片、空位及总字节边界', () => {
  const base = {
    stem: '[[blank]]',
    content: {
      type: 'blank',
      blanks: [{ id: a, answers: ['ok'] }],
      caseSensitive: false,
      trimWhitespace: true,
    },
    explanation: '说明',
    difficulty: 3,
    tags: ['t'],
    knowledgePoints: ['k'],
    images: [{ id: a, alt: '图' }],
  };
  expect(questionInputSchema.safeParse(base).success).toBe(true);
  for (const patch of [
    { tags: ['t', 't'] },
    { knowledgePoints: ['k', 'k'] },
    {
      images: [
        { id: a, alt: '图' },
        { id: a, alt: '图' },
      ],
    },
    { stem: '没有空位' },
    {
      stem: '字'.repeat(8000),
      explanation: '字'.repeat(8000),
      content: { type: 'essay', referenceAnswer: '字'.repeat(8000) },
    },
  ])
    expect(questionInputSchema.safeParse({ ...base, ...patch }).success).toBe(false);
  expect(questionDifficultyName(3)).toBe('中等');
  expect(questionDifficultyName(99)).toBe('未知难度');
});

test('保存答卷拒绝重复项、负版本、伪造字段并保留半分精度', () => {
  for (const type of ['multiple', 'blank']) {
    const value =
      type === 'multiple'
        ? { type, optionIds: [a, b] }
        : {
            type,
            values: [
              { id: a, value: 'x' },
              { id: b, value: 'y' },
            ],
          };
    expect(answerSchema.safeParse(value).success).toBe(true);
    expect(
      answerSchema.safeParse(
        type === 'multiple'
          ? { type, optionIds: [a, a] }
          : {
              type,
              values: [
                { id: a, value: 'x' },
                { id: a, value: 'y' },
              ],
            },
      ).success,
    ).toBe(false);
  }
  expect(saveAnswerSchema.safeParse({ revision: 0, mutationId: a, answer: null }).success).toBe(
    true,
  );
  expect(saveAnswerSchema.safeParse({ revision: -1, mutationId: a, answer: null }).success).toBe(
    false,
  );
  expect(
    saveAnswerSchema.safeParse({ revision: 0, mutationId: a, answer: null, userId: b }).success,
  ).toBe(false);
  expect(saveReviewMarkSchema.safeParse({ revision: 0, mutationId: a, marked: true }).success).toBe(
    true,
  );
  expect(gradeSchema.safeParse({ revision: 1, score: 0.5, comment: '' }).success).toBe(true);
  expect(gradeSchema.safeParse({ revision: 1, score: 0.1, comment: '' }).success).toBe(false);
  expect(scoreSchema.safeParse(0).success).toBe(false);
});

test('组卷、名单、角色与批量操作拒绝重复项，查询默认值与时间范围明确', () => {
  const paper = {
    revision: 1,
    name: '试卷',
    instructions: '',
    items: [{ versionId: a, score: 1 }],
  };
  expect(paperSaveSchema.safeParse(paper).success).toBe(true);
  expect(
    paperSaveSchema.safeParse({ ...paper, items: [...paper.items, ...paper.items] }).success,
  ).toBe(false);
  const exam = {
    name: '考试',
    paperVersionId: a,
    startsAt: '2026-12-02T00:00:00Z',
    endsAt: '2026-12-02T01:00:00Z',
    durationMinutes: 60,
    classIds: [a],
  };
  expect(examInputSchema.safeParse(exam).success).toBe(true);
  expect(examInputSchema.safeParse({ ...exam, classIds: [a, a] }).success).toBe(false);
  const user = {
    username: ' Teacher ',
    displayName: '教师',
    password: '123456',
    roles: ['teacher'],
  };
  expect(userCreateSchema.parse(user).username).toBe('teacher');
  expect(userCreateSchema.safeParse({ ...user, roles: ['teacher', 'teacher'] }).success).toBe(
    false,
  );
  expect(listSchema.parse({})).toEqual({ page: 1, pageSize: 20, q: '' });
  expect(
    auditQuerySchema.safeParse({ from: '2026-12-02T00:00:00Z', to: '2026-12-01T00:00:00Z' })
      .success,
  ).toBe(false);
  expect(auditQuerySchema.safeParse({}).success).toBe(true);
  const batch = { action: 'delete', items: [{ id: a, revision: 1 }] };
  expect(questionBatchSchema.safeParse(batch).success).toBe(true);
  expect(
    questionBatchSchema.safeParse({ ...batch, items: [...batch.items, ...batch.items] }).success,
  ).toBe(false);
});
