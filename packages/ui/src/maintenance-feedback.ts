// Electron wraps rejected IPC messages. Match only the known busy code and
// never render the underlying exception, which can contain private details.
export const maintenanceBusyMessage = '已有维护操作正在执行，请等待完成。';
export function isMaintenanceBusy(error: unknown) {
  return error instanceof Error && /\bOPERATION_BUSY\b/.test(error.message);
}
