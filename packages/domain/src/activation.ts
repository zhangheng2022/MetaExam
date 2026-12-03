import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';

export type DeviceMode = 'smbios' | 'machine-guid';

function clean(text: string) {
  if (typeof text !== 'string' || text.length > 2048) throw new Error('BAD_FORMAT');
  return text.trim().replace(/[\r\n]/g, '');
}
function checksum(body: string) {
  return createHash('sha256').update(body).digest('hex').slice(0, 8);
}
export function machineCode(mode: DeviceMode, identifiers: string[]) {
  const hash = createHash('sha256')
    .update(JSON.stringify(['MetaExam-machine', 1, mode, ...identifiers]))
    .digest('hex');
  const body = 'ME1.' + mode + '.' + hash;
  return body + '.' + checksum(body);
}
export function parseMachineCode(text: string) {
  const code = clean(text);
  const match = /^ME1\.(smbios|machine-guid)\.([a-f0-9]{64})\.([a-f0-9]{8})$/.exec(code);
  if (!match || checksum(code.slice(0, -9)) !== match[3]) throw new Error('BAD_MACHINE_CODE');
  return { code, mode: match[1] as DeviceMode };
}
export function signActivation(input: string, kid: string, key: KeyObject) {
  if (
    key.type !== 'private' ||
    key.asymmetricKeyType !== 'ed25519' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(kid)
  )
    throw new Error('INVALID_SIGNING_KEY');
  const body = ['MetaExam-A1', kid, parseMachineCode(input).code].join('.');
  return body + '.' + sign(null, Buffer.from(body), key).toString('base64url');
}
export function readActivation(input: string) {
  const code = clean(input);
  const fields = code.split('.');
  if (
    fields.length !== 7 ||
    fields[0] !== 'MetaExam-A1' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(fields[1]!) ||
    !/^[A-Za-z0-9_-]{86}$/.test(fields[6]!)
  )
    throw new Error('BAD_FORMAT');
  const machine = parseMachineCode(fields.slice(2, 6).join('.'));
  return {
    code,
    machine,
    kid: fields[1]!,
    signature: fields[6]!,
    body: fields.slice(0, 6).join('.'),
  };
}
export function verifyActivation(input: string, keys: ReadonlyMap<string, string>, device: string) {
  const activation = readActivation(input);
  const pem = keys.get(activation.kid);
  if (!pem) throw new Error('UNKNOWN_KEY');
  const signature = Buffer.from(activation.signature, 'base64url');
  const key = createPublicKey(pem);
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    signature.toString('base64url') !== activation.signature ||
    !verify(null, Buffer.from(activation.body), key, signature)
  )
    throw new Error('BAD_SIGNATURE');
  if (activation.machine.code !== device) throw new Error('WRONG_DEVICE');
  return activation.code;
}
