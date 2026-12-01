import type { PoolClient } from 'pg';
import { IdentityError } from './identity';
export async function setRecordArchive(
  c: PoolClient,
  kind: 'paper' | 'exam',
  id: string,
  archived: boolean,
  expected: number,
) {
  const current = (
    await c.query('SELECT revision FROM record_archives WHERE kind=$1 AND id=$2 FOR UPDATE', [
      kind,
      id,
    ])
  ).rows[0];
  if ((current?.revision ?? 0) !== expected) throw new IdentityError('EDIT_CONFLICT', 409);
  await c.query(
    "INSERT INTO record_archives(kind,id,archived,revision,paper_id,exam_id) VALUES($1,$2,$3,1,CASE WHEN $1='paper' THEN $2::uuid END,CASE WHEN $1='exam' THEN $2::uuid END) ON CONFLICT(kind,id) DO UPDATE SET archived=excluded.archived,revision=record_archives.revision+1",
    [kind, id, archived],
  );
}
