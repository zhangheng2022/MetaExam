import { useState } from 'react';
import { ProductBrand } from './brand';
import { Button, Card, Input, Space, Typography, Alert } from 'antd';
import type { PermanentIssuerBridge } from '@metaexam/contracts';
const errors: Record<string, string> = {
  KEY_MISSING: '请将配套的 signing-key.json 放在签发器旁，然后重试。',
  INVALID_SIGNING_KEY: '签名密钥无效，请恢复配套的密钥文件。',
  BAD_MACHINE_CODE: '机器码不完整或校验失败，请重新复制。',
};
export function IssuerApp({ bridge }: { bridge: PermanentIssuerBridge }) {
  const [machine, setMachine] = useState(''),
    [result, setResult] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [copied, setCopied] = useState(false);
  async function sign() {
    setBusy(true);
    setError('');
    setCopied(false);
    setResult('');
    try {
      const r = await bridge.sign(machine);
      if ('code' in r) setResult(r.code);
      else setError(errors[r.error] ?? '未能签发，请重试。');
    } catch {
      setError('签发器通信失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title={<ProductBrand />}>
      <Typography.Title level={4}>永久激活码签发器</Typography.Title>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Typography.Text>服务器机器码</Typography.Text>
        <Input.TextArea
          aria-label="服务器机器码"
          rows={3}
          maxLength={2048}
          disabled={busy}
          value={machine}
          onChange={(e) => {
            setMachine(e.target.value);
            setResult('');
            setError('');
            setCopied(false);
          }}
        />
        <Button
          type="primary"
          disabled={!machine.trim()}
          loading={busy}
          onClick={() => void sign()}
        >
          生成激活码
        </Button>
        {error && <Alert type="error" title={error} />}
        {result && (
          <>
            <Typography.Text>永久激活码</Typography.Text>
            <Input.TextArea aria-label="永久激活码" readOnly value={result} />
            <Button
              onClick={async () => {
                try {
                  setCopied(await bridge.copy(result));
                } catch {
                  setError('复制失败，请选择激活码手动复制。');
                }
              }}
            >
              {copied ? '已复制' : '复制激活码'}
            </Button>
          </>
        )}
      </Space>
    </Card>
  );
}
