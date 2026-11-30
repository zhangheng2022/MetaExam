import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const builder = createRequire(require.resolve('electron-builder'));
const dependencies = createRequire(builder.resolve('app-builder-lib'));
const { NtExecutable, NtExecutableResource } = dependencies('resedit');

export function verifyManagerExecutionLevel(file, expected = 'requireAdministrator') {
  const executable = NtExecutable.from(readFileSync(file), { ignoreCert: true });
  const manifests = NtExecutableResource.from(executable).entries.filter(
    (entry) => entry.type === 24 && entry.id === 1,
  );
  if (manifests.length !== 1) throw new Error('MANAGER_MANIFEST_MISSING');
  const manifest = Buffer.from(manifests[0].bin).toString('utf8');
  const levels = [
    ...manifest.matchAll(
      /<requestedExecutionLevel\b[^>]*\blevel\s*=\s*["']([^"']+)["'][^>]*\/?\s*>/g,
    ),
  ];
  if (levels.length !== 1 || levels[0][1] !== expected)
    throw new Error('MANAGER_EXECUTION_LEVEL_MISMATCH');
}
