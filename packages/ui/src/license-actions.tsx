import { isMaintenanceBusy, maintenanceBusyMessage } from './maintenance-feedback';
import { useState } from 'react';
import { Alert, Button, Input, Space } from 'antd';
import type { LicenseManagerBridge } from '@metaexam/contracts';
const messages: Record<string, string> = {
  DEVICE_UNAVAILABLE: '暂时无法读取设备信息，请重试。',
  ADMINISTRATOR_REQUIRED: '请以管理员身份启动管理器。',
  WRONG_DEVICE: '激活码与本服务器不匹配。',
  UNKNOWN_KEY: '签发密钥与本安装不匹配，请联系供应方。',
  BAD_SIGNATURE: '激活码校验失败，请重新复制。',
  BAD_FORMAT: '激活码格式错误。',
  BAD_MACHINE_CODE: '激活码中的机器码校验失败。',
};
export function LicenseActions({
  bridge,
  onImported,
}: {
  bridge: LicenseManagerBridge;
  onImported: () => Promise<void>;
}) {
  const [input, setInput] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [failed, setFailed] = useState(false);
  async function run(copy: boolean) {
    setBusy(true);
    setNotice('');
    try {
      const r = copy ? await bridge.copyMachineCode() : await bridge.activateMachine(input);
      if (r.status !== 'success') throw new Error(r.status === 'error' ? r.code : '');
      setFailed(false);
      setNotice(copy ? '机器码已复制' : '已永久激活');
      if (!copy) {
        setInput('');
        await onImported();
      }
    } catch (error) {
      setFailed(true);
      setNotice(
        isMaintenanceBusy(error)
          ? maintenanceBusyMessage
          : (messages[error instanceof Error ? error.message : ''] ??
              '操作未完成，请检查服务后重试。'),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Space orientation="vertical" style={{ width: '100%' }}>
      <Button disabled={busy} onClick={() => void run(true)}>
        复制机器码
      </Button>
      <Input.TextArea
        aria-label="激活码"
        placeholder="粘贴供应方返回的激活码"
        maxLength={2048}
        value={input}
        disabled={busy}
        onChange={(e) => setInput(e.target.value)}
      />
      <Button type="primary" disabled={!input.trim() || busy} onClick={() => void run(false)}>
        激活
      </Button>
      {notice && <Alert type={failed ? 'error' : 'success'} title={notice} />}
    </Space>
  );
}
