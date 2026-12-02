import type { QuestionInput } from '@metaexam/contracts';

export function syntheticEssay(): QuestionInput {
  return {
    stem: '合成题干',
    content: { type: 'essay', referenceAnswer: '合成参考答案' },
    images: [],
    explanation: '',
    difficulty: 3,
    tags: [],
    knowledgePoints: [],
  };
}
