import { useEffect, useState } from 'react';
import { Alert, Button, Descriptions, Modal, Space, Typography } from 'antd';
import type {
  BackupBridge,
  BackupInfo,
  BackupResult,
  BackupStep,
  BackupPreflight,
} from '@metaexam/contracts';
import { isMaintenanceBusy, maintenanceBusyMessage } from './maintenance-feedback';
const messages: Record<string, string> = {
  BACKUP_COMPLETE_SERVICE_FAILED:
    '备份已完成，但业务服务恢复或健康检查失败。请恢复中断维护，不要重复创建备份。',
  RESTORE_COMPLETE_SERVICE_FAILED:
    '数据恢复已完成，但业务服务恢复或健康检查失败。请恢复中断维护，不要重复恢复备份。',
  BACKUP_SERVICE_RECOVERY_REQUIRED: '维护未完成，服务未能恢复原状态。请恢复中断维护。',
  SERVICE_STATE_UNKNOWN: '服务状态未知，未开始维护。请检查服务状态后重试。',
  SERVICE_OWNERSHIP: '服务不属于当前安装，未开始维护。',
  DATABASE_UNAVAILABLE: '数据库未就绪，未开始维护。PostgreSQL 必须保持运行。',
  ADMINISTRATOR_REQUIRED: '请从系统托盘退出管理器，再以管理员身份运行。',
  SERVICES_RUNNING: '请先停止考试服务、后台任务及其他维护命令，再重试。数据库需保持运行。',
  EXAMS_ACTIVE: '当前有进行中的考试，结束后才能备份或恢复。',
  BACKUP_UNTRUSTED: '无法验证备份来源。请选择本机创建的完整备份。',
  BACKUP_KEY_INVALID: '本机备份密钥损坏或无法读取。请联系管理员核对原密钥。',
  BACKUP_CHANGED: '备份内容已变化或损坏，请重新选择完整备份。',
  BACKUP_INCOMPATIBLE: '备份与当前程序或数据库版本不兼容。',
  BACKUP_WRONG_INSTANCE: '备份不属于当前安装实例。',
  BACKUP_WRONG_DEVICE: '备份不属于当前设备。',
  BACKUP_SPACE_REQUIRED: '可用空间不足，请清理备份位置或数据磁盘后重试。',
  BACKUP_ATTACHMENT_MISSING: '备份附件缺失或校验失败。',
  BACKUP_INITIALIZATION_ROLLBACK: '不能恢复到管理员尚未初始化的备份。',
  BACKUP_UNSAFE_PATH: '请选择普通本地文件夹，不支持链接目录或文件。',
  PREVIEW_EXPIRED: '恢复预览已过期，请重新选择备份。',
  OPERATION_BUSY: maintenanceBusyMessage,
  MAINTENANCE_REQUIRED: '上次维护未完成，请先回退中断的维护。',
  RESTORE_RECOVERY_REQUIRED: '恢复中断，服务已被阻止启动。请回退中断的维护。',
  RESTORE_RESULT_UNKNOWN: '暂时无法确认恢复结果。请回退中断的维护并检查服务状态。',
};
export function BackupActions({ bridge }: { bridge: BackupBridge }) {
  const [creating, setCreating] = useState<BackupPreflight | null>(null);
  const [step, setStep] = useState<BackupStep>();
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [preview, setPreview] = useState<(BackupInfo & { previewId: string }) | null>(null);
  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    message: string;
    recovery?: boolean;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const unsubscribe = bridge.onBackupProgress((value) => {
      if (active) setStep(value);
    });
    void bridge
      .backupState()
      .then((result) => {
        if (!active) return;
        if (result.status === 'error')
          setNotice({ type: 'error', message: '维护状态读取失败，请检查数据库与服务状态后重试。' });
        else if (result.status === 'success' && result.value.pending)
          setNotice({
            type: 'error',
            message: '检测到未完成的备份维护，请先恢复中断维护。',
            recovery: true,
          });
      })
      .catch(() => {
        if (active)
          setNotice({ type: 'error', message: '维护状态读取失败，请检查数据库与服务状态后重试。' });
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [bridge]);
  const run = async <T,>(action: () => Promise<BackupResult<T>>, done: (value: T) => void) => {
    setBusy(true);
    setStep('preflight');
    setNotice(null);
    try {
      const result = await action();
      if (result.status === 'success') done(result.value);
      else if (result.status === 'error')
        setNotice({
          type: 'error',
          message: messages[result.code] ?? '维护未完成，请检查目录权限、可用空间和数据库后重试。',
          recovery: [
            'MAINTENANCE_REQUIRED',
            'RESTORE_RECOVERY_REQUIRED',
            'RESTORE_RESULT_UNKNOWN',
            'BACKUP_COMPLETE_SERVICE_FAILED',
            'RESTORE_COMPLETE_SERVICE_FAILED',
            'BACKUP_SERVICE_RECOVERY_REQUIRED',
          ].includes(result.code),
        });
    } catch (error) {
      setNotice(
        isMaintenanceBusy(error)
          ? { type: 'error', message: maintenanceBusyMessage }
          : { type: 'error', message: '维护结果无法确认，请检查后重试。', recovery: true },
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Typography.Paragraph type="secondary">
        选择位置并预检后由管理员确认，自动停止业务服务、执行维护并恢复原运行状态。 PostgreSQL
        全程保持运行，原先停止的服务不会自动启动。恢复仅支持本机；开发模式不控制系统服务。
      </Typography.Paragraph>
      {busy && (
        <Typography.Paragraph role="status">
          当前步骤：
          {step
            ? {
                preflight: '预检',
                'stop-worker': '停止后台任务',
                'stop-api': '停止考试服务',
                backup: '创建备份',
                restore: '恢复数据',
                'start-api': '恢复考试服务',
                'start-worker': '恢复后台任务',
                health: '健康检查',
                complete: '完成',
              }[step]
            : '准备'}
        </Typography.Paragraph>
      )}
      <Space wrap>
        <Button
          disabled={busy || checking}
          loading={busy && !preview}
          onClick={() => void run(() => bridge.createBackup(), setCreating)}
        >
          创建备份
        </Button>
        <Button
          disabled={busy || checking}
          onClick={() => void run(() => bridge.previewRestore(), setPreview)}
        >
          恢复备份
        </Button>
      </Space>
      {notice && (
        <Alert
          className="license-notice"
          showIcon
          type={notice.type}
          title={notice.message}
          action={
            notice.recovery ? (
              <Button
                disabled={busy}
                onClick={() =>
                  void run(
                    () => bridge.recoverRestore(),
                    (value) =>
                      setNotice({
                        type: 'success',
                        message:
                          value.legacy && value.recovered
                            ? '旧版中断维护已回退。缺少原服务状态记录，请检查并手动恢复所需服务。'
                            : value.interrupted
                              ? '中断维护已安全退出并恢复原服务状态；原操作未确认完成，请核对备份或数据后重新操作。'
                              : value.recovered
                                ? '中断维护已处理，原服务状态及健康检查已确认。'
                                : '没有待回退的维护，请重新检查服务状态。',
                      }),
                  )
                }
              >
                恢复中断维护
              </Button>
            ) : undefined
          }
        />
      )}
      <Modal
        title="确认创建备份"
        open={!!creating}
        okText="确认备份"
        cancelText="取消备份"
        confirmLoading={busy}
        okButtonProps={{ disabled: busy }}
        cancelButtonProps={{ disabled: busy }}
        closable={!busy}
        keyboard={!busy}
        mask={{ closable: !busy }}
        onCancel={() => {
          if (creating) void bridge.cancelRestore(creating.previewId);
          setCreating(null);
        }}
        onOk={() => {
          if (creating)
            void run(
              () => bridge.confirmBackup(creating.previewId),
              () =>
                setNotice({
                  type: 'success',
                  message:
                    '备份已保存到所选位置。原服务状态及健康检查已确认，请妥善保管完整文件夹。',
                }),
            ).finally(() => setCreating(null));
        }}
      >
        <Typography.Paragraph>
          预检已通过。确认后暂停考试服务与后台任务，完成备份后恢复本次操作前正在运行的服务。执行前将重新检查考试状态；进行中或状态未知时拒绝开始。
        </Typography.Paragraph>
      </Modal>
      <Modal
        title="确认恢复备份"
        open={!!preview}
        destroyOnHidden
        width={560}
        confirmLoading={busy}
        okText="确认恢复"
        okButtonProps={{ danger: true, disabled: busy }}
        cancelButtonProps={{ disabled: busy, 'aria-label': '取消恢复' }}
        closable={!busy}
        mask={{ closable: !busy }}
        keyboard={!busy}
        onCancel={() => {
          if (preview) void bridge.cancelRestore(preview.previewId);
          setPreview(null);
        }}
        onOk={() => {
          if (preview)
            void run(
              () => bridge.confirmRestore(preview.previewId),
              () => {
                setNotice({
                  type: 'success',
                  message: '恢复完成，原服务状态及健康检查已确认。所有用户需要重新登录。',
                });
              },
            ).finally(() => setPreview(null));
        }}
      >
        {preview && (
          <>
            <Descriptions
              column={1}
              items={[
                {
                  key: 'time',
                  label: '备份时间',
                  children: new Date(preview.createdAt).toLocaleString('zh-CN', {
                    timeZone: 'Asia/Shanghai',
                    hour12: false,
                  }),
                },
                { key: 'files', label: '附件数量', children: preview.fileCount },
                {
                  key: 'size',
                  label: '备份大小',
                  children: `${(preview.bytes / 1024 / 1024).toFixed(1)} MiB`,
                },
              ]}
            />
            <Alert
              type="warning"
              showIcon
              title="业务数据将恢复到备份时点，之后的修改不再显示。"
              description="当前授权和本机配置保留；旧登录会话失效。原数据会保留供维护回退。"
            />
          </>
        )}
      </Modal>
    </>
  );
}
