import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serviceExists, uninstallServices } from '../../installer/runtime/uninstall-services.mjs';
import { validInstallationLayout } from '../../installer/runtime/installation-layout.mjs';
import path from 'node:path';

test('SCM absence is distinct from denied, unavailable or interrupted queries', async () => {
  assert.equal(serviceExists({ status: 0 }), true);
  assert.equal(serviceExists({ status: 1060 }), false);
  for (const result of [
    { status: 5 },
    { status: 1722 },
    { status: null },
    { error: new Error('SPAWN_FAILED') },
  ]) {
    const events = [];
    await assert.rejects(
      uninstallServices({
        exists: (id) => (id === 'MetaExam.Api' ? serviceExists(result) : true),
        disable: (id) => events.push(id),
        stopAndWait: (id) => events.push(id),
        remove: (id) => events.push(id),
      }),
      result.error ?? /SERVICE_QUERY_FAILED/,
    );
    assert.deepEqual(events, []);
  }
});

for (const failed of [undefined, 'MetaExam.Worker', 'MetaExam.Api', 'MetaExam.Postgres']) {
  test('uninstall disables recovery before stopping; failure=' + failed, async () => {
    const events = [];
    const operation = uninstallServices({
      exists: async () => true,
      disable: async (id) => events.push('disable:' + id),
      stopAndWait: async (id) => {
        events.push('stop:' + id);
        if (failed === id) throw new Error('STOP_FAILED');
      },
      remove: async (id) => events.push('remove:' + id),
    });
    if (failed) await assert.rejects(operation, /STOP_FAILED/);
    else await operation;
    const ids = ['MetaExam.Worker', 'MetaExam.Api', 'MetaExam.Postgres'];
    assert.deepEqual(
      events.slice(0, 3),
      ids.map((id) => 'disable:' + id),
    );
    if (failed)
      assert.equal(
        events.some((event) => event.startsWith('remove:')),
        false,
      );
    else
      assert.deepEqual(
        events,
        ['disable', 'stop', 'remove'].flatMap((step) => ids.map((id) => step + ':' + id)),
      );
  });
}
test('uninstall tolerates missing service registrations', async () => {
  const events = [];
  await uninstallServices({
    exists: async (id) => id === 'MetaExam.Postgres',
    disable: async (id) => events.push(id),
    stopAndWait: async (id) => events.push(id),
    remove: async (id) => events.push(id),
  });
  assert.deepEqual(events, Array(3).fill('MetaExam.Postgres'));
});
test('only the dedicated data child or separated legacy data is accepted', () => {
  const app = path.resolve('artifacts/layout/app'),
    source = path.resolve('artifacts/layout/source');
  assert.equal(validInstallationLayout(app, path.join(app, 'data'), source), true);
  assert.equal(validInstallationLayout(app, path.resolve('artifacts/layout/legacy'), source), true);
  for (const data of [
    app,
    path.dirname(app),
    path.join(app, 'server'),
    source,
    path.join(source, 'data'),
  ])
    assert.equal(validInstallationLayout(app, data, source), false);
});
