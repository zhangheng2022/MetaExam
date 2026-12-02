// @ts-check
import { createOrdinaryFile } from '../../packages/node-runtime/dist/index.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:net';

// An explicitly owned, disposable cluster. Never reuse or repair development data.
const root = path.resolve(import.meta.dirname, '../..');
const home = path.join(root, '.local', 'test-cluster');
const data = path.join(home, 'postgres');
const configFile = path.join(home, 'config.json');
const bin = path.join(root, '.tools', 'pgsql', 'bin');
/** @param {string} name @param {string[]} args */
const pg = (name, args) =>
  execFileSync(path.join(bin, name + '.exe'), args, {
    windowsHide: true,
    stdio: 'ignore',
    timeout: 60_000,
  });
const running = () =>
  spawnSync(path.join(bin, 'pg_ctl.exe'), ['-D', data, 'status'], {
    windowsHide: true,
    stdio: 'ignore',
  }).status === 0;
if (process.argv[2] === 'stop') {
  if (running()) pg('pg_ctl', ['-D', data, 'stop', '-m', 'fast', '-w']);
  console.log('Disposable test PostgreSQL stopped');
} else {
  mkdirSync(home, { recursive: true });
  execFileSync(
    'icacls.exe',
    [
      home,
      '/inheritance:r',
      '/grant:r',
      process.env.USERDOMAIN + '\\' + process.env.USERNAME + ':(OI)(CI)F',
      'SYSTEM:(OI)(CI)F',
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
  if (!existsSync(configFile)) {
    if (existsSync(data)) throw new Error('TEST_CLUSTER_OWNERSHIP_MISSING');
    const port = await new Promise((resolve, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          server.close();
          reject(new Error('TEST_PORT_UNAVAILABLE'));
          return;
        }
        server.close((error) => (error ? reject(error) : resolve(address.port)));
      });
    });
    const config = {
      home,
      database: {
        host: '127.0.0.1',
        port,
        database: 'postgres',
        user: 'metaexam_test_owner',
        password: randomBytes(32).toString('base64url'),
      },
      api: {
        host: '127.0.0.1',
        port: 3000,
        webDir: path.join(root, 'apps/web/dist'),
        managementToken: randomBytes(32).toString('hex'),
      },
      trustFile: path.join(home, 'public-keys.json'),
      production: false,
      leaseSeconds: 5,
    };
    createOrdinaryFile(configFile, JSON.stringify(config));
    writeFileSync(config.trustFile, '{}', { flag: 'wx' });
    const passwordFile = path.join(home, 'init-password');
    writeFileSync(passwordFile, config.database.password, { flag: 'wx', mode: 0o600 });
    try {
      pg('initdb', [
        '-D',
        data,
        '-U',
        config.database.user,
        '--encoding=UTF8',
        '--locale=C',
        '--auth=scram-sha-256',
        '--pwfile=' + passwordFile,
      ]);
    } finally {
      unlinkSync(passwordFile);
    }
  }
  if (!existsSync(path.join(data, 'PG_VERSION')))
    throw new Error('TEST_CLUSTER_INITIALIZATION_INCOMPLETE');
  const config = JSON.parse(readFileSync(configFile, 'utf8'));
  if (!running())
    pg('pg_ctl', [
      '-D',
      data,
      '-l',
      path.join(home, 'postgres.log'),
      '-o',
      '-h 127.0.0.1 -p ' + config.database.port,
      '-w',
      'start',
    ]);
  console.log(
    'Disposable test PostgreSQL ready; set METAEXAM_CONFIG to .local/test-cluster/config.json',
  );
}
