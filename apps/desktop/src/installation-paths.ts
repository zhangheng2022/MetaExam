import path from 'node:path';

export function installedDataDirectory(root: string): string {
  return path.join(root, 'data');
}

export function installedConfigPath(root: string, publicOnly = false): string {
  return (
    process.env.METAEXAM_CONFIG ??
    path.join(installedDataDirectory(root), publicOnly ? 'public-config.json' : 'config.json')
  );
}
