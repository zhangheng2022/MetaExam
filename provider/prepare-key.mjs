import { generateKeyPairSync, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
export function prepareKey(directory, version) {
  mkdirSync(directory, { mode: 0o700 });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const fingerprint = createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest('hex');
  const kid = 'key-' + fingerprint.slice(0, 16);
  const save = (name, data) =>
    writeFileSync(path.join(directory, name), JSON.stringify(data, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
  save('signing-key.json', {
    kid,
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  });
  save('production-trust.json', {
    schemaVersion: 1,
    product: 'MetaExam',
    environment: 'production',
    version,
    keys: [{ kid, fingerprint, publicKey: publicKey.export({ type: 'spki', format: 'pem' }) }],
  });
}
if (import.meta.main) {
  const output = process.argv[2];
  if (!output || process.argv.length !== 3) throw new Error('请指定尚不存在的离线密钥目录');
  prepareKey(
    path.resolve(output),
    JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version,
  );
}
