import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Collapse, Descriptions, Flex, Typography } from 'antd';
import type {
  DatabaseConnectionSummary,
  ManagerBridge,
  ManagerConnections,
  ServiceAction,
} from '@metaexam/contracts';

const states = {
  running: '运行中',
  unready: '运行中，未确认就绪',
  stopped: '已停止',
  pending: '切换中',
  missing: '未安装',
  unknown: '无法查询',
};
const names = {
  'MetaExam.Postgres': 'PostgreSQL',
  'MetaExam.Api': 'API',
  'MetaExam.Worker': 'Worker',
};
const errors: Record<string, string> = {
  ADMINISTRATOR_REQUIRED: '请从系统托盘退出管理器，再右键选择“以管理员身份运行”。',
  OPERATION_BUSY: '已有操作正在执行，请稍后重试。',
  REPAIR_ALREADY_RUNNING: '安装或维护操作正在执行，请等待完成。',
  MAINTENANCE_REQUIRED: '存在未完成的维护，请先完成原备份、恢复、升级或修复流程。',
  SERVICES_UNSUPPORTED: '开发模式不支持 Windows 服务控制。',
  SERVICE_OWNERSHIP: '服务不属于当前安装或未完整安装，请使用安装器修复。',
  SERVICE_HEALTH_FAILED: '服务已执行启动，但健康检查未通过，请查看当前状态和诊断信息。',
};
function safeError(error: unknown) {
  const text = error instanceof Error ? error.message : '';
  return (
    Object.entries(errors).find(([code]) => text.includes(code))?.[1] ??
    '操作未完成，请检查服务状态或重新尝试。'
  );
}
export function ManagerConnectionsPanel({
  bridge,
  onVisibilityChanged,
}: {
  bridge: ManagerBridge;
  onVisibilityChanged: (listener: (visible: boolean) => void) => () => void;
}) {
  const [connections, setConnections] = useState<ManagerConnections>();
  const [database, setDatabase] = useState<DatabaseConnectionSummary>();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('');
  const [expanded, setExpanded] = useState(false);
  const generation = useRef(0);
  const visible = useRef(true);
  const pending = useRef<Promise<void> | null>(null);
  const passwordTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clearPassword = useCallback(() => {
    generation.current++;
    clearTimeout(passwordTimer.current);
    setPassword('');
  }, []);
  const refresh = useCallback(
    async (fresh = false): Promise<void> => {
      if (pending.current) {
        if (!fresh) return pending.current;
        await pending.current;
        // Service changes and window restoration need a snapshot taken AFTER
        // the older request; ordinary polling only joins an existing request.
        if (pending.current) return pending.current;
      }
      const request = (async () => {
        setRefreshing(true);
        try {
          setConnections(await bridge.connections());
          setConnectionError('');
        } catch {
          setConnections(undefined);
          setConnectionError('无法读取连接信息，请重试。');
        } finally {
          pending.current = null;
          setRefreshing(false);
        }
      })();
      pending.current = request;
      return request;
    },
    [bridge],
  );
  useEffect(() => {
    void refresh();
    const unsubscribe = onVisibilityChanged((value) => {
      visible.current = value;
      if (!value) clearPassword();
      else void refresh(true);
    });
    const interval = setInterval(() => {
      if (visible.current) void refresh();
    }, 15000);
    return () => {
      unsubscribe();
      clearInterval(interval);
      clearTimeout(passwordTimer.current);
      clearPassword();
    };
  }, [onVisibilityChanged, refresh, clearPassword]);
  useEffect(() => bridge.onProgress(setStep), [bridge]);
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      await action();
    } catch (cause) {
      setError(safeError(cause));
    } finally {
      setBusy(false);
    }
  };
  const control = (action: ServiceAction) =>
    perform(async () => {
      setStep('');
      try {
        const result = await bridge.control(action);
        setFeedback(result.cancelled ? '已取消操作' : '服务操作已完成');
      } finally {
        await refresh(true);
        setStep('');
      }
    });
  const stepText =
    step === 'health'
      ? '正在检查服务健康状态…'
      : step === 'complete'
        ? '已完成'
        : step.includes(':')
          ? `${step.startsWith('start:') ? '正在启动' : '正在停止'} ${step.split(':')[1]}…`
          : '';
  return (
    <Collapse
      items={[
        {
          key: 'services',
          label: '服务控制与连接信息',
          children: (
            <Flex vertical gap="small">
              {connections?.services.map((service) => (
                <Flex key={service.name} justify="space-between">
                  <Typography.Text>{names[service.name]}</Typography.Text>
                  <Badge
                    status={service.state === 'running' ? 'success' : 'default'}
                    text={states[service.state]}
                  />
                </Flex>
              ))}
              {!connections && !connectionError && (
                <Typography.Text type="secondary">正在查询服务…</Typography.Text>
              )}
              {connectionError && <Alert type="error" title={connectionError} showIcon />}
              <Typography.Text type="secondary">
                运行状态来自 Windows；业务是否就绪请结合系统服务状态与连接检测。
              </Typography.Text>
              <Flex wrap gap="small">
                <Button
                  disabled={busy || !connections?.supported}
                  onClick={() => void control('start')}
                >
                  启动服务
                </Button>
                <Button
                  danger
                  disabled={busy || !connections?.supported}
                  onClick={() => void control('stop')}
                >
                  停止服务
                </Button>
                <Button
                  disabled={busy || !connections?.supported}
                  onClick={() => void control('restart')}
                >
                  重启服务
                </Button>
                <Button disabled={busy} loading={refreshing} onClick={() => void refresh()}>
                  刷新连接状态
                </Button>
              </Flex>
              {connections && !connections.supported && (
                <Typography.Text type="secondary">
                  开发模式不支持 Windows 服务控制。
                </Typography.Text>
              )}
              {busy && <Typography.Text role="status">{stepText || '正在处理…'}</Typography.Text>}
              {error && <Alert type="error" title={error} showIcon />}
              {feedback && <Typography.Text role="status">{feedback}</Typography.Text>}
              <Collapse
                activeKey={expanded ? ['connection'] : []}
                onChange={(keys) => {
                  const open = keys.includes('connection');
                  setExpanded(open);
                  if (!open) clearPassword();
                }}
                items={[
                  {
                    key: 'connection',
                    label: '连接详情',
                    children: (
                      <Flex vertical gap="small">
                        {connections?.addresses.map((address) => (
                          <div key={address.id}>
                            <Typography.Text>{address.label}：</Typography.Text>
                            <Typography.Text style={{ overflowWrap: 'anywhere' }}>
                              {address.url}
                            </Typography.Text>
                            <Button
                              size="small"
                              disabled={busy}
                              onClick={() =>
                                void perform(async () => {
                                  await bridge.copyAddress(address.id);
                                  setFeedback('地址已复制');
                                })
                              }
                            >
                              复制地址
                            </Button>
                          </div>
                        ))}
                        <Typography.Text type="secondary">
                          局域网访问还取决于网卡、允许网段和防火墙；本机检测通过不代表其他电脑一定能访问。
                        </Typography.Text>
                        <Flex wrap gap="small">
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void perform(async () => setDatabase(await bridge.database()))
                            }
                          >
                            查看数据库连接
                          </Button>
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void perform(async () => {
                                await bridge.checkDatabase();
                                setFeedback('数据库连接正常');
                              })
                            }
                          >
                            检测数据库连接
                          </Button>
                        </Flex>
                        {database && (
                          <Descriptions
                            size="small"
                            column={1}
                            items={[
                              { key: 'host', label: '数据库主机', children: database.host },
                              { key: 'port', label: '数据库端口', children: database.port },
                              { key: 'database', label: '数据库名称', children: database.database },
                              { key: 'user', label: '运行账号', children: database.user },
                            ]}
                          />
                        )}
                        <Typography.Text>
                          数据库密码：
                          <span
                            data-testid="database-password"
                            style={{ overflowWrap: 'anywhere' }}
                          >
                            {password || '••••••••'}
                          </span>
                        </Typography.Text>
                        <Flex wrap gap="small">
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void perform(async () => {
                                clearPassword();
                                const current = generation.current;
                                const value = await bridge.showPassword();
                                if (current !== generation.current || !visible.current) return;
                                setPassword(value);
                                passwordTimer.current = setTimeout(clearPassword, 60000);
                              })
                            }
                          >
                            显示密码
                          </Button>
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void perform(async () => {
                                await bridge.copyPassword();
                                setFeedback('密码已复制，60 秒后尝试清空剪贴板');
                              })
                            }
                          >
                            复制密码
                          </Button>
                          {password && <Button onClick={clearPassword}>隐藏密码</Button>}
                        </Flex>
                        <Typography.Text type="secondary">
                          密码仅管理员可查看，60 秒后自动隐藏。系统剪贴板历史可能保留复制的密码。
                        </Typography.Text>
                      </Flex>
                    ),
                  },
                ]}
              />
            </Flex>
          ),
        },
      ]}
      onChange={() => {
        clearPassword();
        setExpanded(false);
      }}
    />
  );
}
