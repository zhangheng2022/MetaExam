import { spawnSync } from 'node:child_process';

export function assertDatabasePathEncoding(paths) {
  if (paths.some((value) => !value.isWellFormed()))
    throw new Error('DATABASE_PATH_ENCODING_UNSUPPORTED');
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); $ErrorActionPreference='Stop'; try { $e=[Text.Encoding]::GetEncoding([Text.Encoding]::Default.CodePage,[Text.EncoderExceptionFallback]::new(),[Text.DecoderExceptionFallback]::new()); $paths=[Console]::In.ReadToEnd() | ConvertFrom-Json; foreach($p in $paths) { try { $null=$e.GetBytes($p) } catch { exit 1 } }; exit 0 } catch { exit 2 }",
    ],
    {
      input: JSON.stringify(paths),
      windowsHide: true,
      timeout: 30000,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  if (result.status === 1) throw new Error('DATABASE_PATH_ENCODING_UNSUPPORTED');
  if (result.error || result.status !== 0) throw new Error('DATABASE_PATH_ENCODING_CHECK_FAILED');
}
