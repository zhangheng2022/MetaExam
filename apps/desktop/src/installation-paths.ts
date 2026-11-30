import { existsSync } from 'node:fs';
import path from 'node:path';

export function installedDataDirectory(root: string): string {
  const local = path.join(root, 'data');
  // Directory traversal and the public config are readable without elevation;
  // private configuration is still read only by authorized maintenance code.
  if (existsSync(path.join(local, 'installation.json'))) return local;
  return path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'MetaExam');
}

export function installedConfigPath(root: string, publicOnly = false): string {
  return (
    process.env.METAEXAM_CONFIG ??
    path.join(installedDataDirectory(root), publicOnly ? 'public-config.json' : 'config.json')
  );
}
