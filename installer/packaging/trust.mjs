import { createHash, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { isRetiredLicenseKey } from '../../packages/node-runtime/dist/license-trust.js';

export function validateTrust(manifest, version) {
  if (
    !manifest ||
    Object.keys(manifest).some(
      (field) => !['schemaVersion', 'product', 'environment', 'version', 'keys'].includes(field),
    ) ||
    manifest.schemaVersion !== 1 ||
    manifest.product !== 'MetaExam' ||
    manifest.environment !== 'production' ||
    manifest.version !== version ||
    !Array.isArray(manifest.keys) ||
    manifest.keys.length < 1 ||
    manifest.keys.length > 20
  )
    throw new Error('TRUST_MANIFEST_INVALID');
  const keys = Object.create(null),
    rows = [];
  for (const row of manifest.keys) {
    if (
      !row ||
      typeof row.kid !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(row.kid) ||
      Object.hasOwn(keys, row.kid) ||
      typeof row.publicKey !== 'string' ||
      Object.keys(row).some((field) => !['kid', 'fingerprint', 'publicKey'].includes(field))
    )
      throw new Error('TRUST_KEY_INVALID');
    const key = createPublicKey(row.publicKey);
    if (key.asymmetricKeyType !== 'ed25519' || !/^-----BEGIN PUBLIC KEY-----/.test(row.publicKey))
      throw new Error('TRUST_KEY_INVALID');
    const fingerprint = createHash('sha256')
      .update(key.export({ type: 'spki', format: 'der' }))
      .digest('hex');
    if (
      row.publicKey.replaceAll('\r\n', '\n').trim() !==
      key.export({ type: 'spki', format: 'pem' }).toString().trim()
    )
      throw new Error('TRUST_KEY_INVALID');
    if (isRetiredLicenseKey(row.kid, fingerprint)) throw new Error('TRUST_KEY_RETIRED');
    if (fingerprint !== row.fingerprint) throw new Error('TRUST_FINGERPRINT_MISMATCH');
    if (rows.some((entry) => entry.fingerprint === fingerprint))
      throw new Error('TRUST_KEY_INVALID');
    keys[row.kid] = row.publicKey;
    rows.push({ kid: row.kid, publicKey: row.publicKey, fingerprint });
  }
  return {
    keys,
    manifest: {
      schemaVersion: 1,
      product: 'MetaExam',
      environment: 'production',
      version,
      keys: rows,
    },
  };
}
export function loadBuildTrust(root, version) {
  const file = path.join(root, 'installer/packaging/production-trust.json');
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT')
      throw new Error(
        'PRODUCTION_TRUST_MANIFEST_REQUIRED: installer/packaging/production-trust.json',
        { cause: error },
      );
    throw error;
  }
  return validateTrust(JSON.parse(raw), version);
}
