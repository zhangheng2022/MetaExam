import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { validateTrust, loadBuildTrust } from '../../installer/packaging/trust.mjs';
const pair = generateKeyPairSync('ed25519');
const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const fingerprint = createHash('sha256')
  .update(pair.publicKey.export({ type: 'spki', format: 'der' }))
  .digest('hex');
const manifest = {
  schemaVersion: 1,
  product: 'MetaExam',
  environment: 'production',
  version: '0.1.3',
  keys: [{ kid: 'production-isolated-test', publicKey, fingerprint }],
};
assert.throws(
  () =>
    validateTrust(
      {
        ...manifest,
        keys: [
          {
            ...manifest.keys[0],
            publicKey: publicKey + pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
          },
        ],
      },
      '0.1.3',
    ),
  /TRUST_KEY_INVALID/,
);
assert.equal(validateTrust(manifest, '0.1.3').manifest.keys[0].fingerprint, fingerprint);
const root = mkdtempSync(path.join(tmpdir(), 'metaexam-trust-'));
try {
  assert.throws(() => loadBuildTrust(root, manifest.version), /PRODUCTION_TRUST_MANIFEST_REQUIRED/);
  const directory = path.join(root, 'installer/packaging');
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'production-trust.json'), JSON.stringify(manifest));
  assert.deepEqual(loadBuildTrust(root, manifest.version).manifest, manifest);
} finally {
  rmSync(root, { recursive: true, force: true });
}
const retired = JSON.parse(readFileSync('tests/fixtures/legacy-trust.json', 'utf8')).keys[0];
assert.throws(
  () => validateTrust({ ...manifest, keys: [{ ...retired, kid: 'renamed' }] }, manifest.version),
  /TRUST_KEY_RETIRED/,
);
assert.throws(
  () => validateTrust({ ...manifest, environment: 'test' }, '0.1.3'),
  /TRUST_MANIFEST_INVALID/,
);
assert.throws(() => validateTrust(manifest, '0.1.2'), /TRUST_MANIFEST_INVALID/);
assert.throws(
  () =>
    validateTrust({ ...manifest, keys: [{ ...manifest.keys[0], kid: 'internal-test' }] }, '0.1.3'),
  /TRUST_KEY_RETIRED/,
);
assert.throws(
  () =>
    validateTrust(
      { ...manifest, keys: [{ ...manifest.keys[0], fingerprint: '0'.repeat(64) }] },
      '0.1.3',
    ),
  /TRUST_FINGERPRINT_MISMATCH/,
);
assert.throws(
  () => validateTrust({ ...manifest, keys: [manifest.keys[0], manifest.keys[0]] }, '0.1.3'),
  /TRUST_KEY_INVALID/,
);
console.log(
  'PASS production trust and rejection of retired keys, key types/fingerprints, duplicate rejection and no production fallback',
);
