import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm, rename, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { repair } from '../../installer/runtime/repair-engine.mjs';
import { upgrade } from '../../installer/runtime/upgrade-engine.mjs';
import { baselineBackupCli } from '../../installer/runtime/upgrade-windows.mjs';
import {
  prepareFreshData,
  preparationDirectory,
} from '../../installer/runtime/installation-layout.mjs';
import { inventory, buildId, programParts } from '../../installer/runtime/release.mjs';
import { migrateHttpNetwork } from '../../installer/runtime/http-network.mjs';
import { prepareUninstall } from '../../installer/runtime/uninstall-state.mjs';
import { recoverInstallationRecord } from '../../installer/runtime/installation-recovery.mjs';
import { lockInstallation } from '../../installer/runtime/operation-lock.mjs';
import {
  preflightInstallation,
  existingAncestor,
  installationAlreadyCommitted,
} from '../../installer/runtime/installation-preflight.mjs';

const json = async (file) => JSON.parse(await readFile(file, 'utf8'));
const fixtureTrust = JSON.stringify({
  'school-key': generateKeyPairSync('ed25519').publicKey.export({ format: 'pem', type: 'spki' }),
});

test('initial credentials are durable before any service is registered', async (t) => {
  const app = await mkdtemp(path.join(tmpdir(), 'MetaExam-fresh-'));
  t.after(() => rm(app, { recursive: true, force: true }));
  const data = path.join(app, 'data'),
    buildId = 'a'.repeat(64);
  await mkdir(data);
  const options = { app, data, buildId };
  let calls = 0;
  const platform = {
    secureDirectory: (p) => mkdir(p, { recursive: true }),
    config: { api: { port: 3000 } },
    protectPassword: () => {
      calls++;
      if (calls === 2) throw new Error('DPAPI_UNAVAILABLE');
      return 'protected-' + calls;
    },
  };
  await assert.rejects(prepareFreshData(options, platform), /DPAPI_UNAVAILABLE/);
  assert.equal(existsSync(path.join(data, 'installation.json')), false);
  await assert.rejects(preparationDirectory(app, 'b'.repeat(64)), /REPAIR_SAME_PACKAGE_REQUIRED/);
  await writeFile(path.join(data, 'foreign'), 'keep');
  await assert.rejects(prepareFreshData(options, platform));
  assert.equal(await readFile(path.join(data, 'foreign'), 'utf8'), 'keep');
  await rm(path.join(data, 'foreign'));
  await prepareFreshData(options, platform);
  assert.equal((await json(path.join(data, 'installation.json'))).initialBuildId, buildId);
  assert.deepEqual(await json(path.join(data, 'config.json')), platform.config);
  assert.equal(await readFile(path.join(data, 'secrets/database.dpapi'), 'utf8'), 'protected-1');
  assert.equal(await readFile(path.join(data, 'secrets/owner.dpapi'), 'utf8'), 'protected-3');
  assert.equal(calls, 3);
});
test('unavailable local volume terminates ancestor traversal', () => {
  const drive = 'ZYXWVUTSRQPONMLKJIHGFED'
    .split('')
    .map((letter) => letter + ':\\')
    .find((root) => !existsSync(root));
  assert.ok(drive);
  assert.throws(
    () => existingAncestor(path.join(drive, 'MetaExam', 'data')),
    /INSTALLATION_VOLUME_UNAVAILABLE/,
  );
});
test('unfinished backup workflow prevents repair, uninstall and installation preflight', async (t) => {
  const f = await fixture(t);
  const marker = path.join(f.data, 'runtime/backup-workflow.json');
  await mkdir(path.dirname(marker), { recursive: true });
  await writeFile(marker, JSON.stringify({ phase: 'resuming' }));
  await assert.rejects(repair(f, f.platform), /MAINTENANCE_REQUIRED/);
  await assert.rejects(prepareUninstall(f, f.platform), /MAINTENANCE_REQUIRED/);
  await assert.rejects(preflightInstallation(f), /MAINTENANCE_REQUIRED/);
  assert.equal(f.stops(), 0);
  assert.equal(existsSync(marker), true);
});
async function fixture(t, localData = false, programParent) {
  const root = await mkdtemp(path.join(tmpdir(), 'MetaExam-install-repair-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('MetaExam-install-repair-'));
    await rm(root, { recursive: true, force: true });
  });
  const app = programParent
      ? await mkdtemp(path.join(programParent, 'MetaExam-repair-program-'))
      : path.join(root, 'app'),
    data = path.join(localData ? app : root, 'data'),
    source = path.join(root, 'source');
  if (programParent)
    t.after(async () => {
      assert.equal(path.dirname(app), path.resolve(programParent));
      assert.ok(path.basename(app).startsWith('MetaExam-repair-program-'));
      await rm(app, { recursive: true, force: true });
    });
  for (const directory of [app, data, source]) await mkdir(directory, { recursive: true });
  for (const part of [...programParts, 'runtime', 'postgres', 'vendor']) {
    await mkdir(path.join(app, part));
    await writeFile(path.join(app, part, 'content'), part + '-old');
  }
  await writeFile(path.join(app, 'public-keys.json'), fixtureTrust);
  const makeRelease = async (directory, version) => {
    const r = {
      format: 1,
      product: 'MetaExam',
      arch: 'x64',
      postgresMajor: 18,
      version,
      minimumVersion: '0.1.0',
      schemaVersion: 1,
      migrations: [{ version: 1, checksum: 'a'.repeat(64) }],
      files: await inventory(directory),
    };
    r.buildId = buildId(r);
    await writeFile(path.join(directory, 'release.json'), JSON.stringify(r));
    return r;
  };
  await makeRelease(app, '0.1.7');
  await cp(app, source, { recursive: true });
  for (const part of programParts)
    await writeFile(path.join(source, part, 'content'), part + '-new');
  await writeFile(
    path.join(source, 'public-keys.json'),
    'new package keys must not replace old keys',
  );
  const release = await makeRelease(source, '0.1.10');
  for (const sub of ['secrets', 'postgres', 'runtime/files'])
    await mkdir(path.join(data, sub), { recursive: true });
  for (const name of [
    'config.json',
    'secrets/database.dpapi',
    'secrets/owner.dpapi',
    'postgres/PG_VERSION',
    'runtime/files/history.png',
  ])
    await writeFile(path.join(data, name), 'preserved:' + name);
  const record = { product: 'MetaExam', app, data, phase: 'configuring' };
  const marker = path.join(data, 'installation.json'),
    pending = path.join(data, 'upgrade-pending.json');
  await writeFile(marker, JSON.stringify(record));
  let starts = 0,
    stops = 0;
  const platform = {
    authorize: async () => {},
    validate: async () => {},
    secure: async () => {},
    programAccess: async () => {},
    pendingAccess: async () => {},
    recordAccess: async () => {},
    stop: async () => {
      stops++;
    },
    configure: async () => {
      starts++;
      assert.equal((await json(pending)).phase, 'configuring');
      const state = await json(pending);
      assert.equal(
        await readFile(
          path.join(data, 'repairs', state.id, 'data-backup/postgres/PG_VERSION'),
          'utf8',
        ),
        'preserved:postgres/PG_VERSION',
      );
    },
    healthy: async () => {},
  };
  return {
    app,
    data,
    source,
    release,
    makeRelease,
    marker,
    record,
    pending,
    platform,
    starts: () => starts,
    stops: () => stops,
  };
}

if (process.env.METAEXAM_TEST_PROGRAM_PARENT)
  test('real cross-volume repair resumes without moving data', async (t) => {
    const f = await fixture(t, false, process.env.METAEXAM_TEST_PROGRAM_PARENT);
    assert.notEqual(path.parse(f.app).root, path.parse(f.data).root);
    f.platform.checkpoint = async (phase) => {
      if (phase === 'switched-manager') throw new Error('INTERRUPTED');
    };
    await assert.rejects(repair(f, f.platform), /INTERRUPTED/);
    f.platform.checkpoint = async () => {};
    assert.equal((await repair(f, f.platform)).resumed, true);
    assert.equal(await readFile(path.join(f.data, 'config.json'), 'utf8'), 'preserved:config.json');
    assert.equal((await json(f.marker)).app, f.app);
  });

test('同包升级从旧引擎备份中断、server 切换中和切换后继续', async (t) => {
  const programParent = process.env.METAEXAM_TEST_PROGRAM_PARENT;
  const f = await fixture(t, false, programParent);
  if (programParent) assert.notEqual(path.parse(f.app).root, path.parse(f.data).root);
  await writeFile(path.join(f.app, 'server/cli.cjs'), 'original backup protocol');
  await writeFile(path.join(f.source, 'server/cli.cjs'), 'new backup protocol');
  await f.makeRelease(f.app, '0.1.7');
  const release = await f.makeRelease(f.source, '0.1.10');
  await writeFile(f.marker, JSON.stringify({ ...f.record, phase: 'installed', version: '0.1.7' }));
  await writeFile(
    path.join(f.data, 'config.json'),
    JSON.stringify({ database: { database: 'metaexam' } }),
  );
  const marker = path.join(f.data, 'runtime/maintenance.json');
  const id = randomUUID(),
    suffix = id.replaceAll('-', '');
  const journal = {
    format: 1,
    kind: 'backup',
    id,
    database: 'metaexam',
    oldOid: 0,
    hadFiles: true,
    old: 'metaexam_old_' + suffix,
    fresh: 'metaexam_restore_' + suffix,
  };
  const noop = async () => {};
  let backups = 0,
    previews = 0,
    crash = 'during';
  const platform = {
    database: {
      lock: noop,
      close: noop,
      inspect: noop,
      enter: noop,
      migrate: noop,
      allowRuntime: noop,
    },
    authorize: noop,
    validateServices: noop,
    stop: noop,
    start: noop,
    healthy: noop,
    secure: noop,
    baseline: async () => ({ version: '0.1.7', backup: true, migrations: release.migrations }),
    payloadSize: async () => 100,
    backup: async () => {
      if (++backups === 1) {
        await writeFile(marker, JSON.stringify(journal), { flag: 'wx' });
        throw new Error('INTERRUPTED_DUMP');
      }
      assert.deepEqual(await json(marker), journal);
      await rm(marker);
      return { id: randomUUID() };
    },
    validateBackup: async (app, work, _id, programWork) => {
      assert.equal(
        await readFile(await baselineBackupCli(app, programWork), 'utf8'),
        'original backup protocol',
      );
      assert.equal(path.parse(programWork).root, path.parse(app).root);
      assert.equal(path.parse(work).root, path.parse(f.data).root);
      previews++;
    },
    programAccess: async (incoming) => {
      if (crash === 'during' && incoming.endsWith('-server')) throw new Error('SERVER_MOVED');
    },
    checkpoint: async (phase) => {
      if (crash === 'after' && phase === 'switched-server') throw new Error('SERVER_REPLACED');
    },
  };
  await assert.rejects(upgrade(f, platform), /INTERRUPTED_DUMP/);
  const pending = await json(f.pending);
  assert.notEqual(pending.id, journal.id);
  for (const change of [{ kind: 'restore' }, { database: 'foreign' }, { old: 'foreign' }]) {
    await writeFile(marker, JSON.stringify({ ...journal, ...change }));
    await assert.rejects(preflightInstallation(f), /MAINTENANCE_REQUIRED/);
  }
  await writeFile(marker, JSON.stringify(journal));
  await writeFile(f.pending, JSON.stringify({ ...pending, buildId: 'f'.repeat(64) }));
  await assert.rejects(preflightInstallation(f), /REPAIR_SAME_PACKAGE_REQUIRED/);
  await writeFile(f.pending, JSON.stringify(pending));
  assert.equal((await preflightInstallation(f)).mode, 'apply');
  await assert.rejects(upgrade(f, platform), /SERVER_MOVED/);
  assert.equal(existsSync(path.join(f.app, 'server')), false);
  crash = 'after';
  assert.equal((await preflightInstallation(f)).mode, 'apply');
  await assert.rejects(upgrade(f, platform), /SERVER_REPLACED/);
  assert.equal(await readFile(path.join(f.app, 'server/cli.cjs'), 'utf8'), 'new backup protocol');
  crash = '';
  assert.equal((await preflightInstallation(f)).mode, 'apply');
  assert.equal((await upgrade(f, platform)).resumed, true);
  assert.equal(previews, 3);
  assert.equal(backups, 2);
});

test('repair rejects a runtime directory junction even when file hashes match', async (t) => {
  const f = await fixture(t);
  const runtime = path.join(f.app, 'runtime');
  const moved = path.join(path.dirname(f.app), 'linked-runtime');
  await rename(runtime, moved);
  await symlink(moved, runtime, 'junction');
  await assert.rejects(repair(f, f.platform), /UNSAFE_PATH/);
  assert.equal(f.stops(), 0);
});
test('uninstall refuses an outstanding maintenance operation and preserves the installation', async (t) => {
  const f = await fixture(t);
  await writeFile(f.pending, '{}');
  await assert.rejects(prepareUninstall(f, f.platform), /MAINTENANCE_REQUIRED/);
  assert.equal((await json(f.marker)).phase, 'configuring');
});
test('repair preserves credentials, keys, database, attachments and previous programs', async (t) => {
  const f = await fixture(t);
  const result = await repair(f, f.platform);
  assert.equal(result.resumed, false);
  assert.equal(existsSync(f.pending), false);
  assert.equal((await json(f.marker)).phase, 'installed');
  assert.equal(await installationAlreadyCommitted(f), true);
  for (const part of programParts) {
    assert.equal(await readFile(path.join(f.app, part, 'content'), 'utf8'), part + '-new');
    assert.equal(
      await readFile(path.join(result.backup, 'previous', part, 'content'), 'utf8'),
      part + '-old',
    );
  }
  for (const name of [
    'config.json',
    'secrets/database.dpapi',
    'secrets/owner.dpapi',
    'postgres/PG_VERSION',
    'runtime/files/history.png',
  ]) {
    assert.equal(await readFile(path.join(f.data, name), 'utf8'), 'preserved:' + name);
    assert.equal(
      await readFile(path.join(result.backup, 'data-backup', name), 'utf8'),
      'preserved:' + name,
    );
  }
  assert.equal(await readFile(path.join(f.app, 'public-keys.json'), 'utf8'), fixtureTrust);
});

for (const phase of [
  'switching',
  ...programParts.map((p) => 'switched-' + p),
  'configuring',
  'completed',
  'healthy',
]) {
  test('resume same package after interruption: ' + phase, async (t) => {
    const f = await fixture(t);
    const injected = async (p) => {
      if (p === phase) throw new Error('INTERRUPTED');
    };
    f.platform.checkpoint = injected;
    if (phase === 'healthy') f.platform.healthy = () => injected('healthy');
    await assert.rejects(repair(f, f.platform), /INTERRUPTED/);
    assert.equal(existsSync(f.pending), true);
    f.platform.checkpoint = async () => {};
    f.platform.healthy = async () => {};
    assert.equal((await repair(f, f.platform)).resumed, true);
    assert.equal(existsSync(f.pending), false);
    assert.equal((await json(f.marker)).version, '0.1.10');
  });
}

for (const condition of [
  'installed',
  'foreign',
  'runtime',
  'schema',
  'candidate',
  'lock',
  'maintenance',
]) {
  test('reject before stopping services: ' + condition, async (t) => {
    const f = await fixture(t);
    if (condition === 'installed')
      await writeFile(f.marker, JSON.stringify({ ...f.record, phase: 'installed' }));
    if (condition === 'foreign')
      await writeFile(f.marker, JSON.stringify({ ...f.record, product: 'Other' }));
    if (condition === 'runtime')
      await writeFile(path.join(f.app, 'runtime/content'), 'different runtime');
    if (condition === 'schema') {
      const r = await json(path.join(f.app, 'release.json'));
      r.migrations[0].checksum = 'b'.repeat(64);
      r.buildId = buildId(r);
      await writeFile(path.join(f.app, 'release.json'), JSON.stringify(r));
    }
    if (condition === 'candidate')
      await writeFile(path.join(f.source, 'server/content'), 'tampered');
    if (condition === 'lock')
      await writeFile(
        path.join(f.data, 'install-repair.lock'),
        JSON.stringify({ pid: process.pid }),
      );
    if (condition === 'maintenance')
      await writeFile(path.join(f.data, 'runtime/maintenance.json'), '{}');
    await assert.rejects(repair(f, f.platform));
    assert.equal(f.stops(), 0);
    assert.equal(f.starts(), 0);
    assert.equal(await readFile(path.join(f.app, 'server/content'), 'utf8'), 'server-old');
  });
}

for (const change of ['package', 'backup', 'config', 'keys']) {
  test('reject changed resume state: ' + change, async (t) => {
    const f = await fixture(t);
    f.platform.checkpoint = async (p) => {
      if (p === 'switching') throw new Error('INTERRUPTED');
    };
    await assert.rejects(repair(f, f.platform), /INTERRUPTED/);
    f.platform.checkpoint = async () => {};
    if (change === 'package') await f.makeRelease(f.source, '0.1.11');
    if (change === 'backup') {
      const s = await json(f.pending);
      await writeFile(
        path.join(f.data, 'repairs', s.id, 'data-backup/postgres/PG_VERSION'),
        'tampered',
      );
    }
    if (change === 'config') await writeFile(path.join(f.data, 'config.json'), 'changed');
    if (change === 'keys')
      await writeFile(path.join(f.app, 'public-keys.json'), fixtureTrust + '\n');
    await assert.rejects(
      repair(f, f.platform),
      /REPAIR_(SAME_PACKAGE_REQUIRED|BACKUP_INVALID|CONFIGURATION_CHANGED)/,
    );
    assert.equal(f.starts(), 0);
    assert.equal(existsSync(f.pending), true);
  });
}

test('repair holds the installation lock before requesting manager exit and releases it on failure', async (t) => {
  const f = await fixture(t);
  const lock = path.join(f.data, 'install-repair.lock');
  f.platform.validate = async () => {
    assert.equal((await json(lock)).pid, process.pid);
    throw new Error('MANAGER_EXIT_UNAVAILABLE');
  };
  await assert.rejects(repair(f, f.platform), /MANAGER_EXIT_UNAVAILABLE/);
  assert.equal(existsSync(lock), false);
  assert.equal(f.stops(), 0);
});

test('health failure keeps the gate and stops services; only successful retry removes it', async (t) => {
  const f = await fixture(t);
  f.platform.healthy = async () => {
    throw new Error('NOT_READY');
  };
  await assert.rejects(repair(f, f.platform), /NOT_READY/);
  assert.equal(f.stops(), 2);
  assert.equal(existsSync(f.pending), true);
  assert.equal((await json(f.marker)).phase, 'configuring');
  f.platform.healthy = async () => {};
  await repair(f, f.platform);
  assert.equal(existsSync(f.pending), false);
});

for (const phase of ['http-prepared', 'http-config', 'http-public-config', 'http-firewall']) {
  test(`repair resumes HTTP conversion interrupted at ${phase} and preserves the cold backup`, async (t) => {
    const f = await fixture(t);
    const original = {
      api: { host: '0.0.0.0', port: 3000, tlsCert: 'old.crt', tlsKey: 'old.key' },
      production: true,
      database: { passwordDpapi: 'unchanged' },
      firewallSubnet: 'LocalSubnet',
    };
    await writeFile(path.join(f.data, 'config.json'), JSON.stringify(original));
    let interrupted = false;
    f.platform.configureNetwork = async (work) =>
      migrateHttpNetwork(
        { data: f.data, work },
        {
          configureFirewall: async () => {},
          checkpoint: async (at) => {
            if (!interrupted && at === phase) {
              interrupted = true;
              throw new Error('NETWORK_INTERRUPTED');
            }
          },
        },
      );
    await assert.rejects(repair(f, f.platform), /NETWORK_INTERRUPTED/);
    assert.ok(existsSync(f.pending));
    const result = await repair(f, f.platform);
    assert.equal(result.resumed, true);
    assert.deepEqual(await json(path.join(result.backup, 'data-backup/config.json')), original);
    const current = await json(path.join(f.data, 'config.json'));
    assert.equal(current.api.host, '0.0.0.0');
    assert.equal(current.api.tlsCert, undefined);
    assert.deepEqual(current.database, original.database);
    assert.equal(
      await readFile(path.join(f.data, 'secrets/database.dpapi'), 'utf8'),
      'preserved:secrets/database.dpapi',
    );
  });
}

test('uninstall marks the old data without preparing reuse; fresh target ignores all old content', async (t) => {
  const f = await fixture(t, true);
  const before = await inventory(f.data);
  const commit = await prepareUninstall(f, f.platform);
  assert.equal((await json(f.marker)).phase, 'configuring');
  await commit();
  const oldRecord = await json(f.marker);
  assert.equal(oldRecord.phase, 'uninstalled');
  assert.equal(oldRecord.reinstall, undefined);
  assert.equal(existsSync(path.join(f.data, 'reinstall')), false);
  await assert.rejects(preflightInstallation(f), /INSTALLATION_OLD_DATA_PRESENT/);
  await assert.rejects(repair(f, f.platform), /INSTALLATION_OLD_DATA_PRESENT/);
  const nextApp = path.join(path.dirname(f.app), "新安装's $folder");
  const nextData = path.join(nextApp, 'data');
  await preflightInstallation({ app: nextApp, data: nextData, source: f.source });
  assert.equal(existsSync(nextData), false);
  const after = await inventory(f.data);
  delete before['installation.json'];
  delete after['installation.json'];
  assert.deepEqual(after, before);
  assert.equal(f.stops(), 0);
  await (
    await prepareUninstall(f, f.platform)
  )();
  assert.deepEqual(await json(f.marker), oldRecord);
});

test('fresh installation rejects an external old data path and never overwrites nonempty data', async (t) => {
  const f = await fixture(t, true);
  const app = path.join(path.dirname(f.app), 'fresh');
  await assert.rejects(preflightInstallation({ ...f, app }), /UPGRADE_ORIGINAL_DIRECTORY_REQUIRED/);
  const data = path.join(app, 'data');
  await mkdir(data, { recursive: true });
  await writeFile(path.join(data, 'sentinel'), 'do not touch');
  await assert.rejects(
    preflightInstallation({ ...f, app, data }),
    /INSTALLATION_RECOVERY_CONFIG_REQUIRED/,
  );
  assert.equal(await readFile(path.join(data, 'sentinel'), 'utf8'), 'do not touch');
});

test('program-only nonempty target can install without touching unrelated files', async (t) => {
  const f = await fixture(t, true);
  const app = path.join(path.dirname(f.app), 'program-only');
  const data = path.join(app, 'data');
  await mkdir(path.join(app, 'server'), { recursive: true });
  await mkdir(data);
  await writeFile(path.join(app, 'server/content'), 'old program');
  await writeFile(path.join(app, 'notes.txt'), 'user notes');
  const plan = await preflightInstallation({ ...f, app, data });
  assert.equal(plan.mode, 'new');
  assert.equal(plan.recover, false);
  assert.equal(await readFile(path.join(app, 'notes.txt'), 'utf8'), 'user notes');
  assert.equal(existsSync(path.join(data, 'installation.json')), false);
});

test('missing record is validated, recovered and repaired with existing data preserved', async (t) => {
  const f = await fixture(t, true);
  await rm(f.marker);
  const before = await inventory(f.data);
  const plan = await preflightInstallation(f);
  assert.equal(plan.mode, 'apply');
  assert.equal(plan.recover, true);
  assert.equal(existsSync(f.marker), false, 'preflight is read-only');
  let validated = false;
  await recoverInstallationRecord(f, {
    ...f.platform,
    validate: async (record) => {
      assert.equal(record.phase, 'configuring');
      assert.equal(record.app, f.app);
      assert.equal(existsSync(f.marker), false);
      validated = true;
    },
  });
  assert.equal(validated, true);
  const recovered = await json(f.marker);
  assert.equal(recovered.phase, 'configuring');
  await recoverInstallationRecord(f, f.platform);
  assert.deepEqual(await json(f.marker), recovered, 'repeat recovery must not rewrite record');
  const after = await inventory(f.data);
  delete after['installation.json'];
  assert.deepEqual(after, before);
  await repair(f, f.platform);
  assert.equal((await json(f.marker)).phase, 'installed');
  assert.equal(await readFile(path.join(f.data, 'config.json'), 'utf8'), 'preserved:config.json');
  assert.equal(
    await readFile(path.join(f.data, 'postgres/PG_VERSION'), 'utf8'),
    'preserved:postgres/PG_VERSION',
  );
});

test('record recovery refuses permission, ownership and concurrent maintenance without writing record', async (t) => {
  const f = await fixture(t, true);
  await rm(f.marker);
  for (const stage of ['authorize', 'validate', 'recordAccess']) {
    await assert.rejects(
      recoverInstallationRecord(f, {
        ...f.platform,
        [stage]: async () => {
          throw new Error('EXPECTED_DENIAL');
        },
      }),
      /EXPECTED_DENIAL/,
    );
    assert.equal(existsSync(f.marker), false);
  }
  const unlock = await lockInstallation(f.data);
  try {
    await assert.rejects(recoverInstallationRecord(f, f.platform), /REPAIR_ALREADY_RUNNING/);
  } finally {
    await unlock();
  }
  await writeFile(f.pending, '{"preserve":"pending"}');
  await assert.rejects(preflightInstallation(f), /INSTALLATION_RECOVERY_MAINTENANCE_REQUIRED/);
  assert.equal(await readFile(f.pending, 'utf8'), '{"preserve":"pending"}');
  assert.equal(existsSync(f.marker), false);
});

test('internal installations are refused before acquiring a lock, binding services or changing data', async (t) => {
  const f = await fixture(t);
  const retired = JSON.parse(await readFile('tests/fixtures/legacy-trust.json', 'utf8'));
  const file = path.join(f.app, 'public-keys.json');
  for (const legacyManifest of [true, false]) {
    const m = path.join(f.app, 'trust-manifest.json');
    if (legacyManifest) await writeFile(m, JSON.stringify(retired));
    else {
      await rm(m);
      await writeFile(file, JSON.stringify({ renamed: retired.keys[0].publicKey }));
    }
    const before = await inventory(f.data);
    await assert.rejects(preflightInstallation(f), /LEGACY_TRUST_REINSTALL_REQUIRED/);
    await assert.rejects(repair(f, f.platform), /LEGACY_TRUST_REINSTALL_REQUIRED/);
    await assert.rejects(upgrade(f, f.platform), /LEGACY_TRUST_REINSTALL_REQUIRED/);
    assert.deepEqual(await inventory(f.data), before);
    assert.equal(f.stops(), 0);
  }
});
