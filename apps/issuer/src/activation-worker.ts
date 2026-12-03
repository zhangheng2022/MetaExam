import { createPrivateKey, createPublicKey, createHash } from 'node:crypto';
import { readOrdinaryFile } from '@metaexam/node-runtime';
import { signActivation, parseMachineCode } from '@metaexam/domain';
import path from 'node:path';

async function main() {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const b = Buffer.from(chunk);
    size += b.length;
    if (size > 2048) throw new Error('BAD_MACHINE_CODE');
    chunks.push(b);
  }
  const machine = parseMachineCode(Buffer.concat(chunks).toString()).code;
  let raw;
  try {
    raw = readOrdinaryFile(path.resolve('signing-key.json'), 16384);
  } catch (error) {
    throw new Error(
      (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'KEY_MISSING' : 'INVALID_SIGNING_KEY',
      { cause: error },
    );
  }
  try {
    const data = JSON.parse(raw.toString());
    const key = createPrivateKey(data.privateKey);
    const fp = createHash('sha256')
      .update(createPublicKey(key).export({ format: 'der', type: 'spki' }))
      .digest('hex');
    if (data.kid !== 'key-' + fp.slice(0, 16)) throw new Error();
    process.stdout.write(signActivation(machine, data.kid, key));
  } catch {
    throw new Error('INVALID_SIGNING_KEY');
  }
}
void main().catch((error) => {
  console.error(
    ['KEY_MISSING', 'BAD_MACHINE_CODE', 'BAD_FORMAT'].includes(error.message)
      ? error.message
      : 'INVALID_SIGNING_KEY',
  );
  process.exitCode = 1;
});
