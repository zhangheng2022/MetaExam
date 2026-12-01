import { useState } from 'react';
import { Button, Form, Modal, Select } from '@metaexam/ui';
import { api } from '../api';
export function LifecycleButton({
  label,
  endpoint,
  body,
  done,
  description,
  disabled = false,
  method = 'POST',
}: {
  label: string;
  endpoint: string;
  body: object;
  done: () => void;
  description: string;
  disabled?: boolean;
  method?: 'POST' | 'DELETE' | 'PATCH';
}) {
  const [busy, setBusy] = useState(false),
    [modal, holder] = Modal.useModal();
  return (
    <>
      {holder}
      <Button
        type="link"
        danger={label.includes('删除')}
        disabled={disabled || busy}
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            if (
              await modal.confirm({
                title: label + '？',
                content: description,
                okText: label,
                cancelText: '取消',
                autoFocusButton: 'cancel',
              })
            ) {
              await api(endpoint, method, body);
              done();
            }
          } catch (e) {
            modal.error({ title: '操作未完成', content: (e as Error).message });
          } finally {
            setBusy(false);
          }
        }}
      >
        {label}
      </Button>
    </>
  );
}
export function LifecycleFilter({ trash = false }: { trash?: boolean }) {
  return (
    <Form.Item name={trash ? 'deleted' : 'archived'} label={trash ? '回收站' : '归档'}>
      <Select
        className="filter-select"
        placeholder={trash ? '正常记录' : '未归档'}
        options={[
          { value: 'false', label: trash ? '正常记录' : '未归档' },
          { value: 'true', label: trash ? '回收站' : '已归档' },
        ]}
      />
    </Form.Item>
  );
}
