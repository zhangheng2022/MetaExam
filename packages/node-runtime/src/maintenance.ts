import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const maintenanceStopPath = '/api/v1/maintenance/stop';
export const maintenanceChallengePath = '/api/v1/maintenance/challenge';
export type LocalOperation = 'live' | 'status' | 'challenge' | 'stop';
const paths = {
  live: '/health/live',
  status: '/api/v1/system/status',
  challenge: maintenanceChallengePath,
  stop: maintenanceStopPath,
} as const;

export function loopbackUrl(port: unknown, operation: LocalOperation): string {
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('INVALID_LOCAL_PORT');
  if (!Object.hasOwn(paths, operation)) throw new Error('INVALID_LOCAL_OPERATION');
  return 'http://127.0.0.1:' + Number(port) + paths[operation];
}

export function maintenanceProof(token: string, nonce: string): string {
  if (!/^[a-f0-9]{64}$/.test(nonce)) throw new Error('INVALID_MAINTENANCE_CHALLENGE');
  return createHmac('sha256', token)
    .update(JSON.stringify([1, 'POST', maintenanceStopPath, nonce]))
    .digest('hex');
}

/** Process-local, one-use proofs. These are not login sessions. */
export class MaintenanceChallenges {
  private readonly pending = new Map<string, number>();
  constructor(private readonly now: () => number = () => performance.now()) {}
  issue(): string {
    const now = this.now();
    for (const [key, expires] of this.pending) if (expires <= now) this.pending.delete(key);
    if (this.pending.size >= 64) throw new Error('MAINTENANCE_CHALLENGE_LIMIT');
    const nonce = randomBytes(32).toString('hex');
    this.pending.set(nonce, now + 30_000);
    return nonce;
  }
  verify(authorization: string | undefined, token: string): boolean {
    const match = /^MetaExam-HMAC ([a-f0-9]{64}):([a-f0-9]{64})$/.exec(authorization ?? '');
    if (!match) return false;
    const nonce = match[1]!;
    const expires = this.pending.get(nonce);
    if (expires === undefined) return false;
    if (expires <= this.now()) {
      this.pending.delete(nonce);
      return false;
    }
    if (
      !timingSafeEqual(
        Buffer.from(match[2]!, 'hex'),
        Buffer.from(maintenanceProof(token, nonce), 'hex'),
      )
    )
      return false;
    this.pending.delete(nonce);
    return true;
  }
}

export async function stopLocalApi(port: number, token: string): Promise<void> {
  const response = await fetch(loopbackUrl(port, 'challenge'), {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('STOP_CHALLENGE_FAILED');
  const body: unknown = await response.json();
  if (!body || typeof body !== 'object' || !('nonce' in body) || typeof body.nonce !== 'string')
    throw new Error('INVALID_MAINTENANCE_CHALLENGE');
  const proof = maintenanceProof(token, body.nonce);
  const stopped = await fetch(loopbackUrl(port, 'stop'), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: { authorization: 'MetaExam-HMAC ' + body.nonce + ':' + proof },
  });
  if (!stopped.ok) throw new Error('STOP_FAILED');
}
