import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const cli = path.resolve('.tools/pnpm/node_modules/pnpm/bin/pnpm.cjs');
const url = JSON.parse(await readFile('package.json', 'utf8')).devDependencies.xlsx;
const lock = await readFile('pnpm-lock.yaml', 'utf8');
const start = lock.indexOf('  xlsx@' + url + ':');
assert.notEqual(start, -1);
const resolution = lock.slice(start).split(/\r?\n\s*\r?\n/)[0];
const integrity = resolution.match(/integrity:\s*(sha512-[\w+/]{86}==)/)?.[1];
assert.ok(integrity, 'SheetJS requires SHA-512 in its tarball resolution');
const dir = await mkdtemp(path.join(tmpdir(), 'MetaExam-lock-'));
const server = createServer();
try {
  await mkdir(path.join(dir, 'package'));
  await writeFile(
    path.join(dir, 'package/package.json'),
    JSON.stringify({ name: 'xlsx', version: '0.20.3' }),
  );
  await execute('tar.exe', ['-czf', 'fixture.tgz', 'package'], { cwd: dir, windowsHide: true });
  const contents = await readFile(path.join(dir, 'fixture.tgz'));
  server.on('request', (_, res) => res.end(contents));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const local = 'http://127.0.0.1:' + server.address().port + '/fixture.tgz';
  await writeFile(
    path.join(dir, 'package.json'),
    JSON.stringify({ private: true, dependencies: { xlsx: local } }),
  );
  const header = lock.slice(0, lock.indexOf('importers:'));
  const fixture =
    header +
    [
      'importers:',
      '  .:',
      '    dependencies:',
      '      xlsx:',
      '        specifier: ' + local,
      '        version: ' + local,
      '',
      'packages:',
      resolution.replaceAll(url, local),
      '',
      'snapshots:',
      '  xlsx@' + local + ': {}',
      '',
    ].join('\n');
  await writeFile(path.join(dir, 'pnpm-lock.yaml'), fixture);
  await assert.rejects(
    execute(
      process.execPath,
      [
        cli,
        'install',
        '--frozen-lockfile',
        '--ignore-scripts',
        '--fetch-retries=0',
        '--store-dir',
        path.join(dir, 'store'),
      ],
      { cwd: dir, windowsHide: true, timeout: 30000 },
    ),
    (error) => /ERR_PNPM_TARBALL_INTEGRITY/.test(error.stdout + error.stderr),
  );
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
