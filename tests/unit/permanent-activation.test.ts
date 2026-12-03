import { test, expect, vi } from 'vitest';
import { createHash, createPrivateKey, generateKeyPairSync } from 'node:crypto';
import {
  machineCode,
  parseMachineCode,
  signActivation,
  verifyActivation,
} from '../../packages/domain/src/activation';
import { createActivationDeviceReader } from '../../packages/db/src/fingerprint';
test('永久激活绑定规范机器码，接受换行且拒绝篡改、错钥和其他设备', () => {
  const keys = generateKeyPairSync('ed25519'),
    machine = machineCode('smbios', ['A', 'B']),
    other = machineCode('machine-guid', ['C']);
  const code = signActivation(machine, 'key', keys.privateKey),
    trust = new Map([['key', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()]]);
  expect(signActivation(machine, 'key', keys.privateKey)).toBe(code);
  expect(verifyActivation(code.slice(0, 16) + '\r\n' + code.slice(16), trust, machine)).toBe(code);
  expect(() => verifyActivation(code, new Map(), machine)).toThrow('UNKNOWN_KEY');
  const clock = vi.spyOn(Date, 'now');
  try {
    for (const date of [0, 4102444800000]) {
      clock.mockReturnValue(date);
      expect(verifyActivation(code, trust, machine)).toBe(code);
    }
  } finally {
    clock.mockRestore();
  }
  const wrong = generateKeyPairSync('ed25519')
    .publicKey.export({ type: 'spki', format: 'pem' })
    .toString();
  expect(() => verifyActivation(code, new Map([['key', wrong]]), machine)).toThrow('BAD_SIGNATURE');
  expect(() => verifyActivation(code.slice(0, -1), trust, machine)).toThrow();
  expect(() => verifyActivation(code, trust, other)).toThrow('WRONG_DEVICE');
  expect(() => parseMachineCode(machine.slice(0, -1))).toThrow();
});
test('签发拒绝不合规的密钥与过长机器码', () => {
  const machine = machineCode('machine-guid', ['DEVICE']);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  expect(() => signActivation(machine, 'key', publicKey)).toThrow('INVALID_SIGNING_KEY');
  expect(() => signActivation(machine, 'key!', privateKey)).toThrow('INVALID_SIGNING_KEY');
  expect(() => parseMachineCode(' '.repeat(2049) + machine)).toThrow('BAD_FORMAT');
});
test('按签发模式读取设备，硬件暂不可用时可重试', async () => {
  const hw = {
    uuid: 'af3fc8ff-d081-453e-af69-384a82428bc7',
    board: 'BOARD-123',
    guid: '3fff7a82-1238-42cc-974c-043c4f586879',
  };
  const collect = vi.fn(async (_mode?: 'smbios' | 'machine-guid') => hw);
  const read = createActivationDeviceReader(collect);
  const code = await read();
  hw.board = 'UNKNOWN';
  await expect(read('smbios')).rejects.toThrow('DEVICE_UNAVAILABLE');
  const fallback = await read();
  hw.board = 'BOARD-123';
  expect(await read('machine-guid')).toBe(fallback);
  expect(collect).toHaveBeenLastCalledWith('machine-guid');
  expect(await read()).toBe(code);
  hw.board = 'System Serial Number';
  expect(await read()).toBe(fallback);
  hw.board = 'BOARD-123';
  hw.uuid = 'wrong-guid';
  expect(await read()).toBe(fallback);
  hw.guid = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
  await expect(read()).rejects.toThrow('DEVICE_UNAVAILABLE');
});

test('协议 V1 固定公开样例保持签名字节兼容', () => {
  const seed = createHash('sha256').update('MetaExam public protocol test vector 1').digest();
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const machine = machineCode('smbios', ['FIXTURE-UUID', 'FIXTURE-BOARD']);
  expect(machine).toBe(
    'ME1.smbios.f26ae423f09d8ba12caf6d1451edd5518372fb24fd04ec1ce97ce6f0ba90fccd.ba4091ee',
  );
  expect(signActivation(machine, 'protocol-test', key)).toBe(
    'MetaExam-A1.protocol-test.' +
      machine +
      '.cMrDhITjvMQ5duZojynshTXH8mWZnqVysTeUT4aFUgzYalJ8IvuqT6IRV4hWwQzt7eLsze5-u5bxy08kBFZ6Cg',
  );
});
