import { randomUUID } from 'node:crypto';
import {
  XLSX,
  writeWorkbook,
  readWorkbook,
  populatedRows,
  hasCellContent,
  type SheetLayout,
} from './spreadsheet';
import { questionDifficulties, questionInputSchema, type ImportRow } from '@metaexam/contracts';
import { validateArchive } from './workbook-archive';

export const QUESTION_TYPES = [
  { label: '单选题', type: 'single', keywords: ['单选'] },
  { label: '多选题', type: 'multiple', keywords: ['多选'] },
  { label: '判断题', type: 'boolean', keywords: ['判断'] },
  { label: '填空题', type: 'blank', keywords: ['填空'] },
  { label: '简答题', type: 'essay', keywords: ['简答', '问答'] },
] as const;
export const QUESTION_HEADERS = [
  '题型',
  '题干',
  ...Array.from({ length: 8 }, (_, i) => `选项${String.fromCharCode(65 + i)}`),
  '正确答案',
  '解析',
  '难度',
  '知识点',
  '标签',
  '区分大小写',
  '忽略首尾空白',
];

export function questionTemplate() {
  const book = XLSX.utils.book_new();
  const notes = [
    'MetaExam 官方题库模板 V3 · 单表填写五种题型',
    '保留“填写说明”和“题库”两页及题库首行表头、列顺序；在题库每行填写一道题，通过题型列选择题型。本页示例不参与导入。',
    '最多 500 道非空题目，文件最大 2 MiB。空白行和只有样式的单元格不计数。',
    '蓝色表头中粗体为必填：题型、题干、正确答案。选择题还需至少连续填写选项 A、B，非选择题的选项列必须留空。',
    '题型按关键词识别：包含单选、多选、判断、填空、简答或问答即可；例如单选文本题、多选文本题。识别时忽略空白字符，简答与问答属于同一题型；包含不同题型关键词时须修正，不自动猜测。下拉仍提供标准名称。',
    '普通整数、小数按实际值转为文本，不保留千分位和末尾小数零。001 等编号、超过 15 位的长数字及百分比等特殊格式请直接填写文本；已丢失的前导零或精度无法恢复。',
    '难度：很容易=1、容易=2、中等=3、困难=4、很困难=5；也可填数字 1～5，留空默认中等。',
    '单选题示例：题型“单选题”；题干“选出偶数”；选项 A 为 2、B 为 3；正确答案为 A。选项从 A 连续填写，最多到 H。',
    '多选题示例：题型“多选题”；题干“选择偶数”；选项 A 为 2、B 为 3、C 为 4；正确答案为 A|C，至少选两个。',
    '判断题示例：题型“判断题”；题干“零是偶数”；正确答案为“正确”（或“错误”），选项留空。',
    '填空题示例：题型“填空题”；题干“编号 [[blank]]，英文 [[blank]]”；正确答案第一行为 001，按 Alt+Enter 换行后第二行为 Hello。每空一行，最多 20 空；不能有空答案行。',
    '填空每空一个标准答案，答案本身不能包含换行；其他候选答案在入库后编辑。区分大小写默认否、忽略首尾空白默认是；这两列仅供填空题使用，其他题型须留空。',
    '简答题示例：题型“简答题”；题干“说明加法计算步骤”；正确答案填写参考答案“列式后计算”，允许在同一单元格换行。',
    '解析、知识点、标签可留空；多个知识点或标签用 | 分隔，例如“整数|加法”。',
    '不支持公式、链接、合并单元格、隐藏数据、嵌入图片、宏及外部引用，说明页同样适用。不能添加其他工作表或在题库固定列以外存放数据。图片入库后添加。',
    '只接受 V3 模板；旧五表模板和更早格式请重新整理。上传后先预检，再确认整批入库；错误修正后重传，默认跳过重复题，不覆盖已有题目。',
  ];
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet(notes.map((line) => [line])),
    '填写说明',
  );
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([QUESTION_HEADERS]), '题库');
  const layouts: SheetLayout[] = [
    { widths: [110], title: true, rowHeight: 64, textColumns: [1] },
    {
      widths: QUESTION_HEADERS.map((header) =>
        ['题干', '解析', '正确答案'].includes(header) ? 42 : 18,
      ),
      textColumns: QUESTION_HEADERS.map((_, index) => index + 1),
      required: [1, 2, 11],
      validations: [
        { column: 1, values: QUESTION_TYPES.map((t) => t.label), prompt: '选择题型，每行一道题' },
        {
          column: 13,
          values: questionDifficulties.map((d) => d.label),
          prompt: '选择中文难度或填写数字 1～5；留空为中等',
        },
        { column: 16, values: ['是', '否'], prompt: '仅填空题可填，默认否' },
        { column: 17, values: ['是', '否'], prompt: '仅填空题可填，默认是' },
      ],
    },
  ];
  return { book, layouts };
}
export async function makeTemplate() {
  const { book, layouts } = questionTemplate();
  return writeWorkbook(book, layouts);
}

function numericText(value: number, format: string | number | undefined): string | null {
  const digits = String(Math.abs(value)).split('e')[0]!.replace('.', '').replace(/^0+/, '');
  if (!Number.isFinite(value) || Math.abs(value) >= 1e15 || digits.length > 15) return null;
  // Do not silently reinterpret formatted codes, percentages, currencies or dates.
  if (
    format !== undefined &&
    (typeof format !== 'string' || !/^(General|@|(?:#,##)?0(?:\.0+)?)$/i.test(format))
  )
    return null;
  return value.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 15 });
}

export async function parseWorkbook(data: Buffer): Promise<ImportRow[]> {
  if (!data.length || data.length > 2 * 1024 * 1024) throw new Error('INVALID_WORKBOOK');
  await validateArchive(data);
  const book = readWorkbook(data);
  if (
    book.SheetNames.length !== 2 ||
    !['填写说明', '题库'].every((name) => book.SheetNames.includes(name))
  )
    throw new Error('INVALID_TEMPLATE');
  const spec = { name: '题库', headers: QUESTION_HEADERS };
  {
    const sheet = book.Sheets[spec.name];
    if (
      !sheet ||
      !spec.headers.every((header, index) => {
        const cell = sheet[XLSX.utils.encode_cell({ r: 0, c: index })] as
          | XLSX.CellObject
          | undefined;
        return (
          cell?.t === 's' &&
          cell.v === header &&
          cell.f === undefined &&
          cell.F === undefined &&
          !cell.l
        );
      })
    )
      throw new Error('INVALID_TEMPLATE');
  }
  // Check every sheet, including instructions, so unsupported data cannot hide outside the import area.
  for (const [index, name] of book.SheetNames.entries()) {
    const sheet = book.Sheets[name]!;
    if (
      book.Workbook?.Sheets?.[index]?.Hidden ||
      sheet['!rows']?.[0]?.hidden ||
      sheet['!merges']?.length
    )
      throw new Error('INVALID_WORKBOOK');
    const isQuestions = name === '题库';
    for (const address of Object.keys(sheet)) {
      if (!/^[A-Z]+[1-9]\d*$/.test(address)) continue;
      const cell = sheet[address] as XLSX.CellObject;
      if (!hasCellContent(cell)) continue;
      const { r, c } = XLSX.utils.decode_cell(address);
      if ((isQuestions && c >= QUESTION_HEADERS.length) || sheet['!cols']?.[c]?.hidden)
        throw new Error('INVALID_WORKBOOK');
      if (
        name === '填写说明' &&
        (sheet['!rows']?.[r]?.hidden || cell.f !== undefined || cell.F !== undefined || cell.l)
      )
        throw new Error('INVALID_WORKBOOK');
    }
  }
  const result: ImportRow[] = [];
  {
    const sheet = book.Sheets[spec.name]!;
    for (const rowNumber of populatedRows(sheet)) {
      if (rowNumber === 1) continue;
      if (result.length >= 500) throw new Error('INVALID_WORKBOOK');
      const errors: string[] = [];
      const location = (header: string) =>
        `${spec.name}!${XLSX.utils.encode_cell({ r: rowNumber - 1, c: spec.headers.indexOf(header) })}（${header}）`;
      const error = (header: string, message: string) =>
        errors.push(`${location(header)}：${message}`);
      const values: Record<string, string> = {};
      spec.headers.forEach((header, index) => {
        const cell = sheet[XLSX.utils.encode_cell({ r: rowNumber - 1, c: index })] as
          | XLSX.CellObject
          | undefined;
        const value =
          cell?.f !== undefined || cell?.F !== undefined || cell?.l || cell?.t === 'e'
            ? { invalid: true }
            : cell?.t === 'z'
              ? undefined
              : cell?.v;
        if (value === null || value === undefined) values[header] = '';
        else if (typeof value === 'string') {
          values[header] = String(value);
          if (values[header]!.length > 16000) error(header, '内容过长');
        } else if (typeof value === 'number' && cell?.t === 'n') {
          const text = numericText(value, cell.z);
          values[header] = text ?? '';
          if (text === null) error(header, '数字过长、精度过高或使用特殊格式，请按原文填写为文本');
        } else {
          values[header] = '';
          error(header, '请填写文本或普通整数、小数，不支持日期、布尔值、错误值、公式或链接');
        }
      });
      if (sheet['!rows']?.[rowNumber - 1]?.hidden) error('题干', '不支持隐藏的数据行');
      const value = (header: string) => values[header] ?? '';
      const typeText = value('题型').replace(/\s+/gu, '');
      const matches = QUESTION_TYPES.filter((t) =>
        t.keywords.some((keyword) => typeText.includes(keyword)),
      );
      const type = matches.length === 1 ? matches[0]!.type : null;
      if (!type && !errors.some((message) => message.startsWith(location('题型')))) {
        const original = JSON.stringify(value('题型').slice(0, 120));
        error(
          '题型',
          matches.length > 1
            ? `题型不明确，原始填写值 ${original} 同时包含不同题型关键词：${matches.map((t) => t.label).join('、')}`
            : `未识别题型，原始填写值 ${original}；请包含关键词：单选、多选、判断、填空、简答或问答`,
        );
      }
      // A rejected cell is not an empty option/answer. Report the source error
      // before semantic checks to avoid misleading chains of missing-field errors.
      if (errors.length) {
        result.push({
          rowKey: `${result.length + 1}`,
          sheetName: spec.name,
          rowNumber,
          questionType: type,
          stemPreview: value('题干').slice(0, 120),
          question: null,
          errors: errors.slice(0, 20),
          duplicate: false,
          questionId: null,
        });
        continue;
      }
      let content: unknown;
      if (type !== 'single' && type !== 'multiple')
        for (const header of QUESTION_HEADERS.slice(2, 10))
          if (value(header).trim()) error(header, '非选择题的选项列必须留空');
      if (type !== 'blank')
        for (const header of ['区分大小写', '忽略首尾空白'])
          if (value(header).trim()) error(header, '此列仅适用于填空题，其他题型必须留空');
      if (type === 'single' || type === 'multiple') {
        const options = Array.from({ length: 8 }, (_, i) => ({
          id: randomUUID(),
          text: value(`选项${String.fromCharCode(65 + i)}`).trim(),
        }));
        const nonempty = options.filter((option) => option.text);
        if (options.slice(0, nonempty.length).some((option) => !option.text))
          error('选项A', '选项必须从 A 开始连续填写');
        const letters = value('正确答案').trim().toUpperCase().split('|');
        if (
          letters.some(
            (letter) => !/^[A-H]$/.test(letter) || !options[letter.charCodeAt(0) - 65]?.text,
          )
        )
          error('正确答案', '答案须用有效选项字母，以 | 分隔');
        content = {
          type,
          options: nonempty,
          answer: letters.flatMap((letter) => options[letter.charCodeAt(0) - 65]?.id ?? []),
        };
      } else if (type === 'boolean') {
        const answer = value('正确答案').trim();
        if (!['正确', '错误'].includes(answer)) error('正确答案', '填写正确或错误');
        content = { type, answer: answer === '正确' };
      } else if (type === 'essay') content = { type, referenceAnswer: value('正确答案') };
      else {
        const count = value('题干').split('[[blank]]').length - 1;
        if (count < 1 || count > 20) error('题干', '使用 1～20 个 [[blank]] 标记');
        const answers = value('正确答案').replace(/\r\n?/g, '\n').split('\n');
        if (answers.length !== count)
          error('正确答案', '答案行数须与 [[blank]] 数量一致，每空一行');
        if (answers.some((answer) => !answer.trim()))
          error('正确答案', '每空须填写标准答案，不能包含空答案行');
        const flag = (header: string, fallback: boolean) => {
          const text = value(header).trim();
          if (!text) return fallback;
          if (!['是', '否'].includes(text)) error(header, '填写是或否');
          return text === '是';
        };
        content = {
          type,
          blanks: Array.from({ length: Math.min(count, 20) }, (_, i) => ({
            id: randomUUID(),
            answers: [answers[i] ?? ''],
          })),
          caseSensitive: flag('区分大小写', false),
          trimWhitespace: flag('忽略首尾空白', true),
        };
      }
      const difficultyText = value('难度').trim();
      const difficulty = !difficultyText
        ? 3
        : (questionDifficulties.find((d) => d.label === difficultyText)?.value ??
          (/^[1-5]$/.test(difficultyText) ? Number(difficultyText) : 0));
      if (!difficulty) error('难度', '填写很容易、容易、中等、困难、很困难或数字 1～5');
      const split = (text: string) =>
        text.trim() ? text.split('|').map((part) => part.trim()) : [];
      const parsed = questionInputSchema.safeParse({
        stem: value('题干'),
        content,
        explanation: value('解析'),
        difficulty,
        knowledgePoints: split(value('知识点')),
        tags: split(value('标签')),
      });
      if (!parsed.success)
        for (const issue of parsed.error.issues) {
          let field =
            (
              {
                stem: '题干',
                difficulty: '难度',
                explanation: '解析',
                knowledgePoints: '知识点',
                tags: '标签',
              } as Record<string, string>
            )[String(issue.path[0])] ?? '题干';
          if (issue.path[0] === 'content') {
            if (issue.path[1] === 'options')
              field = `选项${String.fromCharCode(65 + (typeof issue.path[2] === 'number' ? issue.path[2] : 0))}`;
            else if (type === 'single' || type === 'multiple') field = '正确答案';
            else if (type === 'essay') field = '正确答案';
            else if (type === 'boolean') field = '正确答案';
            else if (issue.path[1] === 'blanks') field = '正确答案';
          }
          error(field, issue.message);
        }
      result.push({
        rowKey: `${result.length + 1}`,
        sheetName: spec.name,
        rowNumber,
        questionType: type,
        stemPreview: value('题干').slice(0, 120),
        question: parsed.success && !errors.length ? parsed.data : null,
        errors: errors.slice(0, 20),
        duplicate: false,
        questionId: null,
      });
    }
  }
  if (!result.length) throw new Error('EMPTY_WORKBOOK');
  return result;
}
