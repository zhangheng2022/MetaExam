let step = 'START';
const steps = new Set([
  'START',
  'VALIDATE',
  'PORTS',
  'DATA_PERMISSIONS',
  'SERVICES',
  'SERVICE_PERMISSIONS',
  'CONFIGURATION',
  'FIREWALL',
  'DATABASE_START',
  'DATABASE_READY',
  'INITIALIZATION_TOKEN',
  'HEALTH',
  'COMPLETE',
]);
export function setupStep(value) {
  if (!steps.has(value)) throw new Error('SETUP_STEP_INVALID');
  step = value;
}
export function setupFailure(error) {
  const message = error instanceof Error ? error.message : '';
  const named = /^([A-Z][A-Z_]+)(?::|$)/.exec(message)?.[1];
  return {
    step,
    code: named ?? 'SETUP_FAILED',
    exit: Number.isInteger(error?.status) ? error.status : 1,
  };
}
