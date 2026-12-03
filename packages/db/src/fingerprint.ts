import { machineCode, type DeviceMode } from '@metaexam/domain';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import path from 'node:path';

const run = promisify(execFile);
async function hardware() {
  if (process.platform !== 'win32') throw new Error('WINDOWS_REQUIRED_FOR_DEVICE_BINDING');
  const script =
    "$ErrorActionPreference='Stop'; $a=''; $b=''; try {$a=(Get-CimInstance Win32_ComputerSystemProduct).UUID} catch {}; try {$b=(Get-CimInstance Win32_BaseBoard).SerialNumber} catch {}; @{uuid=$a;board=$b;guid=(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Cryptography').MachineGuid}|ConvertTo-Json -Compress";
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
    maxBuffer: 65536,
  }).then(({ stdout }) => JSON.parse(stdout) as Record<string, string>);
}
export function createFingerprintReader(collect: () => Promise<Record<string, string>>) {
  const read = shareRead(collect);
  return async (installationId: string): Promise<{ hash: string; mode: string }> => {
    const v = await read();
    const clean = (s?: string) => (s ?? '').trim().toUpperCase();
    const valid = (s: string) =>
      s.length > 3 && !/DEFAULT|UNKNOWN|TO BE FILLED|NOT SPECIFIED|^0+(-0+)*$|^F+(-F+)*$/.test(s);
    const a = clean(v.uuid),
      b = clean(v.board),
      g = clean(v.guid);
    const mode = valid(a) && valid(b) ? 'smbios' : 'machine-guid';
    if (mode === 'machine-guid' && !valid(g)) throw new Error('NO_STABLE_DEVICE_ID');
    return {
      mode,
      hash: createHash('sha256')
        .update(JSON.stringify([1, installationId, mode, mode === 'smbios' ? [a, b] : [g]]))
        .digest('hex'),
    };
  };
}
export const fingerprint = createFingerprintReader(hardware);

function shareRead(collect: () => Promise<Record<string, string>>) {
  let collecting: Promise<Record<string, string>> | undefined;
  // Share only an in-flight hardware read, never a completed result or license decision.
  return async () => {
    if (!collecting) {
      collecting = Promise.resolve().then(collect);
      void collecting
        .finally(() => {
          collecting = undefined;
        })
        .catch(() => {});
    }
    return collecting;
  };
}

async function collectActivationDevice(mode?: DeviceMode) {
  if (process.platform !== 'win32') throw new Error('DEVICE_UNAVAILABLE');
  if (mode === 'machine-guid') {
    const reg = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
    const { stdout } = await run(
      reg,
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
      { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 65536 },
    );
    const guid = /^[ \t]*MachineGuid[ \t]+REG_SZ[ \t]+([0-9a-f-]+)[ \t]*\r?$/im.exec(stdout)?.[1];
    if (!guid) throw new Error('DEVICE_UNAVAILABLE');
    return { guid };
  }
  const commands = [
    "$ErrorActionPreference='Stop'",
    '$device=@{}',
    'try { $device.uuid=(Get-CimInstance Win32_ComputerSystemProduct).UUID } catch {}',
    'try { $device.board=(Get-CimInstance Win32_BaseBoard).SerialNumber } catch {}',
  ];
  if (mode !== 'smbios') {
    commands.push(
      "try { $device.guid=(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Cryptography').MachineGuid } catch {}",
    );
  }
  commands.push('$device | ConvertTo-Json -Compress');
  const { stdout } = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', commands.join('; ')],
    { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 65536 },
  );
  return JSON.parse(stdout) as Record<string, string>;
}

function validGuid(value: string) {
  return (
    /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(value) && !/^[0-]+$|^[F-]+$/.test(value)
  );
}

export function createActivationDeviceReader(
  collect: (mode?: DeviceMode) => Promise<Record<string, string>>,
) {
  const readers = {
    preferred: shareRead(() => collect()),
    smbios: shareRead(() => collect('smbios')),
    'machine-guid': shareRead(() => collect('machine-guid')),
  };
  return async (required?: DeviceMode) => {
    try {
      const data = await readers[required ?? 'preferred']();
      const clean = (value?: string) => (value ?? '').trim().toUpperCase();
      const uuid = clean(data.uuid),
        board = clean(data.board),
        guid = clean(data.guid);
      const validBoard =
        board.length > 3 &&
        !/DEFAULT|UNKNOWN|TO BE FILLED|NOT SPECIFIED|SYSTEM SERIAL NUMBER|BASE BOARD SERIAL NUMBER|^NONE$|^0+(-0+)*$|^F+(-F+)*$/.test(
          board,
        );
      const hasSmbios = validGuid(uuid) && validBoard;
      const mode = required ?? (hasSmbios ? 'smbios' : 'machine-guid');
      if (mode === 'smbios' ? !hasSmbios : !validGuid(guid)) throw new Error('DEVICE_UNAVAILABLE');
      return machineCode(mode, mode === 'smbios' ? [uuid, board] : [guid]);
    } catch {
      throw new Error('DEVICE_UNAVAILABLE');
    }
  };
}
export const activationDevice = createActivationDeviceReader(collectActivationDevice);
