import type { WorkspaceGroup, WorkspaceSummary, WorkspaceTask } from '@metaexam/contracts';
import { transaction, type Database } from './index';
import { IdentityError } from './identity';
import { examAccessScope } from './exams';
import { paperAccessScope } from './papers';

export async function workspaceSummary(db: Database, actor: string): Promise<WorkspaceSummary> {
  return transaction(db, async (c) => {
    const user = (
      await c.query<{ roles: string[]; permissions: string[] }>(
        `SELECT ARRAY(SELECT role_code FROM user_roles WHERE user_id=u.id) AS roles,
      ARRAY(SELECT DISTINCT permission_code FROM user_roles r JOIN role_permissions p USING(role_code) WHERE r.user_id=u.id) AS permissions
      FROM users u JOIN user_credentials cr ON cr.user_id=u.id WHERE u.id=$1 AND u.enabled AND NOT cr.must_change_password`,
        [actor],
      )
    ).rows[0];
    if (!user?.permissions.includes('teaching.self')) throw new IdentityError('FORBIDDEN', 403);
    const admin = user.roles.includes('admin');
    const groups: WorkspaceGroup[] = [];
    const group = async (
      key: WorkspaceGroup['key'],
      audience: WorkspaceGroup['audience'],
      sql: string,
      values: unknown[],
    ) => {
      const rows = (await c.query<WorkspaceTask & { total: number }>(sql, values)).rows;
      groups.push({
        key,
        audience,
        total: rows[0]?.total ?? 0,
        items: rows.map(({ id, name, kind, state }) => ({ id, name, kind, state })),
      });
    };
    if (user.roles.includes('student') && user.permissions.includes('exams.self'))
      await group(
        'student-exams',
        'student',
        `SELECT e.id,e.name,'exam' AS kind,CASE WHEN e.starts_at<=now() THEN 'in_progress' ELSE 'scheduled' END AS state,count(*) OVER()::int AS total
        FROM exams e WHERE e.status='published' AND e.ends_at>now() AND EXISTS(SELECT 1 FROM exam_roster r WHERE r.exam_id=e.id AND r.user_id=$1)
        AND NOT EXISTS(SELECT 1 FROM exam_attempts a WHERE a.exam_id=e.id AND a.user_id=$1 AND a.status='submitted')
        ORDER BY (e.starts_at>now()),e.starts_at,e.id LIMIT 5`,
        [actor],
      );
    const audience = admin ? 'admin' : 'teacher';
    if ((admin || user.roles.includes('teacher')) && user.permissions.includes('exams.manage')) {
      const visible = `${examAccessScope} AND NOT EXISTS(SELECT 1 FROM record_archives ar WHERE ar.kind='exam' AND ar.id=e.id AND ar.archived)`;
      await group(
        'grading',
        audience,
        `SELECT e.id,e.name,'exam' AS kind,'pending' AS state,count(*) OVER()::int AS total
        FROM exams e JOIN courses co ON co.id=e.course_id WHERE ${visible} AND e.status='published'
        AND NOT EXISTS(SELECT 1 FROM exam_grading g WHERE g.exam_id=e.id AND g.published_at IS NOT NULL)
        AND EXISTS(SELECT 1 FROM exam_attempts a WHERE a.exam_id=e.id AND a.status='submitted' AND
          (NOT EXISTS(SELECT 1 FROM attempt_scores s WHERE s.attempt_id=a.id) OR EXISTS(SELECT 1 FROM attempt_scores s WHERE s.attempt_id=a.id AND s.score_units IS NULL)))
        AND NOT(e.id=ANY($3::uuid[])) ORDER BY e.ends_at,e.id LIMIT 5`,
        [actor, admin, groups.flatMap((g) => g.items.map((i) => i.id))],
      );
      await group(
        'exam-drafts',
        audience,
        `SELECT e.id,e.name,'exam' AS kind,'draft' AS state,count(*) OVER()::int AS total
        FROM exams e JOIN courses co ON co.id=e.course_id WHERE ${visible} AND e.status='draft' ORDER BY e.updated_at DESC,e.id LIMIT 5`,
        [actor, admin],
      );
    }
    if ((admin || user.roles.includes('teacher')) && user.permissions.includes('papers.use'))
      await group(
        'paper-drafts',
        audience,
        `SELECT p.id,p.name,'paper' AS kind,'draft' AS state,count(*) OVER()::int AS total
        FROM papers p JOIN courses c ON c.id=p.course_id WHERE ${paperAccessScope} AND p.status='draft'
        AND NOT EXISTS(SELECT 1 FROM record_archives ar WHERE ar.kind='paper' AND ar.id=p.id AND ar.archived)
        ORDER BY p.updated_at DESC,p.id LIMIT 5`,
        [actor, admin],
      );
    return { groups };
  });
}
