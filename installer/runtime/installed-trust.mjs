import path from 'node:path';
import { createHash, createPublicKey } from 'node:crypto';
import { readOrdinaryFile, isRetiredLicenseKey } from './safe-files.mjs';

export function assertInstalledTrust(app) {
  let manifest;
  try {
    manifest = JSON.parse(
      readOrdinaryFile(path.join(app, 'trust-manifest.json'), 65536).toString('utf8'),
    );
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('INSTALLATION_TRUST_INVALID', { cause: error });
  }
  if (manifest?.environment === 'test') throw new Error('LEGACY_TRUST_REINSTALL_REQUIRED');
  if (manifest !== undefined && manifest?.environment !== 'production')
    throw new Error('INSTALLATION_TRUST_INVALID');
  let keys;
  try {
    keys = JSON.parse(readOrdinaryFile(path.join(app, 'public-keys.json'), 65536).toString('utf8'));
  } catch (error) {
    throw new Error('INSTALLATION_TRUST_INVALID', { cause: error });
  }
  if (!keys || typeof keys !== 'object' || Array.isArray(keys) || !Object.keys(keys).length)
    throw new Error('INSTALLATION_TRUST_INVALID');
  for (const [kid, pem] of Object.entries(keys)) {
    if (isRetiredLicenseKey(kid, '')) throw new Error('LEGACY_TRUST_REINSTALL_REQUIRED');
    if (typeof pem !== 'string' || !pem.startsWith('-----BEGIN PUBLIC KEY-----'))
      throw new Error('INSTALLATION_TRUST_INVALID');
    let key;
    try {
      key = createPublicKey(pem);
    } catch (error) {
      throw new Error('INSTALLATION_TRUST_INVALID', { cause: error });
    }
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('INSTALLATION_TRUST_INVALID');
    const fingerprint = createHash('sha256')
      .update(key.export({ format: 'der', type: 'spki' }))
      .digest('hex');
    if (isRetiredLicenseKey(kid, fingerprint)) throw new Error('LEGACY_TRUST_REINSTALL_REQUIRED');
  }
}
