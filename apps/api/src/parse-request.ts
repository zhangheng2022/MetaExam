import { IdentityError } from '@metaexam/db';

export function parseRequest<T>(schema: { parse: (value: unknown) => T }, value: unknown): T {
  try {
    return schema.parse(value);
  } catch {
    throw new IdentityError('INVALID_REQUEST', 400);
  }
}
