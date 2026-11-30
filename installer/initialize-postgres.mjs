import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertDatabasePathEncoding } from './windows-paths.mjs';

// initdb embeds its share directory in SQL COPY statements without converting
// Windows' ANSI path encoding to UTF-8. Only public bootstrap input is staged;
// database files and credentials stay in the protected installation data tree.
export function initializePostgres(bin, data, passwordFile) {
  assertDatabasePathEncoding([bin, data, passwordFile]);
  const temporary = path.resolve(tmpdir());
  if (!/^[\x20-\x7e]+$/.test(temporary)) throw new Error('DATABASE_ASCII_TEMP_REQUIRED');
  const stage = mkdtempSync(path.join(temporary, 'MetaExam-initdb-'));
  if (path.dirname(stage) !== temporary || !path.basename(stage).startsWith('MetaExam-initdb-'))
    throw new Error('DATABASE_TEMP_PATH_INVALID');
  try {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference='Stop'; $p=[Console]::In.ReadToEnd(); $a=[Security.AccessControl.DirectorySecurity]::new(); $a.SetAccessRuleProtection($true,$false); foreach($sid in @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value,'S-1-5-18','S-1-5-32-544') | Select-Object -Unique) { $a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl','ContainerInherit,ObjectInherit','None','Allow')) }; [IO.Directory]::SetAccessControl($p,$a)",
      ],
      { input: stage, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: 30000 },
    );
    const share = path.join(stage, 'share');
    cpSync(path.resolve(bin, '../share'), share, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
    execFileSync(
      path.join(bin, 'initdb.exe'),
      [
        '-D',
        data,
        '-L',
        share,
        '-U',
        'metaexam_owner',
        '--encoding=UTF8',
        '--locale=C',
        '--auth=scram-sha-256',
        '--pwfile=' + passwordFile,
      ],
      { stdio: 'inherit', windowsHide: true, timeout: 120000 },
    );
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
