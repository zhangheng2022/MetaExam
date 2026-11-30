import path from 'node:path';
import { lstatSync, readFileSync } from 'node:fs';

export function installedDataDirectory(root: string): string {
  // Only the v2 binding created by validated maintenance is authoritative.
  // Historical reinstall locators (v1) must never adopt retained data.
  try {
    const file = path.join(root, 'installation-location.json');
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 4096)
      return path.join(root, 'data');
    const binding: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (typeof binding === 'object' && binding !== null) {
      const b = binding as Record<string, unknown>;
      if (
        b.format === 2 &&
        b.product === 'MetaExam' &&
        typeof b.app === 'string' &&
        path.resolve(b.app).toLowerCase() === path.resolve(root).toLowerCase() &&
        typeof b.data === 'string' &&
        path.isAbsolute(b.data)
      ) {
        const relative = path.relative(path.resolve(root), path.resolve(b.data));
        if (
          relative === 'data' ||
          relative === '..' ||
          relative.startsWith('..' + path.sep) ||
          path.isAbsolute(relative)
        )
          return path.resolve(b.data);
      }
    }
  } catch {
    /* New installations and obsolete bindings use the local data directory. */
  }
  return path.join(root, 'data');
}

export function installedConfigPath(root: string, publicOnly = false): string {
  return (
    process.env.METAEXAM_CONFIG ??
    path.join(installedDataDirectory(root), publicOnly ? 'public-config.json' : 'config.json')
  );
}
