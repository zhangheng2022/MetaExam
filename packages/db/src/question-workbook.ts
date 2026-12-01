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

const metadata = ['解析', '难度', '知识点', '标签'];
const choices = [
  '题干',
  ...Array.from({ length: 8 }, (_, i) => `选项${String.fromCharCode(65 + i)}`),
  '正确选项',
  ...metadata,
];
export const QUESTION_SHEETS = [
  { name: '单选题', type: 'single', headers: choices },
  { name: '多选题', type: 'multiple', headers: choices },
  { name: '判断题', type: 'boolean', headers: ['题干', '正确答案', ...metadata] },
  {
    name: '填空题',
    type: 'blank',
    headers: [
      '题干',
      ...Array.from({ length: 20 }, (_, i) => `答案${i + 1}`),
      '区分大小写',
      '忽略首尾空白',
      ...metadata,
    ],
  },
  { name: '简答题', type: 'essay', headers: ['题干', '参考答案', ...metadata] },
] as const;

export function questionTemplate() {
  const book = XLSX.utils.book_new();
  const notes = [
    'MetaExam 官方题库模板 V2 · 五种题型分工作表填写',
    '请保留五张题型表的名称、首行表头与列顺序；不用的题型表可以留空。示例只在本说明中，不会导入。',
    '五张表合计最多 500 道非空题目，文件最大 2 MiB。空白行和只有样式的单元格不计数。',
    '蓝色表头中粗体为必填：题干；选择题的选项 A、B 和正确选项；判断题的正确答案；简答题的参考答案。填空答案按空格数量填写。',
    '题干、选项和答案支持普通整数、小数，按实际数值转为文本（不保留千分位和末尾小数零）。001 等编号、超过 15 位的长数字及百分比等特殊显示内容请直接填写文本；已丢失的前导零或精度无法恢复。',
    '难度下拉：很容易=1、容易=2、中等=3、困难=4、很困难=5；也可填数字 1～5，留空默认中等。与题库和按条件抽题保持一致。',
    '单选题示例：题干“选出偶数”；选项 A“2”、B“3”；正确选项“A”。选项从 A 连续填写，最多到 H。',
    '多选题示例：题干“选出偶数”；选项 A“2”、B“3”、C“4”；正确选项“A|C”，至少选两个。',
    '判断题示例：题干“零是偶数”；正确答案选择“正确”（或“错误”）。',
    '填空题示例：题干“编号是 [[blank]]，英文是 [[blank]]”；答案1“001”、答案2“Hello”；最多 20 空，每空一个标准答案。其他候选答案在入库后编辑。',
    '填空规则使用“是／否”：区分大小写留空为否，忽略首尾空白留空为是。若不忽略首尾空白，答案中的空白会原样保留。',
    '简答题示例：题干“说明加法计算步骤”；参考答案“列式后计算”。',
    '解析、知识点、标签可留空；多个知识点或标签用 | 分隔，如“整数|加法”。',
    '不支持公式、链接、合并单元格、隐藏数据、嵌入图片、宏和外部引用。额外列或未知工作表不能存放数据。图片在入库后添加。',
    '只接受本模板，旧单表和旧 15 列文件请重新整理。上传后先预检，再确认整批入库；错误须修正后重传，默认跳过重复题，不覆盖已有题目。',
  ];
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet(notes.map((line) => [line])),
    '填写说明',
  );
  const layouts: SheetLayout[] = [{ widths: [110], title: true, rowHeight: 64, textColumns: [1] }];
  for (const spec of QUESTION_SHEETS) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[...spec.headers]]), spec.name);
    layouts.push({
      widths: spec.headers.map((header) =>
        ['题干', '解析', '参考答案'].includes(header) ? 42 : 18,
      ),
      textColumns: spec.headers.map((_, index) => index + 1),
      required: spec.headers.flatMap((header, index) =>
        ['题干', '选项A', '选项B', '正确选项', '正确答案', '参考答案'].includes(header)
          ? [index + 1]
          : [],
      ),
      validations: ['难度', '正确答案', '区分大小写', '忽略首尾空白']
        .filter((header) => spec.headers.includes(header))
        .map((header) => ({
          column: spec.headers.indexOf(header) + 1,
          values:
            header === '难度'
              ? questionDifficulties.map((d) => d.label)
              : header === '正确答案'
                ? ['正确', '错误']
                : ['是', '否'],
          prompt:
            header === '难度'
              ? '选择中文难度或填写数字 1～5；空值为中等'
              : '从列表选择；可留空使用默认值',
        })),
    });
  }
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
  for (const spec of QUESTION_SHEETS) {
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
    const spec = QUESTION_SHEETS.find((item) => item.name === name);
    for (const address of Object.keys(sheet)) {
      if (!/^[A-Z]+[1-9]\d*$/.test(address)) continue;
      const cell = sheet[address] as XLSX.CellObject;
      if (!hasCellContent(cell)) continue;
      const { r, c } = XLSX.utils.decode_cell(address);
      if (
        (!spec && name !== '填写说明') ||
        (spec && c >= spec.headers.length) ||
        sheet['!cols']?.[c]?.hidden
      )
        throw new Error('INVALID_WORKBOOK');
      if (
        name === '填写说明' &&
        (sheet['!rows']?.[r]?.hidden || cell.f !== undefined || cell.F !== undefined || cell.l)
      )
        throw new Error('INVALID_WORKBOOK');
    }
  }
  const result: ImportRow[] = [];
  for (const spec of QUESTION_SHEETS) {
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
      // A rejected cell is not an empty option/answer. Report the source error
      // before semantic checks to avoid misleading chains of missing-field errors.
      if (errors.length) {
        result.push({
          rowKey: `${result.length + 1}`,
          sheetName: spec.name,
          rowNumber,
          questionType: spec.type,
          stemPreview: value('题干').slice(0, 120),
          question: null,
          errors: errors.slice(0, 20),
          duplicate: false,
          questionId: null,
        });
        continue;
      }
      let content: unknown;
      const type = spec.type;
      if (type === 'single' || type === 'multiple') {
        const options = Array.from({ length: 8 }, (_, i) => ({
          id: randomUUID(),
          text: value(`选项${String.fromCharCode(65 + i)}`).trim(),
        }));
        const nonempty = options.filter((option) => option.text);
        if (options.slice(0, nonempty.length).some((option) => !option.text))
          error('选项A', '选项必须从 A 开始连续填写');
        const letters = value('正确选项').trim().toUpperCase().split('|');
        if (
          letters.some(
            (letter) => !/^[A-H]$/.test(letter) || !options[letter.charCodeAt(0) - 65]?.text,
          )
        )
          error('正确选项', '答案须用有效选项字母，以 | 分隔');
        content = {
          type,
          options: nonempty,
          answer: letters.flatMap((letter) => options[letter.charCodeAt(0) - 65]?.id ?? []),
        };
      } else if (type === 'boolean') {
        const answer = value('正确答案').trim();
        if (!['正确', '错误'].includes(answer)) error('正确答案', '填写正确或错误');
        content = { type, answer: answer === '正确' };
      } else if (type === 'essay') content = { type, referenceAnswer: value('参考答案') };
      else {
        const count = value('题干').split('[[blank]]').length - 1;
        if (count < 1 || count > 20) error('题干', '使用 1～20 个 [[blank]] 标记');
        for (let i = 1; i <= 20; i++) {
          if (i <= count && !value(`答案${i}`).trim())
            error(`答案${i}`, '请填写对应空格的标准答案');
          if (i > count && value(`答案${i}`).trim())
            error(`答案${i}`, '没有对应的 [[blank]]，请删除多余答案');
        }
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
            answers: [value(`答案${i + 1}`)],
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
            else if (type === 'single' || type === 'multiple') field = '正确选项';
            else if (type === 'essay') field = '参考答案';
            else if (type === 'boolean') field = '正确答案';
            else if (issue.path[1] === 'blanks')
              field = `答案${typeof issue.path[2] === 'number' ? issue.path[2] + 1 : 1}`;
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
