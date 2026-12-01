import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Collapse,
  Descriptions,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Typography,
  theme,
} from 'antd';
import { ProductBrand } from './brand';
import type {
  IssuerBridge,
  IssuerDraft,
  IssuerEnvironment,
  IssuerPreview,
  IssuerResult,
  IssuerSnapshot,
  IssuerRequestPreview,
} from '@metaexam/contracts';

const errors: Record<string, string> = {
  UNLOCK_FAILED: '口令错误或密钥库损坏',
  LOCKED: '已锁定，请重新解锁',
  FILE_EXISTS: '文件已存在，请另选文件名',
  SEQUENCE_UNKNOWN: '请先核对安装实例的历史序号',
  SEQUENCE_LOWER: '填写的序号低于本机已知最高序号，请核对最新授权文件',
  FIRST_ISSUE_REQUIRED: '请确认此实例此前从未签发',
  ALREADY_ISSUED: '此实例已有签发历史，请核对最新授权',
  REQUEST_PREVIEW_EXPIRED: '申请预览已失效，请重新选择申请文件',
  REQUEST_CONFLICT: '申请编号相同但内容不同，请重新导出申请',
  TRUST_REQUIRED: '请导入包含此签名密钥的客户信任清单',
  TRUST_MISMATCH: '客户信任配置与签名密钥不匹配',
  KEY_MISMATCH: '私钥与公钥不匹配',
  INSTANCE_MISMATCH: '安装实例的客户或设备信息不一致',
  PREVIEW_EXPIRED: '预览已失效，请重新核对',
  PREVIEW_CHANGED: '授权状态已变化，请重新预览',
  REVIEW_REQUIRED: '恢复后需先核对所有实例，再完成恢复核对',
  DATES_INVALID: '请检查生效时间和到期时间',
  INVALID_OPERATION: '资料格式不正确或记录存在冲突',
  KEY_EXISTS: '密钥标识已存在',
  KEY_DISABLED: '所选密钥不可用于本次签发',
  OPERATION_FAILED: '操作失败，请检查文件和目录权限',
  OUTPUT_DIRECTORY_DENIED: '请选择程序和台账目录之外的位置',
};
const time = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
    : '永久';
const required = [{ required: true, message: '请填写此项' }];
type Fields = Record<string, string | number | boolean | undefined>;
function PasswordAction({
  label,
  run,
}: {
  label: string;
  run: (password: string) => Promise<void>;
}) {
  const [form] = Form.useForm();
  return (
    <Form
      name={`issuer-${label}`}
      form={form}
      layout="vertical"
      onFinish={async (values) => {
        const password = values.password as string;
        form.resetFields();
        await run(password);
      }}
    >
      <Form.Item
        name="password"
        label={`${label}口令`}
        rules={[...required, { min: 12, max: 128, message: '请输入 12～128 个字符' }]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      <Button htmlType="submit">{label}</Button>
    </Form>
  );
}
export function IssuerApp({ bridge }: { bridge: IssuerBridge }) {
  const { token } = theme.useToken();
  const [status, setStatus] = useState<{ initialized: boolean; unlocked: boolean }>();
  const [data, setData] = useState<IssuerSnapshot>();
  const [environment, setEnvironment] = useState<IssuerEnvironment>('test');
  const [tab, setTab] = useState('draft');
  const [settingsSection, setSettingsSection] = useState<string[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string }>();
  const [preview, setPreview] = useState<IssuerPreview>();
  const [issued, setIssued] = useState<string>();
  const [exported, setExported] = useState(false);
  const [requestPreview, setRequestPreview] = useState<IssuerRequestPreview>();
  const [importForm] = Form.useForm();
  const operationBusy = useRef(false);
  const [requestId, setRequestId] = useState<string>();
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<IssuerSnapshot['licenses'][number]>();
  const [draftForm] = Form.useForm();
  const [unlockForm] = Form.useForm();
  const selectedKid = Form.useWatch('kid', draftForm);
  const [modal, modalContext] = Modal.useModal();
  const check = useCallback(async () => {
    const result = await bridge.status();
    if (result.ok) {
      setStatus(result.value);
      if (!result.value.unlocked) {
        setData(undefined);
        setPreview(undefined);
        setDetail(undefined);
        setIssued(undefined);
        setRequestId(undefined);
        setAdvanced(false);
        setRequestPreview(undefined);
        importForm.resetFields();
        draftForm.resetFields();
      }
    } else setFeedback({ type: 'error', text: '签发服务暂不可用，请重试' });
  }, [bridge, draftForm, importForm]);
  useEffect(() => {
    void bridge.status().then((result) => {
      if (result.ok) setStatus(result.value);
    });
    const timer = setInterval(() => void check(), 3000);
    return () => clearInterval(timer);
  }, [bridge, check]);
  const refresh = async () => {
    const result = await bridge.snapshot();
    if (result.ok) setData(result.value);
    else throw new Error(result.code);
  };
  async function run<T>(
    operation: () => Promise<IssuerResult<T>>,
    next?: (value: T) => void | Promise<void>,
    refreshData = true,
  ) {
    if (operationBusy.current) return;
    operationBusy.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await operation();
      if (!result.ok) {
        if (result.code !== 'CANCELLED') throw new Error(result.code);
        return;
      }
      await next?.(result.value);
      if (refreshData) await refresh();
      setFeedback({ type: 'success', text: '操作完成' });
    } catch (error) {
      const code = error instanceof Error ? error.message : 'OPERATION_FAILED';
      setFeedback({ type: 'error', text: errors[code] ?? `操作未完成（${code}）` });
    } finally {
      setBusy(false);
      operationBusy.current = false;
      await check();
    }
  }
  const section = { marginBottom: token.marginLG };
  const request = data?.requests.find((r) => r.requestId === requestId);
  const instance = data?.instances.find((i) => i.id === request?.installationId);
  const signingKeys =
    data?.keys.filter((k) => k.environment === environment && k.enabled && k.trusted) ?? [];
  const effectiveKid = signingKeys.length === 1 ? signingKeys[0]!.kid : selectedKid;
  const chooseRequest = (id: string) => {
    draftForm.resetFields();
    setRequestId(id);
    setIssued(undefined);
    setPreview(undefined);
    setAdvanced(false);
    draftForm.setFieldsValue({ requestId: id });
  };
  const saveIssued = async (id: string) => {
    const result = await bridge.exportLicense(id);
    if (!result.ok && result.code !== 'CANCELLED') throw new Error(result.code);
    setExported(result.ok);
  };
  const keyOptions =
    data?.keys
      .filter((k) => k.environment === environment && k.enabled)
      .map((k) => ({ label: k.kid, value: k.kid })) ?? [];
  const customerOptions =
    data?.customers.map((c) => ({ label: `${c.name}（${c.id}）`, value: c.id })) ?? [];
  const instanceOptions =
    data?.instances.map((i) => ({ label: `${i.customerId} · ${i.id}`, value: i.id })) ?? [];
  const actions = (
    <Space wrap>
      <Select
        aria-label="签发环境"
        value={environment}
        options={[
          { value: 'test', label: '测试环境' },
          { value: 'production', label: '正式环境' },
        ]}
        disabled={busy}
        onChange={(env) => {
          setEnvironment(env);
          setPreview(undefined);
          setIssued(undefined);
          draftForm.resetFields();
          setRequestId(undefined);
          setAdvanced(false);
          setRequestPreview(undefined);
          importForm.resetFields();
          void run(async () => {
            const cancelled = await bridge.cancelRequest();
            return cancelled.ok ? bridge.cancelPreview() : cancelled;
          });
        }}
      />
      <Button
        disabled={busy}
        onClick={() =>
          void run(
            () => bridge.lock(),
            () => setData(undefined),
            false,
          )
        }
      >
        锁定
      </Button>
    </Space>
  );
  const [customerForm] = Form.useForm();
  const reconciliationPanel = (
    <Card title="安装实例与历史序号">
      <Table
        rowKey="id"
        size="small"
        dataSource={data?.instances}
        scroll={{ x: 600 }}
        columns={[
          { title: '安装实例', dataIndex: 'id' },
          { title: '客户', dataIndex: 'customerId' },
          { title: '序号下限', dataIndex: 'floor' },
          { title: '核对状态', render: (_, r) => (r.reconciled ? '已核对' : '待核对') },
        ]}
      />
      <Form
        layout="vertical"
        onFinish={(v: Fields) =>
          void run(() =>
            bridge.setFloor(
              v.instanceId as string,
              v.floor as number,
              v.reason as string,
              v.never === true,
            ),
          )
        }
      >
        <Form.Item name="instanceId" label="安装实例" rules={required}>
          <Select options={instanceOptions} />
        </Form.Item>
        <Form.Item name="floor" label="已知历史最高序号" rules={required}>
          <InputNumber min={0} max={Number.MAX_SAFE_INTEGER - 1} precision={0} />
        </Form.Item>
        <Form.Item name="reason" label="核对依据" rules={required}>
          <Input.TextArea maxLength={1000} />
        </Form.Item>
        <Form.Item name="never" valuePropName="checked">
          <Checkbox>确认此实例此前从未签发（序号为 0 时必选）</Checkbox>
        </Form.Item>
        <Space wrap>
          <Button htmlType="submit">保存序号核对</Button>
          <Button onClick={() => void run(() => bridge.importHistory())}>导入历史授权</Button>
        </Space>
      </Form>
    </Card>
  );
  const customerPanel = (
    <>
      <Card title="客户" style={section}>
        <Form
          name="issuer-customer"
          form={customerForm}
          layout="vertical"
          onFinish={(v) =>
            void run(() => bridge.saveCustomer({ id: v.id, name: v.name, note: v.note ?? '' }))
          }
        >
          <Form.Item name="id" label="客户编号" rules={required}>
            <Input maxLength={128} />
          </Form.Item>
          <Form.Item name="name" label="客户名称" rules={required}>
            <Input maxLength={128} />
          </Form.Item>
          <Form.Item name="note" label="备注">
            <Input.TextArea maxLength={1000} />
          </Form.Item>
          <Button htmlType="submit">保存客户</Button>
        </Form>
        <Table
          size="small"
          rowKey="id"
          dataSource={data?.customers}
          columns={[
            { title: '编号', dataIndex: 'id' },
            { title: '名称', dataIndex: 'name' },
            { title: '备注', dataIndex: 'note' },
            {
              title: '操作',
              render: (_, row) => (
                <Button type="link" onClick={() => customerForm.setFieldsValue(row)}>
                  编辑
                </Button>
              ),
            },
          ]}
          scroll={{ x: 440 }}
        />
      </Card>
      {reconciliationPanel}
    </>
  );
  const requestImport = requestPreview && (
    <Card title="关联客户" style={section}>
      <Typography.Paragraph>
        设备：{requestPreview.request.installationId} · v{requestPreview.request.appVersion}
      </Typography.Paragraph>
      <Form
        form={importForm}
        layout="vertical"
        disabled={busy}
        onFinish={(v) =>
          void run(
            () =>
              bridge.confirmRequest(
                requestPreview.id,
                requestPreview.customerId
                  ? { kind: 'existing', customerId: requestPreview.customerId }
                  : v.mode === 'existing'
                    ? { kind: 'existing', customerId: v.customerId }
                    : { kind: 'new', name: v.name },
              ),
            (result) => {
              setRequestPreview(undefined);
              importForm.resetFields();
              chooseRequest(result.requestId);
            },
          )
        }
      >
        {requestPreview.customerId ? (
          <Typography.Paragraph>
            客户：
            {data?.customers.find((c) => c.id === requestPreview.customerId)?.name ??
              requestPreview.customerId}
          </Typography.Paragraph>
        ) : (
          <>
            <Form.Item name="mode" label="客户来源" initialValue="new">
              <Select
                options={[
                  { value: 'new', label: '新客户' },
                  { value: 'existing', label: '已有客户' },
                ]}
              />
            </Form.Item>
            <Form.Item noStyle shouldUpdate={(a, b) => a.mode !== b.mode}>
              {({ getFieldValue }) =>
                getFieldValue('mode') === 'existing' ? (
                  <Form.Item name="customerId" label="关联已有客户" rules={required}>
                    <Select placeholder="请选择客户" options={customerOptions} />
                  </Form.Item>
                ) : (
                  <Form.Item name="name" label="客户名称" rules={required}>
                    <Input placeholder="请输入学校或客户名称" maxLength={128} />
                  </Form.Item>
                )
              }
            </Form.Item>
          </>
        )}
        <Space wrap>
          <Button type="primary" htmlType="submit">
            使用此申请
          </Button>
          <Button
            onClick={() =>
              void run(
                () => bridge.cancelRequest(),
                () => {
                  setRequestPreview(undefined);
                  importForm.resetFields();
                },
              )
            }
          >
            取消导入
          </Button>
        </Space>
      </Form>
    </Card>
  );
  const draftPanel = issued ? (
    <Card title={exported ? '授权已签发并保存' : '已签发，尚未保存'}>
      <Typography.Paragraph>
        授权记录已保留。保存失败或取消后可以重新保存，不会再次签发。
      </Typography.Paragraph>
      <Space wrap>
        <Button
          type="primary"
          onClick={() =>
            void run(async () => {
              await saveIssued(issued);
              return { ok: true, value: null };
            })
          }
        >
          导出授权文件
        </Button>
        <Button
          onClick={() => {
            setIssued(undefined);
            setRequestId(undefined);
            setAdvanced(false);
            draftForm.resetFields();
          }}
        >
          继续签发
        </Button>
      </Space>
    </Card>
  ) : (
    <>
      <Card title="签发授权" style={section}>
        <Typography.Paragraph type="secondary">
          导入申请，填写客户、人数和期限，确认后保存授权文件。
        </Typography.Paragraph>
        <Button
          style={section}
          onClick={() => {
            setRequestPreview(undefined);
            importForm.resetFields();
            setPreview(undefined);
            void run(() => bridge.readRequest(), setRequestPreview);
          }}
        >
          导入客户申请
        </Button>
        {requestImport}
        <Form
          name="issuer-draft"
          form={draftForm}
          layout="vertical"
          disabled={busy || !!requestPreview}
          scrollToFirstError
          onFinish={(v) => {
            void run(
              async () => {
                if (instance && !instance.reconciled) {
                  if (v.firstIssue !== true) return { ok: false, code: 'FIRST_ISSUE_REQUIRED' };
                  const confirmed = await bridge.confirmFirstIssue(instance.id);
                  if (!confirmed.ok) return confirmed;
                }
                const draft: IssuerDraft = {
                  requestId: v.requestId,
                  kid: effectiveKid,
                  environment,
                  notBefore: v.start ? new Date(v.start + '+08:00').toISOString() : null,
                  expiresAt: v.permanent ? null : new Date(v.end + '+08:00').toISOString(),
                  permanentConfirmed: v.permanent === true,
                  maxConcurrentAttempts: v.capacity,
                };
                return bridge.preview(draft);
              },
              (value) => setPreview(value as IssuerPreview),
            );
          }}
        >
          <Form.Item name="requestId" label="客户申请" rules={required}>
            <Select
              placeholder="导入新申请或选择已有申请"
              showSearch={{ optionFilterProp: 'label' }}
              notFoundContent="暂无申请，请先导入客户申请"
              options={data?.requests.map((r) => {
                const customerId = data.instances.find(
                  (i) => i.id === r.installationId,
                )?.customerId;
                return {
                  value: r.requestId,
                  label:
                    (data.customers.find((c) => c.id === customerId)?.name ?? customerId) +
                    ' · ' +
                    r.appVersion +
                    ' · ' +
                    r.installationId,
                };
              })}
              onChange={chooseRequest}
            />
          </Form.Item>
          {request && (
            <Typography.Paragraph type="secondary">
              设备：{request.installationId} · 软件版本 v{request.appVersion}（仅供参考）
            </Typography.Paragraph>
          )}
          {instance && !instance.reconciled && !data?.reviewRequired && instance.floor === 0 && (
            <Form.Item
              name="firstIssue"
              valuePropName="checked"
              rules={[
                {
                  validator: (_, v) =>
                    v === true
                      ? Promise.resolve()
                      : Promise.reject(new Error('请确认首次签发，或在下方核对历史授权')),
                },
              ]}
            >
              <Checkbox>确认此实例此前从未签发</Checkbox>
            </Form.Item>
          )}
          {signingKeys.length > 1 && (
            <Form.Item name="kid" label="签名密钥" rules={required}>
              <Select
                placeholder="请选择客户信任的签名密钥"
                options={signingKeys.map((k) => ({ label: k.kid, value: k.kid }))}
              />
            </Form.Item>
          )}
          <Form.Item name="capacity" label="同时作答人数" rules={required}>
            <InputNumber
              placeholder="请输入允许同时作答的人数"
              min={1}
              max={100000}
              precision={0}
              style={{ width: '100%' }}
            />
          </Form.Item>
          <Form.Item name="permanent" valuePropName="checked">
            <Checkbox>签发永久授权，并确认无到期时间</Checkbox>
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.permanent !== b.permanent}>
            {({ getFieldValue }) =>
              !getFieldValue('permanent') && (
                <Form.Item name="end" label="到期时间（北京时间，不含此时刻）" rules={required}>
                  <Input type="datetime-local" />
                </Form.Item>
              )
            }
          </Form.Item>
          <Collapse
            style={section}
            activeKey={advanced ? ['advanced'] : []}
            onChange={(keys) => setAdvanced(keys.includes('advanced'))}
            items={[
              {
                key: 'advanced',
                label: '高级选项',
                forceRender: true,
                children: (
                  <Form.Item name="start" label="生效时间（北京时间，留空为立即生效）">
                    <Input type="datetime-local" />
                  </Form.Item>
                ),
              },
            ]}
          />
          <Button
            type="primary"
            htmlType="submit"
            loading={busy}
            disabled={!instance || !signingKeys.length || data?.reviewRequired || !!requestPreview}
          >
            签发并保存
          </Button>
        </Form>
      </Card>
      {(data?.reviewRequired || (instance && !instance.reconciled)) && (
        <Collapse
          style={section}
          items={[
            {
              key: 'reconcile',
              label: '已有历史授权或恢复后的核对',
              children: reconciliationPanel,
            },
          ]}
        />
      )}
    </>
  );
  const historyPanel = (
    <Card title="签发记录">
      <Input.Search
        aria-label="搜索签发记录"
        placeholder="搜索客户名称、编号或授权编号"
        allowClear
        onSearch={(q) => setSearch(q)}
        style={section}
      />
      <Table
        rowKey="id"
        dataSource={data?.licenses
          .filter((l) => data.keys.find((k) => k.kid === l.kid)?.environment === environment)
          .filter((l) =>
            `${l.id} ${l.payload.customerId} ${data.customers.find((c) => c.id === l.payload.customerId)?.name ?? ''}`
              .toLowerCase()
              .includes(search.toLowerCase()),
          )}
        scroll={{ x: 780 }}
        columns={[
          { title: '授权编号', dataIndex: 'id' },
          {
            title: '客户',
            render: (_, r) =>
              data?.customers.find((c) => c.id === r.payload.customerId)?.name ??
              r.payload.customerId,
          },
          { title: '序号', dataIndex: 'sequence' },
          { title: '人数', render: (_, r) => r.payload.maxConcurrentAttempts },
          { title: '到期时间', render: (_, r) => time(r.payload.expiresAt) },
          {
            title: '操作',
            render: (_, r) => (
              <Space wrap>
                <Button onClick={() => setDetail(r)}>查看</Button>
                <Button onClick={() => void run(() => bridge.exportLicense(r.id))}>重新导出</Button>
                <Button
                  onClick={() => {
                    const req = data?.requests.find((q) => q.installationId === r.instanceId);
                    if (!req) return;
                    chooseRequest(req.requestId);
                    setTab('draft');
                    setIssued(undefined);
                    setPreview(undefined);
                    draftForm.setFieldsValue({
                      requestId: req.requestId,
                      capacity: r.payload.maxConcurrentAttempts,
                      permanent: r.payload.expiresAt === null,
                      start: '',
                      end: r.payload.expiresAt
                        ? new Date(Date.parse(r.payload.expiresAt) + 8 * 3600000)
                            .toISOString()
                            .slice(0, 16)
                        : '',
                    });
                  }}
                >
                  续期／扩容
                </Button>
              </Space>
            ),
          },
        ]}
      />
    </Card>
  );
  const keysPanel = (
    <>
      <Card title="签名密钥" style={section}>
        <Space wrap style={section}>
          <Button
            onClick={() =>
              modal.confirm({
                title: `创建${environment === 'test' ? '测试' : '正式'}签名密钥？`,
                content: '密钥将以加密形式保存在本机，创建后请及时备份。',
                onOk: () => run(() => bridge.createKey(environment)),
              })
            }
          >
            创建密钥
          </Button>
          {environment === 'test' && (
            <Button onClick={() => void run(() => bridge.importTestKey())}>导入原测试密钥</Button>
          )}
        </Space>
        <Table
          rowKey="kid"
          dataSource={data?.keys.filter((k) => k.environment === environment)}
          scroll={{ x: 550 }}
          columns={[
            { title: '标识', dataIndex: 'kid' },
            { title: '公钥指纹', dataIndex: 'fingerprint' },
            { title: '状态', render: (_, r) => (r.enabled ? '可签发' : '已停用') },
            {
              title: '操作',
              render: (_, r) =>
                r.enabled && (
                  <Button
                    onClick={() =>
                      modal.confirm({
                        title: '停用此密钥？',
                        content: '停止后续签发，客户已有授权仍然有效。',
                        onOk: () => run(() => bridge.disableKey(r.kid)),
                      })
                    }
                  >
                    停用
                  </Button>
                ),
            },
          ]}
        />
      </Card>
      <Card title="客户包信任配置" style={section}>
        <Form
          name="issuer-trust"
          layout="vertical"
          onFinish={(v) => void run(() => bridge.exportTrust(v.kid, v.version))}
        >
          <Form.Item name="kid" label="导出公钥" rules={required}>
            <Select options={keyOptions} />
          </Form.Item>
          <Form.Item name="version" label="客户包版本" rules={required}>
            <Input placeholder="例如 0.1.3" />
          </Form.Item>
          <Button htmlType="submit">导出公钥及信任清单</Button>
        </Form>
        <Space wrap style={{ marginTop: token.margin }}>
          <Button onClick={() => void run(() => bridge.importTrust())}>导入客户包信任清单</Button>
          <Button onClick={() => void run(() => bridge.importLegacyTrust('0.1.2'))}>
            接入原 0.1.2 测试包公钥
          </Button>
        </Space>
      </Card>
      <Card title="修改密钥库口令">
        <PasswordAction
          label="修改口令"
          run={(password) => run(() => bridge.changePassword(password))}
        />
      </Card>
    </>
  );
  const backupPanel = (
    <>
      <Card title="加密备份" style={section}>
        <PasswordAction label="导出备份" run={(password) => run(() => bridge.backup(password))} />
      </Card>
      <Card title="恢复备份" style={section}>
        <Typography.Paragraph>
          恢复后需核对历史序号。旧备份无法证明之后没有签发过授权，请保留并补录最新授权文件。
        </Typography.Paragraph>
        <PasswordAction
          label="选择并恢复"
          run={(password) =>
            new Promise<void>((resolve) => {
              modal.confirm({
                title: '恢复所选备份？',
                content: '会保留恢复前台账及本机已知较高序号；恢复后暂停签发，直至完成核对。',
                onOk: async () => {
                  await run(() => bridge.restore(password));
                  resolve();
                },
                onCancel: () => resolve(),
              });
            })
          }
        />
      </Card>
      {data?.reviewRequired && (
        <Card title="完成恢复核对">
          <Form
            name="issuer-review"
            layout="vertical"
            onFinish={(v) => void run(() => bridge.completeReview(v.note))}
          >
            <Form.Item name="note" label="核对说明" rules={required}>
              <Input.TextArea />
            </Form.Item>
            <Button htmlType="submit">确认已核对所有实例</Button>
          </Form>
        </Card>
      )}
    </>
  );
  return (
    <main
      style={{
        maxWidth: 960,
        margin: '0 auto',
        padding: token.paddingLG,
        minHeight: '100vh',
        background: token.colorBgLayout,
      }}
    >
      {modalContext}
      <Flex wrap justify="space-between" align="center" gap={token.margin}>
        <Flex align="center" gap={token.margin} wrap>
          <ProductBrand />
          <Typography.Title level={2} style={{ margin: 0 }}>
            授权签发器
          </Typography.Title>
        </Flex>
        {status?.unlocked && actions}
      </Flex>
      {feedback && <Alert type={feedback.type} title={feedback.text} showIcon style={section} />}
      {!status ? (
        <Spin />
      ) : !status.unlocked ? (
        <Card
          title={status.initialized ? '解锁密钥库' : '设置密钥库口令'}
          style={{ maxWidth: 480, margin: '32px auto' }}
        >
          <Form
            name="issuer-unlock"
            form={unlockForm}
            layout="vertical"
            onFinish={(v) => {
              const password = v.password as string;
              unlockForm.resetFields();
              void run(() => bridge.unlock(password));
            }}
          >
            <Form.Item
              name="password"
              label="口令"
              rules={[...required, { min: 12, max: 128, message: '请输入 12～128 个字符' }]}
            >
              <Input.Password autoComplete="off" />
            </Form.Item>
            {!status.initialized && (
              <Form.Item
                name="confirm"
                label="确认口令"
                dependencies={['password']}
                rules={[
                  ...required,
                  ({ getFieldValue }) => ({
                    validator: (_, value) =>
                      value === getFieldValue('password')
                        ? Promise.resolve()
                        : Promise.reject(new Error('两次口令不一致')),
                  }),
                ]}
              >
                <Input.Password autoComplete="off" />
              </Form.Item>
            )}
            <Typography.Paragraph type="secondary">
              口令无法找回，请妥善保管并创建加密备份。
            </Typography.Paragraph>
            <Button type="primary" htmlType="submit" loading={busy}>
              {status.initialized ? '解锁' : '创建密钥库'}
            </Button>
          </Form>
        </Card>
      ) : !data ? (
        <Empty description="尚未读取台账">
          <Button onClick={() => void run(() => bridge.snapshot(), setData, false)}>
            读取台账
          </Button>
        </Empty>
      ) : (
        <Spin spinning={busy}>
          {data.reviewRequired && (
            <Alert
              type="warning"
              title="恢复后待核对，暂不能签发"
              style={section}
              action={<Button onClick={() => setTab('draft')}>在签发页核对</Button>}
            />
          )}
          <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
            <Tabs
              destroyOnHidden
              activeKey={tab}
              onChange={setTab}
              items={[
                {
                  key: 'draft',
                  label: '签发授权',
                  children: (
                    <>
                      {!signingKeys.length && (
                        <Card title="完成签发配置" style={section}>
                          <Typography.Paragraph>
                            密钥库已解锁。请选择或创建签名密钥，再导入客户信任清单；同一公钥无需按软件版本重复配置。
                          </Typography.Paragraph>
                          {keysPanel}
                        </Card>
                      )}
                      {draftPanel}
                      {data.reviewRequired && backupPanel}
                    </>
                  ),
                },
                { key: 'history', label: '签发记录', children: historyPanel },
                {
                  key: 'settings',
                  label: '设置',
                  children: (
                    <>
                      <Flex justify="space-between" align="center" wrap gap="small" style={section}>
                        <Typography.Text type="secondary">
                          客户资料、签发配置及台账维护
                        </Typography.Text>
                        <Button onClick={() => setTab('draft')}>返回签发</Button>
                      </Flex>
                      <Collapse
                        activeKey={settingsSection}
                        onChange={(keys) =>
                          setSettingsSection(typeof keys === 'string' ? [keys] : keys)
                        }
                        items={[
                          { key: 'customers', label: '客户与申请', children: customerPanel },
                          { key: 'keys', label: '密钥与客户包', children: keysPanel },
                          { key: 'backup', label: '备份与恢复', children: backupPanel },
                        ]}
                      />
                    </>
                  ),
                },
              ]}
            />
          </fieldset>
        </Spin>
      )}
      <Modal
        title="核对授权并签发"
        open={!!preview && !!status?.unlocked}
        confirmLoading={busy}
        closable={!busy}
        mask={{ closable: !busy }}
        cancelButtonProps={{ disabled: busy }}
        onCancel={() => {
          setPreview(undefined);
          void bridge.cancelPreview();
        }}
        onOk={() => {
          if (preview)
            void run(
              () => bridge.confirm(preview.id, preview.operationId),
              async (result) => {
                setIssued(result.id);
                setExported(false);
                setPreview(undefined);
                await refresh();
                await saveIssued(result.id);
              },
            );
        }}
        okText="确认签发"
        cancelText="取消"
      >
        {preview && (
          <>
            <Descriptions
              column={1}
              items={[
                {
                  key: 'customer',
                  label: '客户',
                  children:
                    data?.customers.find((c) => c.id === preview.payload.customerId)?.name ??
                    preview.payload.customerId,
                },
                { key: 'sequence', label: '序号', children: preview.payload.sequence },
                { key: 'instance', label: '安装实例', children: preview.payload.installationId },
                {
                  key: 'capacity',
                  label: '人数',
                  children: `${preview.previous?.maxConcurrentAttempts ?? '—'} → ${preview.payload.maxConcurrentAttempts}`,
                },
                {
                  key: 'start',
                  label: '生效时间（北京时间）',
                  children: time(preview.payload.notBefore),
                },
                {
                  key: 'end',
                  label: '到期时间（北京时间）',
                  children: `${preview.previous ? time(preview.previous.expiresAt) : '—'} → ${time(preview.payload.expiresAt)}`,
                },
              ]}
            />
            {!preview.payload.expiresAt && <Alert type="warning" title="本次签发为永久授权" />}
          </>
        )}
      </Modal>
      <Modal title="授权详情" open={!!detail} footer={null} onCancel={() => setDetail(undefined)}>
        {detail && (
          <Descriptions
            column={1}
            items={[
              { key: 'id', label: '授权编号', children: detail.id },
              { key: 'kid', label: '密钥', children: detail.kid },
              { key: 'digest', label: 'SHA-256', children: detail.digest },
              { key: 'customer', label: '客户编号', children: detail.payload.customerId },
              { key: 'instance', label: '安装实例', children: detail.instanceId },
              { key: 'sequence', label: '序号', children: detail.sequence },
              {
                key: 'capacity',
                label: '同时作答人数',
                children: detail.payload.maxConcurrentAttempts,
              },
              { key: 'issued', label: '签发时间（北京时间）', children: time(detail.createdAt) },
              {
                key: 'start',
                label: '生效时间（北京时间）',
                children: time(detail.payload.notBefore),
              },
              {
                key: 'end',
                label: '到期时间（北京时间）',
                children: time(detail.payload.expiresAt),
              },
              {
                key: 'version',
                label: '应用版本',
                children: `最低 ${detail.payload.minAppVersion}，最高主版本 ${detail.payload.maxAppMajor}`,
              },
            ]}
          />
        )}
      </Modal>
    </main>
  );
}
