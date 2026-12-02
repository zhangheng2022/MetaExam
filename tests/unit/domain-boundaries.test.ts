import { expect, test } from 'vitest';
import {
  candidateQuestion,
  validCandidateAnswer,
  isAnswered,
} from '../../packages/domain/src/candidate';
import {
  examPhase,
  validExamWindow,
  publicationLicenseError,
} from '../../packages/domain/src/exam-policy';
import { strictJson } from '../../packages/domain/src/strict-json';
import { snapshotAttemptGrant } from '../../packages/domain/src/attempt-policy';
import type { CandidateAnswer, LicensePayload, QuestionInput } from '../../packages/contracts/src';

const a = '00000000-0000-4000-8000-000000000001';
const b = '00000000-0000-4000-8000-000000000002';
const question = (content: QuestionInput['content']): QuestionInput => ({
  stem: '测试',
  content,
  explanation: '不能向学生泄露',
  difficulty: 3,
  tags: [],
  knowledgePoints: [],
});

test('五种题目只暴露考生字段，答案校验以服务端题目为准', () => {
  const options = [
    { id: a, text: 'A' },
    { id: b, text: 'B' },
  ];
  const inputs: QuestionInput[] = [
    question({ type: 'single', options, answer: [a] }),
    question({ type: 'multiple', options, answer: [a, b] }),
    question({ type: 'boolean', answer: true }),
    question({
      type: 'blank',
      blanks: [{ id: a, answers: ['secret'] }],
      caseSensitive: false,
      trimWhitespace: true,
    }),
    question({ type: 'essay', referenceAnswer: 'secret' }),
  ];
  const answers: CandidateAnswer[] = [
    { type: 'single', optionId: a },
    { type: 'multiple', optionIds: [a, b] },
    { type: 'boolean', value: false },
    { type: 'blank', values: [{ id: a, value: 'answer' }] },
    { type: 'essay', text: 'answer' },
  ];
  inputs.forEach((input, index) => {
    input.images = [{ id: a, alt: '说明' }];
    const visible = candidateQuestion(input);
    expect(visible).toEqual({
      stem: '测试',
      images: [{ id: a, alt: '说明' }],
      content:
        index < 2
          ? { type: input.content.type, options }
          : index === 3
            ? { type: 'blank', blanks: [{ id: a }] }
            : { type: input.content.type },
    });
    expect(validCandidateAnswer(input, answers[index]!)).toBe(true);
    expect(validCandidateAnswer(input, null)).toBe(true);
    expect(validCandidateAnswer(input, answers[(index + 1) % inputs.length]!)).toBe(false);
    expect(isAnswered(answers[index]!)).toBe(true);
  });
  expect(candidateQuestion(question({ type: 'boolean', answer: true })).images).toEqual([]);
  expect(validCandidateAnswer(inputs[0]!, { type: 'single', optionId: null })).toBe(true);
  expect(validCandidateAnswer(inputs[0]!, { type: 'single', optionId: 'unknown' })).toBe(false);
  expect(validCandidateAnswer(inputs[1]!, { type: 'multiple', optionIds: ['unknown'] })).toBe(
    false,
  );
  expect(
    validCandidateAnswer(inputs[3]!, { type: 'blank', values: [{ id: 'unknown', value: 'x' }] }),
  ).toBe(false);
  for (const value of [
    null,
    { type: 'single', optionId: null },
    { type: 'multiple', optionIds: [] },
    { type: 'boolean', value: null },
    { type: 'blank', values: [{ id: a, value: ' ' }] },
    { type: 'essay', text: '\n' },
  ] satisfies CandidateAnswer[])
    expect(isAnswered(value)).toBe(false);
});

test('考试时间包含开始边界、排除结束边界，限制时长及授权窗口', () => {
  const start = '2026-12-02T00:00:00Z',
    end = '2026-12-02T01:00:00Z';
  expect(examPhase('draft', start, end, 0)).toBe('draft');
  expect(examPhase('cancelled', start, end, 0)).toBe('cancelled');
  expect(examPhase('published', start, end, Date.parse(start) - 1)).toBe('scheduled');
  expect(examPhase('published', start, end, Date.parse(start))).toBe('in_progress');
  expect(examPhase('published', start, end, Date.parse(end))).toBe('ended');
  expect(validExamWindow(start, end, 60)).toBe(true);
  for (const duration of [0, 61, 481, 1.5, NaN])
    expect(validExamWindow(start, end, duration)).toBe(false);
  expect(validExamWindow('invalid', end, 1)).toBe(false);
  expect(validExamWindow(start, '2026-12-10T00:00:00Z', 1)).toBe(false);
  const license = {
    licenseId: 'L',
    sequence: 1,
    features: ['exam.core'],
    notBefore: start,
    expiresAt: end,
  } as LicensePayload;
  expect(publicationLicenseError(license, start)).toBeNull();
  expect(publicationLicenseError(license, end)).toBe('EXAM_LICENSE_WINDOW');
  expect(publicationLicenseError({ ...license, features: [] }, start)).toBe('EXAM_FEATURE_MISSING');
  expect(publicationLicenseError({ ...license, expiresAt: null }, end)).toBeNull();
  expect(snapshotAttemptGrant(a, license, new Date(start))).toEqual({
    attemptId: a,
    licenseId: 'L',
    licenseSequence: 1,
    startedAt: start.replace('Z', '.000Z'),
    licenseNotBefore: start,
    licenseExpiresAt: end,
    completedAt: null,
  });
});

test('严格 JSON 拒绝嵌套重复键、截断、非法值和超深输入', () => {
  const valid = [
    '{}',
    '[]',
    JSON.stringify({ a: [true, false, null, -1200, 'quote"'] }),
    JSON.stringify('text'),
  ];
  for (const raw of valid) expect(strictJson(raw)).toEqual(JSON.parse(raw));
  for (const raw of [
    '{"x":1,"x":2}',
    '"unfinished',
    '{1:2}',
    '{"a" 1}',
    '{"a":1 "b":2}',
    '[1 2]',
    '[',
    '{',
    'undefined',
    'true false',
    '['.repeat(34) + '0' + ']'.repeat(34),
  ])
    expect(() => strictJson(raw)).toThrow();
});
