import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export function installedDataDirectory(root: string): string {
  const locator = path.join(root, 'installation-location.json');
  if (existsSync(locator)) {
    const binding = JSON.parse(readFileSync(locator, 'utf8')) as {
      format?: number;
      app?: string;
      data?: string;
    };
    if (
      binding.format !== 1 ||
      typeof binding.app !== 'string' ||
      typeof binding.data !== 'string' ||
      !path.isAbsolute(binding.data) ||
      path.resolve(binding.app).toLowerCase() !== path.resolve(root).toLowerCase()
    )
      throw new Error('INSTALLATION_LOCATION_INVALID');
    // A public location hint only. Privileged maintenance independently validates
    // the protected installation record before reading credentials or controlling services.
    return binding.data;
  }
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
