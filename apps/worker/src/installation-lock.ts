import { createRequire } from 'node:module';
import path from 'node:path';

export async function installationLock(home: string) {
  const root = process.env.METAEXAM_INSTALL_ROOT;
  const module = createRequire(__filename)(
    root
      ? path.join(root, 'maintenance/operation-lock.mjs')
      : path.resolve(__dirname, '../../../installer/runtime/operation-lock.mjs'),
  ) as { lockInstallation(data: string, parentToken?: string): Promise<() => Promise<void>> };
  return module.lockInstallation(
    root ? path.dirname(home) : home,
    process.env.METAEXAM_PARENT_LOCK_TOKEN,
  );
}
