import { randomId } from '../uuid';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Link, useParams } from 'react-router';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Drawer,
  Input,
  Modal,
  Radio,
  Skeleton,
  Space,
  Tag,
  Typography,
} from '@metaexam/ui';
import type {
  AttemptSummary,
  CandidateQuestion,
  CandidateAnswer,
  SaveReviewMark,
} from '@metaexam/contracts';
import { api, RequestError } from '../api';
import { dateText } from '../management/common';
import { UnsavedChangesGuard } from '../unsaved-changes';
type EditorHandle = { flush: () => Promise<boolean> };
function hasAnswer(answer: CandidateAnswer): boolean {
  if (!answer) return false;
  switch (answer.type) {
    case 'single':
      return answer.optionId !== null;
    case 'multiple':
      return answer.optionIds.length > 0;
    case 'boolean':
      return answer.value !== null;
    case 'blank':
      return answer.values.some((item) => item.value.length > 0);
    case 'essay':
      return answer.text.length > 0;
  }
}
export function AttemptPage() {
  const { attemptId: id } = useParams();
  const [meta, setMeta] = useState<AttemptSummary>(),
    [error, setError] = useState(''),
    [position, setPosition] = useState(1),
    [busy, setBusy] = useState(false),
    [remaining, setRemaining] = useState(0),
    [navigationOpen, setNavigationOpen] = useState(false),
    [compact, setCompact] = useState(() => matchMedia('(max-width: 1100px)').matches),
    [saveStatus, setSaveStatus] = useState('正在读取答案…'),
    [markPending, setMarkPending] = useState<{ position: number; input: SaveReviewMark }>(),
    [markError, setMarkError] = useState(''),
    [notice, setNotice] = useState(''),
    [modal, holder] = Modal.useModal();
  useEffect(() => {
    const media = matchMedia('(max-width: 1100px)');
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const editor = useRef<EditorHandle>(null),
    summaryRequest = useRef({ value: 0, pending: false }),
    clock = useRef({ at: 0, left: 0 }),
    mounted = useRef(true);
  const reload = useCallback(async () => {
    const request = ++summaryRequest.current.value;
    summaryRequest.current.pending = true;
    try {
      const next = await api<AttemptSummary>('/attempts/' + id);
      if (mounted.current && request === summaryRequest.current.value) {
        setMeta(next);
        setError('');
        clock.current = {
          at: performance.now(),
          left: Date.parse(next.deadlineAt) - Date.parse(next.serverTime),
        };
        setRemaining(Math.max(0, Math.ceil(clock.current.left / 1000)));
      }
      return request === summaryRequest.current.value ? next : null;
    } catch (e) {
      if (mounted.current && request === summaryRequest.current.value)
        setError((e as Error).message);
      return null;
    } finally {
      if (request === summaryRequest.current.value) summaryRequest.current.pending = false;
    }
  }, [id]);
  useEffect(() => {
    const sequence = summaryRequest.current;
    mounted.current = true;
    void Promise.resolve().then(reload);
    const poll = setInterval(() => {
        if (!sequence.pending) void reload();
      }, 10000),
      tick = setInterval(
        () =>
          setRemaining(
            Math.max(
              0,
              Math.ceil((clock.current.left - (performance.now() - clock.current.at)) / 1000),
            ),
          ),
        1000,
      );
    return () => {
      mounted.current = false;
      sequence.value++;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [reload]);
  async function move(next: number) {
    setBusy(true);
    try {
      if (await editor.current?.flush()) {
        setPosition(next);
        setNavigationOpen(false);
      }
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (markPending) {
      setNotice('请先重试或刷新核对尚未确认的待检查标记。');
      return;
    }
    setBusy(true);
    try {
      if (!(await editor.current?.flush())) return;
      const latest = await reload();
      if (!latest || latest.status !== 'active') return;
      const confirmed = await new Promise<boolean>((resolve) => {
        const dialog = modal.confirm({
          title: '确认交卷？',
          content: (
            <>
              <p>
                已填写 {latest.answeredCount} / {latest.items.length} 题，未答{' '}
                {latest.items.filter((i) => !i.answered).length} 题，待检查{' '}
                {latest.items.filter((i) => i.reviewMarked).length} 题。交卷后不能修改或重新作答。
              </p>
              <Space wrap className="attempt-submit-map">
                {latest.items
                  .filter((i) => !i.answered || i.reviewMarked)
                  .map((i) => (
                    <Button
                      key={i.position}
                      onClick={() => {
                        dialog.destroy();
                        setPosition(i.position);
                        resolve(false);
                      }}
                    >
                      {i.position}：{!i.answered ? '未答' : ''}
                      {i.reviewMarked ? ' 待检查' : ''}
                    </Button>
                  ))}
              </Space>
            </>
          ),
          okText: '确认交卷',
          cancelText: '继续检查',
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
          autoFocusButton: 'cancel',
        });
      });
      if (!confirmed) return;
      await api('/attempts/' + id + '/submit', 'POST', { revision: latest.revision });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function saveMark(pending = markPending) {
    const item = meta?.items.find((i) => i.position === position);
    if (busy || (!item && !pending)) return;
    const operation = pending ?? {
      position,
      input: {
        marked: !item!.reviewMarked,
        revision: item!.reviewRevision,
        mutationId: randomId(),
      },
    };
    setMarkPending(operation);
    setBusy(true);
    setMarkError('');
    try {
      await api(
        `/attempts/${id}/questions/${operation.position}/review-mark`,
        'PUT',
        operation.input,
      );
      if (await reload()) {
        setMarkPending(undefined);
        setNotice('待检查标记已保存');
      } else setMarkError('标记已保存，状态读取失败，请重试核对。');
    } catch (e) {
      setMarkError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function rereadMark() {
    setBusy(true);
    try {
      if (await reload()) {
        setMarkPending(undefined);
        setMarkError('');
        setNotice('已读取服务器标记，请核对后重新操作。');
      }
    } finally {
      setBusy(false);
    }
  }
  async function nextQuestion(kind: 'unanswered' | 'marked') {
    if (!meta) return;
    setBusy(true);
    try {
      if (!(await editor.current?.flush())) return;
      const latest = await reload();
      if (!latest) return;
      const candidates = latest.items.filter((i) =>
        kind === 'marked' ? i.reviewMarked : !i.answered,
      );
      const next =
        candidates.find((i) => i.position > position) ??
        candidates.find((i) => i.position !== position);
      if (next) {
        setPosition(next.position);
        setNotice('');
      } else setNotice(kind === 'marked' ? '没有其他待检查题目' : '没有其他未答题目');
    } finally {
      setBusy(false);
    }
  }
  const navigation = meta && (
    <>
      <Typography.Text type="secondary">
        已保存填写 {meta.answeredCount} / {meta.items.length} 题
      </Typography.Text>
      <nav className="attempt-navigation" aria-label="题号导航">
        {meta.items.map((item) => (
          <Button
            key={item.position}
            type={position === item.position ? 'primary' : 'default'}
            aria-current={position === item.position ? 'step' : undefined}
            aria-label={`第 ${item.position} 题${item.answered ? '，已填写' : ''}${item.reviewMarked ? '，待检查' : ''}`}
            disabled={busy}
            onClick={() => void move(item.position)}
          >
            {item.position}
            {item.answered ? ' ✓' : ''}
            {item.reviewMarked ? ' 待检查' : ''}
          </Button>
        ))}
      </nav>
    </>
  );
  return (
    <>
      {holder}
      {notice && (
        <Alert
          type="info"
          title={notice}
          className="identity-alert"
          closable
          onClose={() => setNotice('')}
        />
      )}
      {markError && (
        <Alert
          type="error"
          title={markError}
          description={`第 ${markPending?.position} 题的标记尚未确认。`}
          action={
            <Space>
              <Button disabled={busy} onClick={() => void saveMark()}>
                重试标记
              </Button>
              <Button disabled={busy} onClick={() => void rereadMark()}>
                刷新核对标记
              </Button>
            </Space>
          }
        />
      )}
      <div className="management-toolbar">
        <Link to="/my-exams">返回我的考试</Link>
        <Button onClick={() => void reload()} disabled={busy}>
          刷新状态
        </Button>
      </div>
      {error && (
        <Alert
          className="identity-alert"
          type="error"
          showIcon
          title={error}
          description="未保存的答案仍在当前页面，请勿关闭或刷新，恢复连接后重试。"
          action={<Button onClick={() => void reload()}>重试</Button>}
        />
      )}
      {!meta ? (
        <Skeleton paragraph={{ rows: 5 }} />
      ) : meta.status === 'submitted' ? (
        <Card title="交卷回执">
          <Alert
            type="success"
            showIcon
            title={meta.submitReason === 'timeout' ? '已到截止时间，系统已收卷' : '交卷成功'}
            description="答案已提交，不能修改。成绩发布后可查看。"
          />
          <Typography.Paragraph className="question-history">
            {meta.name} · 已填写 {meta.answeredCount} / {meta.items.length} 题
          </Typography.Paragraph>
          <Typography.Paragraph>
            交卷时间（北京）：{dateText(meta.submittedAt!)}
          </Typography.Paragraph>
          <Link to={`/my-exams/${meta.examId}/result`}>查看成绩</Link>
        </Card>
      ) : (
        <div className="attempt-layout">
          <div className="attempt-status" aria-label="作答状态">
            <Typography.Text strong className="attempt-status-name">
              {meta.name}
            </Typography.Text>
            <Tag color={remaining < 300 ? 'warning' : 'processing'}>
              剩余 {Math.floor(remaining / 60)} 分 {remaining % 60} 秒
            </Tag>
            <span role="status">{saveStatus}</span>
            {compact && <Button onClick={() => setNavigationOpen(true)}>打开答题卡</Button>}
          </div>
          <Card className="attempt-overview">
            <Typography.Paragraph type="secondary">
              截止时间（北京）：{dateText(meta.deadlineAt)}
            </Typography.Paragraph>
            <Alert
              type="info"
              showIcon
              title="答案自动保存，请确认显示“已保存”。关闭页面仍继续计时，到期自动提交已保存答案；断线时请勿关闭页面。"
            />
          </Card>
          {!compact && (
            <aside className="attempt-sidebar" aria-label="考试信息与题号">
              <Card title="答题卡">{navigation}</Card>
              {meta.instructions && (
                <Card>
                  <section aria-label="作答说明">
                    <Typography.Title level={5}>作答说明</Typography.Title>
                    <Typography.Paragraph className="question-text">
                      {meta.instructions}
                    </Typography.Paragraph>
                  </section>
                </Card>
              )}
            </aside>
          )}
          {compact && (
            <Drawer
              title="答题卡"
              open={navigationOpen}
              onClose={() => setNavigationOpen(false)}
              size="min(100vw, 378px)"
              destroyOnHidden
            >
              {navigation}
            </Drawer>
          )}
          <div className="attempt-work">
            <Space wrap className="attempt-review-actions">
              <Button disabled={busy || !!markPending} onClick={() => void saveMark()}>
                {meta.items.find((i) => i.position === position)?.reviewMarked
                  ? '取消待检查'
                  : '标记待检查'}
              </Button>
              <Button disabled={busy} onClick={() => void nextQuestion('unanswered')}>
                下一道未答题
              </Button>
              <Button disabled={busy} onClick={() => void nextQuestion('marked')}>
                下一道待检查题
              </Button>
            </Space>
            {compact && (
              <details className="attempt-instructions">
                <summary>作答说明与保存提示</summary>
                <p>答案自动保存，请确认显示“已保存”。断线时请勿关闭页面，到期只提交已保存答案。</p>
                <p>截止时间（北京）：{dateText(meta.deadlineAt)}</p>
                <p className="question-text">{meta.instructions}</p>
              </details>
            )}
            <QuestionEditor
              key={id + ':' + position}
              ref={editor}
              id={id!}
              position={position}
              locked={busy}
              onStatus={setSaveStatus}
              pendingMark={!!markPending}
              onSaved={() => void reload()}
              onClosed={() => void reload()}
            />
            <div className="attempt-actions">
              <Space wrap>
                <Button disabled={busy || position === 1} onClick={() => void move(position - 1)}>
                  上一题
                </Button>
                <Button
                  disabled={busy || position === meta.items.length}
                  onClick={() => void move(position + 1)}
                >
                  下一题
                </Button>
              </Space>
              <Button type="primary" loading={busy} onClick={() => void submit()}>
                交卷
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
function QuestionEditor({
  id,
  position,
  locked,
  onSaved,
  onClosed,
  onStatus,
  pendingMark,
  ref,
}: {
  id: string;
  position: number;
  locked: boolean;
  onSaved: () => void;
  onClosed: () => void;
  onStatus: (status: string) => void;
  pendingMark: boolean;
  ref: Ref<EditorHandle>;
}) {
  const [q, setQ] = useState<CandidateQuestion>(),
    [answer, setAnswer] = useState<CandidateAnswer>(null),
    [error, setError] = useState(''),
    [saving, setSaving] = useState(false),
    [clearing, setClearing] = useState(false),
    [dirty, setDirty] = useState(false),
    [conflict, setConflict] = useState(false),
    [retry, setRetry] = useState(0),
    [savedAt, setSavedAt] = useState<string | null>(null),
    [modal, holder] = Modal.useModal();
  const current = useRef<CandidateAnswer>(null),
    saved = useRef('null'),
    revision = useRef(0),
    inflight = useRef<Promise<boolean> | null>(null),
    pending = useRef<{ answer: CandidateAnswer; revision: number; mutationId: string } | null>(
      null,
    ),
    alive = useRef(true),
    callbacks = useRef({ onSaved, onClosed });
  useEffect(() => {
    callbacks.current = { onSaved, onClosed };
  }, [onSaved, onClosed]);
  useEffect(() => {
    let active = true;
    alive.current = true;
    void api<CandidateQuestion>(`/attempts/${id}/questions/${position}`)
      .then((next) => {
        if (!active) return;
        current.current = next.answer;
        saved.current = JSON.stringify(next.answer);
        revision.current = next.revision;
        pending.current = null;
        setAnswer(next.answer);
        setQ(next);
        setSavedAt(next.savedAt);
        setDirty(false);
        setConflict(false);
        setError('');
      })
      .catch((e) => {
        if (active) {
          setError((e as Error).message);
          if (e instanceof RequestError && e.code === 'ATTEMPT_CLOSED')
            callbacks.current.onClosed();
        }
      });
    return () => {
      active = false;
      alive.current = false;
    };
  }, [id, position, retry]);
  const flush = useCallback(() => {
    if (inflight.current) return inflight.current;
    if (conflict) return Promise.resolve(false);
    if (!pending.current && JSON.stringify(current.current) === saved.current)
      return Promise.resolve(true);
    if (!q) return Promise.resolve(false);
    const work = (async () => {
      setSaving(true);
      try {
        while (pending.current || JSON.stringify(current.current) !== saved.current) {
          const body = pending.current ?? {
            answer: current.current,
            revision: revision.current,
            mutationId: randomId(),
          };
          pending.current = body;
          const result = await api<{ revision: number; savedAt: string }>(
            `/attempts/${id}/questions/${position}`,
            'PUT',
            body,
          );
          revision.current = result.revision;
          saved.current = JSON.stringify(body.answer);
          pending.current = null;
          if (alive.current) {
            setSavedAt(result.savedAt);
            setDirty(JSON.stringify(current.current) !== saved.current);
            setError('');
          }
        }
        if (alive.current) callbacks.current.onSaved();
        return true;
      } catch (e) {
        if (alive.current) {
          setError((e as Error).message);
          if (e instanceof RequestError) {
            if (e.code === 'ANSWER_CONFLICT' || e.code === 'ANSWER_MUTATION_REUSED')
              setConflict(true);
            if (e.code === 'ATTEMPT_CLOSED') callbacks.current.onClosed();
          }
        }
        return false;
      } finally {
        if (alive.current) setSaving(false);
      }
    })();
    inflight.current = work;
    void work.finally(() => {
      inflight.current = null;
    });
    return work;
  }, [id, position, q, conflict]);
  useImperativeHandle(ref, () => ({ flush }), [flush]);
  useEffect(() => {
    onStatus(
      !q
        ? '正在读取答案…'
        : saving
          ? '正在保存…'
          : error
            ? '保存未确认，请重试'
            : dirty
              ? '尚未保存'
              : savedAt
                ? '已保存'
                : '尚未作答',
    );
  }, [q, saving, error, dirty, savedAt, onStatus]);
  useEffect(() => {
    if (!dirty || conflict) return;
    const timer = setTimeout(() => void flush(), 800);
    return () => clearTimeout(timer);
  }, [answer, dirty, conflict, flush]);
  function change(next: CandidateAnswer) {
    current.current = next;
    setAnswer(next);
    setDirty(pending.current !== null || JSON.stringify(next) !== saved.current);
  }
  async function clearAnswer() {
    if (locked || conflict || saving || clearing || !hasAnswer(current.current)) return;
    setClearing(true);
    try {
      const confirmed = await modal.confirm({
        title: '清空本题答案？',
        content: '确认后会自动保存为空答案。',
        okText: '确认清空',
        cancelText: '保留答案',
        autoFocusButton: 'cancel',
        okButtonProps: { danger: true },
      });
      if (confirmed && alive.current) change(null);
    } finally {
      if (alive.current) setClearing(false);
    }
  }
  async function reRead() {
    if (
      dirty &&
      !(await modal.confirm({
        title: '重新读取服务器答案？',
        content: '此页面尚未保存的输入会被丢弃。',
        okText: '重新读取',
        cancelText: '保留输入',
      }))
    )
      return;
    setQ(undefined);
    setRetry((v) => v + 1);
  }
  return (
    <Card
      className="question-history"
      title={`第 ${position} 题${q ? ' · ' + q.score + ' 分' : ''}`}
    >
      {holder}
      <UnsavedChangesGuard dirty={dirty || pendingMark} busy={saving || locked || clearing} />
      {error && (
        <Alert
          type="error"
          showIcon
          title={error}
          className="identity-alert"
          action={
            conflict || !q ? (
              <Button onClick={() => void reRead()}>重新读取</Button>
            ) : (
              <Button onClick={() => void flush()}>重试保存</Button>
            )
          }
        />
      )}
      {!q ? (
        <Skeleton paragraph={{ rows: 3 }} />
      ) : (
        <>
          <Typography.Paragraph className="question-text question-stem">
            {q.stem.replaceAll('[[blank]]', '（填空）')}
          </Typography.Paragraph>
          {q.images.map((i) => (
            <ExamImage key={i.id} id={id} image={i} />
          ))}
          <fieldset className="attempt-answer" disabled={locked || conflict || clearing}>
            <legend>你的答案</legend>
            {(q.content.type === 'single' || q.content.type === 'multiple') &&
              (q.content.type === 'single' ? (
                <Radio.Group
                  orientation="vertical"
                  value={answer?.type === 'single' ? answer.optionId : null}
                  onChange={(e) => change({ type: 'single', optionId: e.target.value })}
                  options={q.content.options.map((o) => ({ value: o.id, label: o.text }))}
                />
              ) : (
                <Space orientation="vertical">
                  {q.content.options.map((o) => (
                    <Checkbox
                      key={o.id}
                      checked={answer?.type === 'multiple' && answer.optionIds.includes(o.id)}
                      onChange={(e) => {
                        const ids = answer?.type === 'multiple' ? answer.optionIds : [];
                        change({
                          type: 'multiple',
                          optionIds: e.target.checked
                            ? [...ids, o.id]
                            : ids.filter((v) => v !== o.id),
                        });
                      }}
                    >
                      {o.text}
                    </Checkbox>
                  ))}
                </Space>
              ))}
            {q.content.type === 'boolean' && (
              <Radio.Group
                value={answer?.type === 'boolean' ? answer.value : null}
                options={[
                  { value: true, label: '正确' },
                  { value: false, label: '错误' },
                ]}
                onChange={(e) => change({ type: 'boolean', value: e.target.value })}
              />
            )}
            {q.content.type === 'blank' &&
              q.content.blanks.map((b, i) => (
                <div key={b.id} className="attempt-blank">
                  <label htmlFor={'blank-' + b.id}>第 {i + 1} 空</label>
                  <Input
                    id={'blank-' + b.id}
                    placeholder={`请输入第 ${i + 1} 空答案`}
                    maxLength={200}
                    value={
                      answer?.type === 'blank'
                        ? (answer.values.find((v) => v.id === b.id)?.value ?? '')
                        : ''
                    }
                    onChange={(e) => {
                      const values = answer?.type === 'blank' ? answer.values : [];
                      change({
                        type: 'blank',
                        values: [
                          ...values.filter((v) => v.id !== b.id),
                          { id: b.id, value: e.target.value },
                        ],
                      });
                    }}
                  />
                </div>
              ))}
            {q.content.type === 'essay' && (
              <Input.TextArea
                aria-label="简答题答案"
                placeholder="请在此输入答案"
                rows={8}
                maxLength={8000}
                showCount
                value={answer?.type === 'essay' ? answer.text : ''}
                onChange={(e) => change({ type: 'essay', text: e.target.value })}
              />
            )}
          </fieldset>
          <Space wrap className="question-history">
            <Button
              type="primary"
              loading={saving}
              disabled={locked || conflict || (!dirty && !error)}
              onClick={() => void flush()}
            >
              保存答案
            </Button>
            <Button
              disabled={locked || conflict || saving || clearing || !hasAnswer(answer)}
              onClick={() => void clearAnswer()}
            >
              清空本题
            </Button>
            <Typography.Text
              aria-live="polite"
              type={error ? 'danger' : dirty ? 'warning' : 'secondary'}
            >
              {saving
                ? '正在保存…'
                : error
                  ? '保存未确认，请重试'
                  : dirty
                    ? '尚未保存'
                    : savedAt
                      ? '已保存 · ' + dateText(savedAt)
                      : '尚未作答'}
            </Typography.Text>
          </Space>
        </>
      )}
    </Card>
  );
}
function ExamImage({ id, image }: { id: string; image: { id: string; alt: string } }) {
  const [failed, setFailed] = useState(false),
    [retry, setRetry] = useState(0);
  return failed ? (
    <Alert
      type="error"
      title={'图片暂时不可用：' + image.alt}
      action={
        <Button
          onClick={() => {
            setFailed(false);
            setRetry((v) => v + 1);
          }}
        >
          重试图片
        </Button>
      }
    />
  ) : (
    <img
      className="question-image"
      src={`/api/v1/attempts/${id}/images/${image.id}?retry=${retry}`}
      alt={image.alt}
      onError={() => setFailed(true)}
    />
  );
}
