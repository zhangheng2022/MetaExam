import { withResources } from '../support/vitest.mts';
import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { serverPort } from '../support/ports.mts';
import { questionFixture } from '../support/questions-fixture.mts';
import { PasswordService } from '../../apps/api/dist/auth/password.service.js';
import { createTestApp as createApp } from '../support/app.mts';
import {
  migrate,
  BootstrapRepository,
  digestToken,
  MIGRATIONS,
  readiness,
} from '../../packages/db/dist/index.js';
import { isolatedDatabase } from '../support/database-fixture.mts';

function uploadAccounts(url: string, cookie: string, rows: string[][]) {
  const XLSX = createRequire(path.resolve('packages/db/package.json'))('xlsx');
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([['用户名', '姓名', '角色', '班级编码', '初始密码'], ...rows]),
    '账号',
  );
  const bytes: Buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)]), 'accounts.xlsx');
  return fetch(url, { method: 'POST', headers: { cookie }, body: form });
}

test('重新预检逐行报告已有账号和班级变化，失败保留上次有效预检', async () => {
  return withResources(async () => {
    const t = await questionFixture();
    try {
      const endpoint = '/admin/account-imports';
      const cookie = t.people.admin!.cookie;
      const url = 'http://127.0.0.1:' + serverPort(t.app.getHttpServer()) + '/api/v1' + endpoint;
      const preview = async (rows: string[][]) => {
        const response = await uploadAccounts(url, cookie, rows);
        assert.equal(response.status, 200, await response.clone().text());
        return response.json();
      };
      const confirm = (id: string) =>
        t.request(endpoint + '/' + id + '/confirm', 'POST', {}, cookie);
      const rows = [
        ['student', 'student', '学生', 'ONE', ''],
        ['teacher', 'teacher', '教师', '', ''],
        ['newstudent', '新增同学', '学生', 'ONE', '654321'],
      ];
      const valid = await preview(rows);
      assert.deepEqual(
        valid.rows.map((r: { action: string }) => r.action),
        ['member', 'skip', 'create'],
      );
      const replacement = await preview([
        ['student', '旧姓名', '学生', 'ONE', '123456'],
        ['student', 'student', '学生', '缺失班级', ''],
        ['teacher', 'teacher', '学生', '', ''],
        ['newteacher', '新教师', '教师', 'ONE', ''],
      ]);
      assert.deepEqual(
        replacement.rows.map((r: { errors: string[] }) => r.errors),
        [
          ['已有账号停用，或姓名／角色不匹配', '已有账号的初始密码必须留空'],
          ['文件内用户名重复', '班级须存在且启用，并且只接受学生'],
          ['已有账号停用，或姓名／角色不匹配'],
          ['新账号必须填写 6～128 字符的初始密码', '班级须存在且启用，并且只接受学生'],
        ],
      );
      assert.equal((await confirm(replacement.id)).json().code, 'ACCOUNT_IMPORT_EXPIRED');
      await t.db.pool.query('UPDATE classes SET enabled=false, revision=revision+1 WHERE id=$1', [
        t.classId,
      ]);
      assert.equal((await confirm(valid.id)).json().code, 'ACCOUNT_IMPORT_CHANGED');
      assert.equal(
        (await t.db.pool.query("SELECT 1 FROM users WHERE username='newstudent'")).rowCount,
        0,
      );
      assert.equal(
        (await t.db.pool.query('SELECT 1 FROM class_members WHERE class_id=$1', [t.classId]))
          .rowCount,
        0,
      );
      await t.db.pool.query('UPDATE classes SET enabled=true, revision=revision+1 WHERE id=$1', [
        t.classId,
      ]);
      const refreshed = await preview(rows);
      const result = { created: 1, added: 2, skipped: 1 };
      assert.deepEqual((await confirm(refreshed.id)).json(), result);
      assert.deepEqual((await confirm(refreshed.id)).json(), result);
      const members = await preview(rows.map((row) => [...row.slice(0, 4), '']));
      assert.deepEqual(
        members.rows.map((r: { action: string }) => r.action),
        ['skip', 'skip', 'skip'],
      );
      assert.deepEqual((await confirm(members.id)).json(), { created: 0, added: 0, skipped: 3 });
      assert.equal(
        (await t.db.pool.query('SELECT 1 FROM class_members WHERE class_id=$1', [t.classId]))
          .rowCount,
        2,
      );
    } finally {
      await t.close();
    }
  });
});

test('账号预检预留最后一个并发名额，满额时本人可替换、失败后仍可确认旧预检', async () => {
  return withResources(async () => {
    const t = await questionFixture();
    try {
      const admin = t.people.admin!;
      const cookies = [admin.cookie];
      for (let n = 1; n < 9; n++) {
        const id = randomUUID(),
          name = 'slotadmin' + n;
        await t.db.pool.query('INSERT INTO users(id,username,display_name) VALUES($1,$2,$2)', [
          id,
          name,
        ]);
        await t.db.pool.query(
          'INSERT INTO user_credentials(user_id,password_hash) SELECT $1,password_hash FROM user_credentials WHERE user_id=$2',
          [id, admin.id],
        );
        await t.db.pool.query("INSERT INTO user_roles VALUES($1,'admin')", [id]);
        const login = await t.request('/auth/login', 'POST', {
          username: name,
          password: t.password,
        });
        assert.equal(login.statusCode, 200, login.body);
        cookies.push(String(login.headers['set-cookie']).split(';')[0]!);
      }
      const endpoint = '/admin/account-imports';
      const url = 'http://127.0.0.1:' + serverPort(t.app.getHttpServer()) + '/api/v1' + endpoint;
      const upload = (actor: number, name = 'slotrow' + actor, password = '654321') =>
        uploadAccounts(url, cookies[actor]!, [[name, '名额测试', '学生', '', password]]);
      const accepted = async (r: Response) => {
        assert.equal(r.status, 200, await r.clone().text());
        const preview = await r.json();
        assert.equal(preview.rows[0].errors.length, 0);
        return preview.id as string;
      };
      const ids: string[] = [];
      for (let n = 0; n < 7; n++) ids.push(await accepted(await upload(n)));
      const hashes = t.app.get(PasswordService);
      const hash = hashes.hash.bind(hashes);
      let release!: () => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const hashing = vi.spyOn(hashes, 'hash').mockImplementationOnce(async (password) => {
        await hold;
        return hash(password);
      });
      const eighth = upload(7);
      try {
        await vi.waitFor(() => assert.equal(hashing.mock.calls.length, 1), { timeout: 10000 });
        assert.equal((await upload(8)).status, 429);
      } finally {
        release();
        hashing.mockRestore();
      }
      await accepted(await eighth);
      const replacement = await accepted(await upload(0, 'replacement'));
      const confirm = (actor: number, id: string) =>
        t.request(endpoint + '/' + id + '/confirm', 'POST', {}, cookies[actor]!);
      assert.equal((await confirm(0, ids[0]!)).json().code, 'ACCOUNT_IMPORT_EXPIRED');
      const failed = await upload(1, 'invalidrow', 'short');
      assert.equal(failed.status, 200);
      assert.ok((await failed.json()).rows[0].errors.length > 0);
      assert.equal((await upload(8)).status, 429);
      assert.equal((await confirm(1, ids[1]!)).json().created, 1);
      await accepted(await upload(8));
      assert.equal((await confirm(0, replacement)).json().created, 1);
    } finally {
      await t.close();
    }
  });
});

test('management：权限越界、批量整批回滚与账户保护流程', async () => {
  return withResources(async () => {
    const t = await isolatedDatabase();
    let app: Awaited<ReturnType<typeof createApp>> | undefined;
    try {
      // Upgrade a real V3 database with an existing administrator and organization.
      await t.db.pool.query(
        'CREATE TABLE schema_migrations(version integer PRIMARY KEY,checksum text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())',
      );
      for (const migration of MIGRATIONS.slice(0, 3)) {
        await t.db.pool.query(migration.sql);
        await t.db.pool.query('INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)', [
          migration.version,
          migration.checksum,
        ]);
      }
      await t.db.pool.query(
        "INSERT INTO classes(id,code,name) VALUES('10000000-0000-4000-8000-000000000001','old','原有班级')",
      );
      await Promise.all([migrate(t.db), migrate(t.db)]);
      assert.ok(await readiness(t.db));
      assert.equal(
        (await t.db.pool.query("SELECT name,revision FROM classes WHERE code='old'")).rows[0]
          .revision,
        1,
      );
      app = await createApp({ ...t.config, auth: { accountLimit: 100, ipLimit: 500 } });
      await app.init();
      const api = app.getHttpAdapter().getInstance();
      await api.ready();
      const request = (url: string, method = 'GET', payload?: object, cookie?: string) =>
        api.inject({ url: '/api/v1' + url, method, payload, headers: cookie ? { cookie } : {} });
      const token = randomBytes(32).toString('hex');
      await new BootstrapRepository(t.db).issue(digestToken(token), new Date(Date.now() + 60000), {
        requestId: 'management',
      });
      assert.equal(
        (
          await api.inject({
            url: '/api/v1/setup/administrator',
            method: 'POST',
            headers: { authorization: 'Bearer ' + token },
            payload: {
              username: 'admin',
              displayName: '管理员',
              password: 'admin password phrase',
            },
          })
        ).statusCode,
        201,
      );
      const login = async (username: string, password: string) => {
        const r = await request('/auth/login', 'POST', { username, password });
        assert.equal(r.statusCode, 200, r.body);
        return { cookie: String(r.headers['set-cookie']).split(';')[0]!, user: r.json() };
      };
      let admin = await login('admin', 'admin password phrase');
      const create = async (username: string, roles: string[]) => {
        const r = await request(
          '/admin/users',
          'POST',
          { username, displayName: username, roles, password: '234567' },
          admin.cookie,
        );
        assert.equal(r.statusCode, 201, r.body);
        return r.json().id as string;
      };
      const teacherId = await create('teacher', ['teacher']);
      const studentId = await create('student', ['student']);
      await create('outsider', ['student']);
      const otherAdminId = await create('admin2', ['admin']);
      const force = await login('teacher', '234567');
      assert.equal(force.user.mustChangePassword, true);
      assert.equal((await request('/teaching/me', 'GET', undefined, force.cookie)).statusCode, 403);
      const rejectUnchanged = async (cookie: string, password: string) => {
        const credentials = async () =>
          (
            await t.db.pool.query(
              'SELECT version,must_change_password,password_hash FROM user_credentials WHERE user_id=$1',
              [teacherId],
            )
          ).rows[0];
        const before = await credentials();
        const denied = await request(
          '/auth/change-password',
          'POST',
          {
            oldPassword: password,
            newPassword: password,
          },
          cookie,
        );
        assert.equal(denied.statusCode, 400);
        assert.equal(denied.json().code, 'PASSWORD_UNCHANGED');
        assert.deepEqual(await credentials(), before);
        assert.equal(
          (await request('/auth/me', 'GET', undefined, cookie)).json().mustChangePassword,
          true,
        );
        assert.equal((await request('/teaching/me', 'GET', undefined, cookie)).statusCode, 403);
      };
      await rejectUnchanged(force.cookie, '234567');
      for (const [oldPassword, newPassword, code, status] of [
        ['incorrect', 'incorrect', 'INVALID_CREDENTIALS', 401],
        ['234567', 'short', 'INVALID_REQUEST', 400],
      ] as const) {
        const rejected = await request(
          '/auth/change-password',
          'POST',
          { oldPassword, newPassword },
          force.cookie,
        );
        assert.equal(rejected.statusCode, status);
        assert.equal(rejected.json().code, code);
        assert.equal(
          (await request('/auth/me', 'GET', undefined, force.cookie)).json().mustChangePassword,
          true,
        );
      }
      const activate = async (username: string) => {
        const temp = await login(username, '234567');
        assert.equal(
          (
            await request(
              '/auth/change-password',
              'POST',
              { oldPassword: '234567', newPassword: 'personal password phrase' },
              temp.cookie,
            )
          ).statusCode,
          204,
        );
        assert.equal((await request('/auth/me', 'GET', undefined, temp.cookie)).statusCode, 401);
        return login(username, 'personal password phrase');
      };
      const teacher = await activate('teacher'),
        student = await activate('student'),
        outsider = await activate('outsider'),
        admin2 = await activate('admin2');
      assert.equal((await request('/admin/users')).statusCode, 401);
      for (const endpoint of [
        '/admin/users',
        '/admin/organizations/classes',
        '/admin/assignments',
        '/admin/audit-events',
      ])
        assert.equal((await request(endpoint, 'GET', undefined, teacher.cookie)).statusCode, 403);
      assert.equal(
        (await request('/admin/users?pageSize=101', 'GET', undefined, admin.cookie)).statusCode,
        400,
      );
      assert.equal(
        (
          await request(
            '/admin/users',
            'POST',
            {
              username: 'TEACHER',
              displayName: '重复',
              roles: ['teacher'],
              password: '234567',
            },
            admin.cookie,
          )
        ).statusCode,
        409,
      );
      const makeOrg = async (kind: string, code: string) => {
        const r = await request(
          '/admin/organizations/' + kind,
          'POST',
          { code, name: code },
          admin.cookie,
        );
        assert.equal(r.statusCode, 201, r.body);
        return r.json().id as string;
      };
      const classId = await makeOrg('classes', 'class1'),
        courseId = await makeOrg('courses', 'math');
      for (const kind of ['classes', 'courses']) {
        const endpoint = '/admin/organizations/' + kind;
        const generated = await Promise.all(
          [undefined, '', '   ', undefined].map((code, index) =>
            request(endpoint, 'POST', { name: '自动编码' + index, code }, admin.cookie),
          ),
        );
        const codes = new Set<string>();
        for (const response of generated) {
          assert.equal(response.statusCode, 201, response.body);
          const { id, code } = response.json();
          assert.match(code, kind === 'classes' ? /^BJ-[A-F0-9]{12}$/ : /^KC-[A-F0-9]{12}$/);
          codes.add(code);
          const saved = (await request(endpoint + '/' + id, 'GET', undefined, admin.cookie)).json();
          assert.equal(saved.code, code);
          assert.equal(
            (await request(endpoint, 'POST', { name: '重复编码', code }, admin.cookie)).statusCode,
            409,
          );
        }
        assert.equal(codes.size, generated.length, 'concurrent automatic codes are unique');
        for (const code of [null, 42, '中文', 'with space', 'a'.repeat(65)]) {
          const invalid = await request(endpoint, 'POST', { name: '无效编码', code }, admin.cookie);
          assert.equal(invalid.statusCode, 400);
          const { code: errorCode, requestId } = invalid.json();
          assert.equal(errorCode, 'INVALID_REQUEST');
          const failures = await t.db.pool.query(
            'SELECT event, actor_id, outcome FROM audit_events WHERE request_id=$1',
            [requestId],
          );
          assert.deepEqual(failures.rows, [
            { event: kind + '.create', actor_id: admin.user.id, outcome: 'failure' },
          ]);
        }
        assert.equal(
          (await request(endpoint, 'POST', { name: '越权自动编码' }, teacher.cookie)).statusCode,
          403,
        );
        const created = generated[0]!.json();
        for (const code of [undefined, '', '   ']) {
          assert.equal(
            (
              await request(
                endpoint + '/' + created.id,
                'PATCH',
                { name: '不能清空编码', code, enabled: true, revision: 1 },
                admin.cookie,
              )
            ).statusCode,
            400,
          );
        }
        assert.equal(
          (
            await request(
              endpoint + '/' + created.id,
              'PATCH',
              { name: '手动调整', code: ' MANUAL-01 ', enabled: true, revision: 1 },
              admin.cookie,
            )
          ).statusCode,
          204,
        );
        assert.equal(
          (await request(endpoint + '/' + created.id, 'GET', undefined, admin.cookie)).json().code,
          'MANUAL-01',
        );
        const auditRow = await t.db.pool.query(
          'SELECT details FROM audit_events WHERE target_id=$1 AND event=$2',
          [created.id, `${kind}.create`],
        );
        assert.equal(auditRow.rows[0].details.code, created.code);
      }
      const assignment = { teacherId, courseId, classId };
      for (let i = 0; i < 2; i++) {
        assert.equal(
          (
            await request(
              '/admin/classes/' + classId + '/members',
              'POST',
              { studentId },
              admin.cookie,
            )
          ).statusCode,
          204,
        );
        assert.equal(
          (await request('/admin/assignments', 'POST', assignment, admin.cookie)).statusCode,
          204,
        );
      }
      assert.equal(
        (await t.db.pool.query('SELECT count(*) FROM class_members')).rows[0].count,
        '1',
      );
      assert.equal(
        (
          await request(
            '/admin/assignments',
            'POST',
            { ...assignment, teacherId: studentId },
            admin.cookie,
          )
        ).statusCode,
        409,
      );
      const mine = (
        await request('/teaching/me?userId=' + studentId, 'GET', undefined, outsider.cookie)
      ).json();
      assert.deepEqual(mine, { classes: [], assignments: [] });
      assert.equal(
        (await request('/teaching/me', 'GET', undefined, student.cookie)).json().classes.length,
        1,
      );
      assert.equal(
        (await request('/teaching/me', 'GET', undefined, teacher.cookie)).json().assignments.length,
        1,
      );
      const userRow = async (id: string) =>
        (await request('/admin/users?pageSize=100', 'GET', undefined, admin.cookie))
          .json()
          .items.find((u: { id: string }) => u.id === id);
      const edit = (
        u: { id: string; displayName: string; enabled: boolean; roles: string[]; revision: number },
        values: object,
        cookie = admin.cookie,
      ) =>
        request(
          '/admin/users/' + u.id,
          'PATCH',
          {
            displayName: u.displayName,
            enabled: u.enabled,
            roles: u.roles,
            revision: u.revision,
            ...values,
          },
          cookie,
        );
      assert.equal(
        (await edit(await userRow(teacherId), { roles: ['student'] })).json().code,
        'ROLE_IN_USE',
      );
      assert.equal(
        (await edit(await userRow(admin.user.id), { enabled: false })).json().code,
        'SELF_DISABLE',
      );
      const teacherRow = await userRow(teacherId);
      assert.equal((await edit(teacherRow, { displayName: '新姓名' })).statusCode, 204);
      assert.equal(
        (await edit(teacherRow, { displayName: '旧版本覆盖' })).json().code,
        'EDIT_CONFLICT',
      );
      const beforeReset = await userRow(teacherId);
      assert.equal(
        (
          await request(
            '/admin/users/' + teacherId + '/reset-password',
            'POST',
            { password: '345678', revision: beforeReset.revision },
            admin.cookie,
          )
        ).statusCode,
        204,
      );
      assert.equal((await request('/auth/me', 'GET', undefined, teacher.cookie)).statusCode, 401);
      const reset = await login('teacher', '345678');
      assert.equal(reset.user.mustChangePassword, true);
      await rejectUnchanged(reset.cookie, '345678');
      assert.equal((await edit(await userRow(studentId), { enabled: false })).statusCode, 204);
      assert.equal((await request('/auth/me', 'GET', undefined, student.cookie)).statusCode, 401);
      assert.equal(
        (
          await request('/admin/classes/' + classId + '/members', 'GET', undefined, admin.cookie)
        ).json().total,
        1,
      );
      assert.equal(
        (
          await request(
            '/admin/classes/' + classId + '/members',
            'POST',
            { studentId },
            admin.cookie,
          )
        ).statusCode,
        409,
      );
      // Concurrent self-demotions must leave one administrator, even across different sessions.
      const adminRow = await userRow(admin.user.id),
        admin2Row = await userRow(otherAdminId);
      const demotions = await Promise.all([
        edit(adminRow, { roles: ['teacher'] }, admin.cookie),
        edit(admin2Row, { roles: ['teacher'] }, admin2.cookie),
      ]);
      assert.deepEqual(demotions.map((r) => r.statusCode).sort(), [204, 409]);
      assert.equal(demotions.find((r) => r.statusCode === 409)!.json().code, 'LAST_ADMIN');
      admin = demotions[0].statusCode === 204 ? admin2 : admin;
      const logs = await request(
        '/admin/audit-events?q=user.password.reset',
        'GET',
        undefined,
        admin.cookie,
      );
      assert.equal(logs.statusCode, 200);
      assert.ok(logs.json().items.some((e: { targetId: string }) => e.targetId === teacherId));
      const serialized = JSON.stringify((await t.db.pool.query('SELECT * FROM audit_events')).rows);
      for (const secret of ['234567', '345678', 'password_hash', admin.cookie])
        assert.ok(!serialized.includes(secret));
      assert.equal(
        (await request('/admin/assignments', 'DELETE', assignment, admin.cookie)).statusCode,
        204,
      );
      assert.equal(
        (await request('/admin/assignments', 'DELETE', assignment, admin.cookie)).statusCode,
        204,
      );
      await app.close();
      app = await createApp(t.config);
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      assert.equal(
        (
          await app
            .getHttpAdapter()
            .getInstance()
            .inject({ url: '/api/v1/admin/users', headers: { cookie: admin.cookie } })
        ).statusCode,
        200,
      );
      console.log(
        'PASS V3 upgrade, management permissions, forced change/reset/disable, isolated teaching, duplicate/conflict/role invariants, concurrent last-admin protection, sanitized audit and restart',
      );
    } finally {
      await app?.close();
      await t.close();
    }
  });
});
