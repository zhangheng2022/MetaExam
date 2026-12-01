import { questionDifficulties, questionDifficultyName } from '@metaexam/contracts';
import { randomId } from '../uuid';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  ConfigProvider,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from '@metaexam/ui';
import {
  questionInputSchema,
  type QuestionContent,
  type QuestionDetail,
  type QuestionInput,
  type QuestionSuggestions,
} from '@metaexam/contracts';
import { Editor, FormValidationError } from '../management/common';
import { api } from '../api';
import { ImageEditor, QuestionImage } from './images';
export const typeOptions = [
  { value: 'single', label: '单选题' },
  { value: 'multiple', label: '多选题' },
  { value: 'boolean', label: '判断题' },
  { value: 'blank', label: '填空题' },
  { value: 'essay', label: '简答题' },
];
export const typeName = (type: string) => typeOptions.find((o) => o.value === type)?.label ?? type;
function initialContent(type: QuestionContent['type']): QuestionContent {
  if (type === 'single' || type === 'multiple')
    return {
      type,
      options: [
        { id: randomId(), text: '' },
        { id: randomId(), text: '' },
      ],
      answer: [],
    };
  if (type === 'boolean') return { type, answer: true };
  if (type === 'blank')
    return {
      type,
      blanks: [{ id: randomId(), answers: [''] }],
      caseSensitive: false,
      trimWhitespace: true,
    };
  return { type, referenceAnswer: '' };
}
function ContentEditor({
  id,
  value,
  onChange,
}: {
  id?: string;
  value: QuestionContent;
  onChange?: (v: QuestionContent) => void;
}) {
  const [modal, holder] = Modal.useModal();
  const { componentDisabled } = ConfigProvider.useConfig();
  const form = Form.useFormInstance();
  const change = (v: QuestionContent) => {
    if (!componentDisabled) onChange?.(v);
  };
  return (
    <div id={id} tabIndex={-1} className="question-fields">
      {holder}
      <div>
        <Typography.Paragraph>题型</Typography.Paragraph>
        <Select
          aria-label="题型"
          placeholder="请选择题型"
          value={value.type}
          options={typeOptions}
          className="question-type"
          onChange={(type) => {
            if (type !== value.type)
              modal.confirm({
                title: '切换题型？',
                content: '当前选项和答案将被清空，题干与解析保留。',
                okText: '切换题型',
                cancelText: '保留当前题型',
                onOk: () => change(initialContent(type)),
              });
          }}
        />
      </div>
      {(value.type === 'single' || value.type === 'multiple') && (
        <>
          <Typography.Paragraph type="secondary">
            填写 2～8 个不同选项。
            {value.type === 'single' ? '选择一个正确答案。' : '至少选择两个正确答案，全对得分。'}
          </Typography.Paragraph>
          {value.options.map((o, i) => (
            <div key={o.id} className="question-option">
              <Input.TextArea
                aria-label={`选项 ${String.fromCharCode(65 + i)}`}
                placeholder={`选项 ${String.fromCharCode(65 + i)}`}
                value={o.text}
                maxLength={2000}
                autoSize={{ minRows: 1, maxRows: 4 }}
                onChange={(e) =>
                  change({
                    ...value,
                    options: value.options.map((x) =>
                      x.id === o.id ? { ...x, text: e.target.value } : x,
                    ),
                  })
                }
              />
              <Button
                danger
                aria-label={`移除选项 ${String.fromCharCode(65 + i)}`}
                disabled={componentDisabled || value.options.length <= 2}
                onClick={() =>
                  change({
                    ...value,
                    options: value.options.filter((x) => x.id !== o.id),
                    answer: value.answer.filter((id) => id !== o.id),
                  })
                }
              >
                移除
              </Button>
            </div>
          ))}
          <Button
            disabled={componentDisabled || value.options.length >= 8}
            onClick={() =>
              change({
                ...value,
                options: [...value.options, { id: randomId(), text: '' }],
              })
            }
          >
            添加选项
          </Button>
          <div>
            <Typography.Paragraph>正确答案</Typography.Paragraph>
            <Select
              aria-label="正确答案"
              placeholder={value.type === 'multiple' ? '请选择至少两个正确答案' : '请选择正确答案'}
              className="question-answer"
              mode={value.type === 'multiple' ? 'multiple' : undefined}
              value={value.type === 'multiple' ? value.answer : value.answer[0]}
              onChange={(v) => change({ ...value, answer: Array.isArray(v) ? v : [v] })}
              options={value.options.map((o, i) => ({
                value: o.id,
                label: `${String.fromCharCode(65 + i)}. ${o.text.slice(0, 60) || '待填写'}`,
              }))}
            />
          </div>
        </>
      )}
      {value.type === 'boolean' && (
        <Select
          aria-label="判断答案"
          placeholder="请选择判断答案"
          value={value.answer ? 'true' : 'false'}
          options={[
            { value: 'true', label: '正确' },
            { value: 'false', label: '错误' },
          ]}
          onChange={(v) => change({ ...value, answer: v === 'true' })}
        />
      )}
      {value.type === 'blank' && (
        <>
          <Alert
            type="info"
            showIcon
            title="按空位顺序填写答案"
            description="在题干中用 [[blank]] 标记每个空位。每行一个可接受答案，空位与标记数量须相同。"
          />
          {value.blanks.map((b, i) => (
            <div key={b.id} className="question-option">
              <Input.TextArea
                aria-label={`第 ${i + 1} 空答案`}
                placeholder={`第 ${i + 1} 空答案，每行一个候选`}
                value={b.answers.join('\n')}
                onChange={(e) =>
                  change({
                    ...value,
                    blanks: value.blanks.map((x) =>
                      x.id === b.id ? { ...x, answers: e.target.value.split('\n') } : x,
                    ),
                  })
                }
                autoSize={{ minRows: 2, maxRows: 5 }}
              />
              <Button
                danger
                disabled={componentDisabled || value.blanks.length <= 1}
                onClick={() => {
                  let index = -1;
                  form.setFieldValue(
                    'stem',
                    String(form.getFieldValue('stem') ?? '').replace(/\[\[blank\]\]/g, (marker) =>
                      ++index === i ? '' : marker,
                    ),
                  );
                  change({ ...value, blanks: value.blanks.filter((x) => x.id !== b.id) });
                }}
              >
                移除空位
              </Button>
            </div>
          ))}
          <Button
            disabled={componentDisabled || value.blanks.length >= 20}
            onClick={() => {
              const stem = String(form.getFieldValue('stem') ?? '');
              if ((stem.match(/\[\[blank\]\]/g) ?? []).length <= value.blanks.length)
                form.setFieldValue('stem', stem + '[[blank]]');
              change({
                ...value,
                blanks: [...value.blanks, { id: randomId(), answers: [''] }],
              });
            }}
          >
            添加空位
          </Button>
          <Space wrap>
            <Switch
              checked={value.caseSensitive}
              onChange={(v) => change({ ...value, caseSensitive: v })}
              aria-label="区分大小写"
            />
            区分大小写
            <Switch
              checked={value.trimWhitespace}
              onChange={(v) => change({ ...value, trimWhitespace: v })}
              aria-label="忽略答案首尾空白"
            />
            忽略答案首尾空白
          </Space>
        </>
      )}
      {value.type === 'essay' && (
        <Input.TextArea
          aria-label="参考答案"
          placeholder="参考答案与评分要点；简答题后续人工评分"
          value={value.referenceAnswer}
          maxLength={8000}
          rows={5}
          onChange={(e) => change({ ...value, referenceAnswer: e.target.value })}
        />
      )}
    </div>
  );
}
function StemEditor({
  value = '',
  onChange,
  id,
}: {
  value?: string;
  onChange?: (value: string) => void;
  id?: string;
}) {
  const form = Form.useFormInstance();
  const content = Form.useWatch('content', form) as QuestionContent | undefined;
  const cursor = useRef(0);
  const { componentDisabled } = ConfigProvider.useConfig();
  const count = (value.match(/\[\[blank\]\]/g) ?? []).length;
  function insert() {
    if (content?.type !== 'blank' || componentDisabled || count >= 20) return;
    let at = Math.min(cursor.current, value.length);
    for (const marker of value.matchAll(/\[\[blank\]\]/g))
      if (at > marker.index && at < marker.index + marker[0].length)
        at = marker.index + marker[0].length;
    const index = (value.slice(0, at).match(/\[\[blank\]\]/g) ?? []).length;
    const blanks = [...content.blanks];
    if (!(count === 0 && blanks.length === 1))
      blanks.splice(index, 0, { id: randomId(), answers: [''] });
    form.setFieldValue('content', { ...content, blanks });
    onChange?.(value.slice(0, at) + '[[blank]]' + value.slice(at));
    cursor.current = at + 9;
  }
  return (
    <>
      <Input.TextArea
        id={id}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        onSelect={(e) => {
          cursor.current = e.currentTarget.selectionStart;
        }}
        rows={4}
        maxLength={8000}
        showCount
        placeholder="输入题目正文"
      />
      {content?.type === 'blank' && (
        <Space wrap>
          <Button
            disabled={componentDisabled || count >= 20 || value.length + 9 > 8000}
            onClick={insert}
          >
            插入空位
          </Button>
          <Typography.Text type={count === content.blanks.length ? 'secondary' : 'danger'}>
            题干 {count} 个空位 · 答案 {content.blanks.length} 项
            {count !== content.blanks.length
              ? `，按顺序对应时，第 ${Math.min(count, content.blanks.length) + 1} 空起缺少${count < content.blanks.length ? '题干标记' : '答案项'}，请检查标记和答案顺序`
              : ''}
          </Typography.Text>
        </Space>
      )}
    </>
  );
}
export function QuestionEditor({
  bankId,
  detail,
  done,
  close,
}: {
  bankId: string;
  detail?: QuestionDetail;
  done: () => void;
  close: () => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [suggestions, setSuggestions] = useState<QuestionSuggestions>({
    tags: [],
    knowledgePoints: [],
  });
  const [suggestionError, setSuggestionError] = useState('');
  const [suggestionRetry, setSuggestionRetry] = useState(0);
  useEffect(() => {
    let active = true;
    void api<QuestionSuggestions>(`/question-banks/${bankId}/suggestions`)
      .then((v) => {
        if (active) {
          setSuggestions(v);
          setSuggestionError('');
        }
      })
      .catch(() => {
        if (active) setSuggestionError('已有标签读取失败，仍可手工输入。');
      });
    return () => {
      active = false;
    };
  }, [bankId, suggestionRetry]);
  const [initial] = useState(
    () =>
      detail?.current.question ?? {
        stem: '',
        content: initialContent('single'),
        explanation: '',
        difficulty: 3,
        tags: [],
        knowledgePoints: [],
      },
  );
  return (
    <Editor
      externalBusy={uploading}
      size={720}
      title={detail ? '编辑题目 · 保存为新版本' : '录入题目'}
      initialValues={initial}
      close={close}
      done={done}
      save={async (values) => {
        const parsed = questionInputSchema.safeParse(values);
        if (!parsed.success) {
          const fields = new Map<string, string[]>();
          for (const issue of parsed.error.issues) {
            const name = String(issue.path[0] ?? 'stem');
            const path = issue.path;
            const prefix =
              path[1] === 'options' && typeof path[2] === 'number'
                ? `选项 ${String.fromCharCode(65 + path[2])}：`
                : path[1] === 'blanks' && typeof path[2] === 'number'
                  ? `第 ${path[2] + 1} 空：`
                  : '';
            fields.set(name, [...(fields.get(name) ?? []), prefix + issue.message]);
          }
          throw new FormValidationError([...fields].map(([name, errors]) => ({ name, errors })));
        }
        if (new TextEncoder().encode(JSON.stringify(parsed.data)).length > 48000)
          throw new Error('题目内容过长，请缩短题干、选项或解析（总计不超过 48 KB）。');
        const url = `/question-banks/${bankId}/questions`;
        return detail
          ? api(url + '/' + detail.id, 'PATCH', {
              revision: detail.revision,
              question: parsed.data,
            })
          : api(url, 'POST', parsed.data);
      }}
    >
      <Form.Item name="stem" label="题干" rules={[{ required: true, message: '请填写题干' }]}>
        <StemEditor />
      </Form.Item>
      <Form.Item name="content" label="题型与答案">
        <ContentEditor value={initial.content} />
      </Form.Item>
      <Form.Item name="images" label="题目图片">
        <ImageEditor bankId={bankId} onBusy={setUploading} />
      </Form.Item>
      <Form.Item name="difficulty" label="难度" rules={[{ required: true }]}>
        <Select placeholder="请选择难度" options={questionDifficulties} />
      </Form.Item>
      <Form.Item name="knowledgePoints" label="知识点" extra="输入后按回车添加，最多 10 个。">
        <Select
          mode="tags"
          maxCount={10}
          options={suggestions.knowledgePoints.map((value) => ({ value, label: value }))}
          placeholder="输入后按回车添加，最多 10 个"
        />
      </Form.Item>
      <Form.Item name="tags" label="标签" extra="输入后按回车添加，最多 10 个。">
        <Select
          mode="tags"
          maxCount={10}
          options={suggestions.tags.map((value) => ({ value, label: value }))}
          placeholder="输入后按回车添加，最多 10 个"
        />
      </Form.Item>
      <Form.Item name="explanation" label="解析">
        <Input.TextArea rows={3} maxLength={8000} placeholder="选填，输入解题思路或答案解析" />
      </Form.Item>
      {suggestionError && (
        <Alert
          type="warning"
          title={suggestionError}
          action={<Button onClick={() => setSuggestionRetry((v) => v + 1)}>重试</Button>}
        />
      )}
    </Editor>
  );
}
export function QuestionPreview({
  question,
  bankId,
}: {
  question: QuestionInput;
  bankId?: string;
}) {
  const c = question.content;
  return (
    <div className="question-preview">
      <Space wrap>
        <Tag color="blue">{typeName(c.type)}</Tag>
        <Tag>难度：{questionDifficultyName(question.difficulty)}</Tag>
        {question.tags.map((t) => (
          <Tag key={t}>{t}</Tag>
        ))}
      </Space>
      <Typography.Paragraph className="question-text">{question.stem}</Typography.Paragraph>
      {bankId &&
        question.images?.map((image) => (
          <QuestionImage key={image.id} bankId={bankId} {...image} />
        ))}
      {(c.type === 'single' || c.type === 'multiple') && (
        <>
          {c.options.map((o, i) => (
            <Typography.Paragraph key={o.id} className="question-text">
              {String.fromCharCode(65 + i)}. {o.text}
            </Typography.Paragraph>
          ))}
          <Card size="small" title="正确答案">
            {c.options
              .flatMap((o, i) => (c.answer.includes(o.id) ? [String.fromCharCode(65 + i)] : []))
              .join('、')}
          </Card>
        </>
      )}
      {c.type === 'boolean' && (
        <Card size="small" title="正确答案">
          {c.answer ? '正确' : '错误'}
        </Card>
      )}
      {c.type === 'blank' && (
        <Card size="small" title="填空答案">
          {c.blanks.map((b, i) => (
            <Typography.Paragraph key={b.id}>
              第 {i + 1} 空：{b.answers.join(' / ')}
            </Typography.Paragraph>
          ))}
          <Typography.Text type="secondary">
            {c.caseSensitive ? '区分' : '不区分'}大小写；{c.trimWhitespace ? '忽略' : '保留'}
            首尾空白
          </Typography.Text>
        </Card>
      )}
      {c.type === 'essay' && (
        <Card size="small" title="参考答案（人工评分）">
          <Typography.Paragraph className="question-text">{c.referenceAnswer}</Typography.Paragraph>
        </Card>
      )}
      <Card size="small" title="解析">
        <Typography.Paragraph className="question-text">
          {question.explanation || '暂无解析'}
        </Typography.Paragraph>
      </Card>
      {question.knowledgePoints.length > 0 && (
        <Typography.Paragraph>知识点：{question.knowledgePoints.join('、')}</Typography.Paragraph>
      )}
    </div>
  );
}
