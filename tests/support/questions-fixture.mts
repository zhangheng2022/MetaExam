import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createTestApp as createApp } from './app.mts';
import {
  migrate,
  BootstrapRepository,
  digestToken,
  type Database,
} from '../../packages/db/dist/index.js';
import { isolatedDatabase } from './database-fixture.mts';
export async function seedBooleanQuestions(
  db: Database,
  bank: string,
  actor: string,
  count: number,
) {
  await db.pool.query(
    `WITH created AS (
    INSERT INTO questions(id,bank_id) SELECT gen_random_uuid(),$1 FROM generate_series(1,$3::integer) RETURNING id
  ) INSERT INTO question_versions(id,question_id,version,content,author_id)
    SELECT gen_random_uuid(),id,1,jsonb_build_object('stem','旧题' || row_number() OVER (),
      'content','{"type":"boolean","answer":true}'::jsonb,'difficulty',2,'explanation','','tags','[]'::jsonb,'knowledgePoints','[]'::jsonb),$2 FROM created`,
    [bank, actor, count],
  );
}
export async function questionFixture() {
  const t = await isolatedDatabase();
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  const start = async () => {
    app = await createApp({
      ...t.config,
      production: true,
      api: { ...t.config.api, host: '0.0.0.0' },
      auth: { accountLimit: 100, ipLimit: 1000 },
    });
    await app.listen(0, '0.0.0.0');
    return app;
  };
  const request = async (url: string, method = 'GET', payload?: object, cookie?: string) =>
    app!
      .getHttpAdapter()
      .getInstance()
      .inject({ url: '/api/v1' + url, method, payload, headers: cookie ? { cookie } : {} });
  const password = 'question test password';
  try {
    await migrate(t.db);
    await start();
    const token = randomBytes(32).toString('hex');
    await new BootstrapRepository(t.db).issue(digestToken(token), new Date(Date.now() + 60000), {
      requestId: 'questions-fixture',
    });
    const setup = await app!
      .getHttpAdapter()
      .getInstance()
      .inject({
        url: '/api/v1/setup/administrator',
        method: 'POST',
        headers: { authorization: 'Bearer ' + token },
        payload: { username: 'admin', displayName: '题库管理员', password },
      });
    assert.equal(setup.statusCode, 201, setup.body);
    const login = async (username: string) => {
      const r = await request('/auth/login', 'POST', { username, password });
      assert.equal(r.statusCode, 200, r.body);
      return { cookie: String(r.headers['set-cookie']).split(';')[0]!, id: r.json().id };
    };
    const admin = await login('admin');
    const create = async (url: string, payload: object) => {
      const r = await request(url, 'POST', payload, admin.cookie);
      assert.equal(r.statusCode, 201, r.body);
      return r.json().id as string;
    };
    const people: Record<string, { id: string; cookie: string }> = { admin };
    for (const [username, role] of [
      ['teacher', 'teacher'],
      ['other', 'teacher'],
      ['student', 'student'],
    ] as const) {
      const id = await create('/admin/users', {
        username,
        displayName: username,
        roles: [role],
        password,
      });
      await t.db.pool.query(
        'UPDATE user_credentials SET must_change_password=false WHERE user_id=$1',
        [id],
      );
      people[username] = { ...(await login(username)), id };
    }
    const courseId = await create('/admin/organizations/courses', { code: 'MATH', name: '数学' });
    const otherCourse = await create('/admin/organizations/courses', { code: 'SCI', name: '科学' });
    const classId = await create('/admin/organizations/classes', { code: 'ONE', name: '一年一班' });
    for (const teacher of ['teacher', 'other']) {
      const r = await request(
        '/admin/assignments',
        'POST',
        { teacherId: people[teacher]!.id, courseId, classId },
        admin.cookie,
      );
      assert.equal(r.statusCode, 204, r.body);
    }
    return {
      ...t,
      people,
      password,
      courseId,
      otherCourse,
      classId,
      request,
      create,
      get app() {
        return app!;
      },
      async restart() {
        await app!.close();
        await start();
      },
      async close() {
        await app?.close();
        await t.close();
      },
    };
  } catch (e) {
    await app?.close();
    await t.close();
    throw e;
  }
}
