import { z } from 'zod';
import { idSchema } from './management';
export const lifecycleActionSchema = z
  .object({
    revision: z.number().int().positive(),
    action: z.enum(['delete', 'restore', 'archive', 'unarchive']),
    stateRevision: z.number().int().nonnegative().default(0),
  })
  .strict();
export type LifecycleAction = z.infer<typeof lifecycleActionSchema>;
export const questionBatchSchema = z
  .object({
    action: z.enum(['delete', 'restore', 'archive', 'unarchive']),
    items: z
      .array(z.object({ id: idSchema, revision: z.number().int().positive() }).strict())
      .min(1)
      .max(100)
      .refine((items) => new Set(items.map((item) => item.id)).size === items.length),
  })
  .strict();
export type QuestionBatch = z.infer<typeof questionBatchSchema>;
