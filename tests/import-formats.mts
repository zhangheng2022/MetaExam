import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  parseWorkbook,
  makeTemplate,
  QUESTION_SHEETS,
} from '../packages/db/dist/question-workbook.js';
const require = createRequire(path.resolve('packages/db/package.json'));
const XLSX: typeof import('xlsx') = require('xlsx');
const { unzipSync, zipSync, strFromU8, strToU8 } = require('fflate');
export const workbookBytes = (book: import('xlsx').WorkBook): Buffer =>
  XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
export function setCell(sheet: import('xlsx').WorkSheet, address: string, value: unknown) {
  const cell =
    value && typeof value === 'object' && !(value instanceof Date)
      ? (value as { formula?: string; result?: number; text?: string; hyperlink?: string })
      : null;
  const actual = cell?.formula
    ? { t: 'n', f: cell.formula, v: cell.result ?? 0 }
    : cell?.hyperlink
      ? { t: 's', v: cell.text, l: { Target: cell.hyperlink } }
      : value;
  XLSX.utils.sheet_add_aoa(sheet, [[actual]], { origin: address });
}
export type FixtureRow = { sheet: string; values: unknown[] };
export const exampleRows: FixtureRow[] = [
  {
    sheet: '单选题',
    values: [
      '一加一等于几？',
      2,
      3,
      '',
      '',
      '',
      '',
      '',
      '',
      'A',
      '计算加法',
      '容易',
      '加法',
      '基础',
    ],
  },
  {
    sheet: '多选题',
    values: ['选择偶数', 2, 3, 4, '', '', '', '', '', 'A|C', '', 3, '整数', '基础'],
  },
  { sheet: '判断题', values: ['零是偶数', '正确', '', '容易', '整数', ''] },
  {
    sheet: '填空题',
    values: ['一加一是 [[blank]]', 2, ...Array(19).fill(''), '否', '是', '', 2, '加法', ''],
  },
  { sheet: '简答题', values: ['说明你的计算步骤', '列式后计算', '', 3, '加法', ''] },
];
// Synthetic official-format data, never the user's questions or a legacy converter.
export function officialWorkbook(rows: FixtureRow[] = exampleRows) {
  const book = XLSX.utils.book_new();
  for (const spec of QUESTION_SHEETS)
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[...spec.headers]]), spec.name);
  for (const row of rows)
    XLSX.utils.sheet_add_aoa(book.Sheets[row.sheet]!, [row.values], { origin: -1 });
  return book;
}
export async function workbook(rows: FixtureRow[] = exampleRows) {
  return workbookBytes(officialWorkbook(rows));
}
export async function verifyImportFormats() {
  const templateBytes = await makeTemplate();
  const template = XLSX.read(templateBytes, { type: 'buffer', cellStyles: true, cellNF: true });
  const templateZip = unzipSync(templateBytes);
  assert.deepEqual(template.SheetNames, ['填写说明', ...QUESTION_SHEETS.map((s) => s.name)]);
  for (const [index] of QUESTION_SHEETS.entries()) {
    const xml = strFromU8(templateZip[`xl/worksheets/sheet${index + 2}.xml`]);
    assert.match(xml, /ySplit="1"/);
    assert.match(xml, /style="1"/);
    assert.match(xml, /<dataValidation /);
  }
  assert.match(strFromU8(templateZip['xl/styles.xml']), /FF1677FF/);
  assert.match(strFromU8(templateZip['xl/styles.xml']), /numFmtId="49"/);
  await assert.rejects(parseWorkbook(await makeTemplate()), /EMPTY_WORKBOOK/);
  const rows = await parseWorkbook(await workbook());
  assert.deepEqual(
    rows.map((r) => r.rowNumber),
    [2, 2, 2, 2, 2],
  );
  assert.equal(new Set(rows.map((r) => r.rowKey)).size, 5);
  assert.deepEqual(
    rows.map((r) => r.question?.content.type),
    ['single', 'multiple', 'boolean', 'blank', 'essay'],
  );
  assert.ok(
    rows.every((r) => !r.errors.length),
    JSON.stringify(rows),
  );
  const levels = [
    '很容易',
    '容易',
    '中等',
    '困难',
    '很困难',
    1,
    2,
    3,
    4,
    5,
    '1',
    '2',
    '3',
    '4',
    '5',
    '',
  ];
  assert.deepEqual(
    (
      await parseWorkbook(
        await workbook(
          levels.map((level) => ({ sheet: '判断题', values: ['难度测试', '正确', '', level] })),
        ),
      )
    ).map((r) => r.question?.difficulty),
    levels.map((_, i) => (i === 15 ? 3 : (i % 5) + 1)),
  );
  const numeric = officialWorkbook([
    { sheet: '单选题', values: ['数字保真', '001', '002', '', '', '', '', '', '', 'A'] },
  ]);
  let parsed = await parseWorkbook(workbookBytes(numeric));
  const content = parsed[0]!.question!.content;
  assert.ok(content.type === 'single' && content.options[0]!.text === '001');
  for (const [number, expected] of [
    [0, '0'],
    [-2.5, '-2.5'],
    [100, '100'],
    [0.0000001, '0.0000001'],
    [999999999999999, '999999999999999'],
    [1.23456789012345, '1.23456789012345'],
  ] as const) {
    const report = await parseWorkbook(
      await workbook([
        { sheet: '简答题', values: [number, number, number, 3, number, number] },
        { sheet: '填空题', values: ['数字 [[blank]]', number] },
      ]),
    );
    assert.ok(
      report.every((r) => !r.errors.length),
      JSON.stringify(report),
    );
    const essay = report.find((r) => r.questionType === 'essay')!.question!;
    assert.equal(essay.stem, expected);
    assert.equal(essay.explanation, expected);
    assert.deepEqual(essay.knowledgePoints, [expected]);
    assert.deepEqual(essay.tags, [expected]);
    assert.ok(essay.content.type === 'essay' && essay.content.referenceAnswer === expected);
    const fill = report.find((r) => r.questionType === 'blank')!.question!.content;
    assert.ok(fill.type === 'blank' && fill.blanks[0]!.answers[0] === expected);
  }
  for (const format of ['General', '@', '0', '0.00', '#,##0.00']) {
    const book = officialWorkbook([{ sheet: '简答题', values: ['小数', 1234.5] }]);
    book.Sheets['简答题']!['B2'].z = format;
    const row = (await parseWorkbook(workbookBytes(book)))[0]!;
    assert.deepEqual(row.errors, []);
    assert.ok(
      row.question?.content.type === 'essay' && row.question.content.referenceAnswer === '1234.5',
    );
  }
  for (const value of [
    1000000000000000,
    9007199254740992,
    1.234567890123456,
    true,
    new Date('2026-01-01'),
  ]) {
    const book = officialWorkbook([exampleRows[0]!]);
    setCell(book.Sheets['单选题']!, 'B2', value);
    const row = (await parseWorkbook(workbookBytes(book)))[0]!;
    assert.equal(row.question, null);
    assert.equal(row.errors.length, 1, 'invalid cell must not cascade into missing-option errors');
    assert.match(row.errors[0]!, /单选题!B2/);
  }
  const longText = '001234567890123456789';
  const longRow = (
    await parseWorkbook(await workbook([{ sheet: '简答题', values: ['编号', longText] }]))
  )[0]!;
  assert.ok(
    longRow.question?.content.type === 'essay' &&
      longRow.question.content.referenceAnswer === longText,
  );
  for (const format of ['0%', '$0.00', '0.00E+00']) {
    const book = officialWorkbook([exampleRows[0]!]);
    book.Sheets['单选题']!['B2'].z = format;
    const row = (await parseWorkbook(workbookBytes(book)))[0]!;
    assert.equal(row.question, null);
    assert.match(row.errors[0]!, /特殊格式/);
  }
  setCell(numeric.Sheets['单选题']!, 'B2', 1);
  numeric.Sheets['单选题']!['B2'].z = '000';
  parsed = await parseWorkbook(workbookBytes(numeric));
  assert.equal(parsed[0]!.question, null);
  assert.match(parsed[0]!.errors.join(';'), /单选题!B2.*文本/);
  const blank = officialWorkbook([
    { sheet: '填空题', values: ['编号 [[blank]]；英文 [[blank]]', '001', ' Hello '] },
  ]);
  parsed = await parseWorkbook(workbookBytes(blank));
  const fill = parsed[0]!.question!.content;
  assert.ok(fill.type === 'blank');
  assert.deepEqual(
    fill.blanks.map((b) => b.answers),
    [['001'], [' Hello ']],
  );
  assert.equal(fill.caseSensitive, false);
  assert.equal(fill.trimWhitespace, true);
  setCell(blank.Sheets['填空题']!, 'W2', '否');
  assert.equal((await parseWorkbook(workbookBytes(blank)))[0]!.errors.length, 0);
  setCell(blank.Sheets['填空题']!, 'D2', '多余');
  assert.match(
    (await parseWorkbook(workbookBytes(blank)))[0]!.errors.join(';'),
    /填空题!D2.*没有对应/,
  );
  setCell(blank.Sheets['填空题']!, 'B2', '');
  assert.match(
    (await parseWorkbook(workbookBytes(blank)))[0]!.errors.join(';'),
    /填空题!B2.*标准答案/,
  );
  const styled = officialWorkbook([exampleRows[2]!]);
  styled.Sheets['判断题']!['ZZ999'] = { t: 'z', v: undefined, s: { font: { bold: true } } };
  styled.Sheets['判断题']!['!ref'] = 'A1:ZZ999';
  setCell(styled.Sheets['判断题']!, 'A600', '  ');
  assert.equal((await parseWorkbook(workbookBytes(styled))).length, 1);
  const limits = [
    ...Array.from({ length: 250 }, () => exampleRows[0]!),
    ...Array.from({ length: 250 }, () => exampleRows[2]!),
  ];
  assert.equal((await parseWorkbook(await workbook(limits))).length, 500);
  await assert.rejects(
    parseWorkbook(await workbook([...limits, exampleRows[4]!])),
    /INVALID_WORKBOOK/,
  );
  for (const [sheet, cell, value, pattern] of [
    ['单选题', 'J2', 'A|B', /单选题/],
    ['单选题', 'J2', 'Z', /有效选项/],
    ['单选题', 'B2', '', /连续填写/],
    ['单选题', 'C2', '2', /重复/],
    ['判断题', 'B2', '是', /正确或错误/],
    ['判断题', 'D2', '未知', /难度/],
    ['判断题', 'A2', { formula: '1+1', result: 2 }, /公式/],
    ['判断题', 'A2', new Date(), /文本/],
  ] as const) {
    const book = officialWorkbook();
    setCell(book.Sheets[sheet]!, cell, value);
    const report = await parseWorkbook(workbookBytes(book));
    const row = report.find((r) => r.sheetName === sheet)!;
    assert.equal(row.question, null);
    assert.match(row.errors.join(';'), pattern);
  }
  for (const kind of [
    'extra',
    'unknown',
    'hidden-sheet',
    'hidden-column',
    'merge',
    'link',
    'note-formula',
    'image',
  ]) {
    const book = officialWorkbook();
    const sheet = book.Sheets['判断题']!;
    if (kind === 'extra') setCell(sheet, 'Z2', '额外');
    if (kind === 'unknown')
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['不可丢弃']]), '其他');
    if (kind === 'hidden-sheet')
      book.Workbook = {
        Sheets: book.SheetNames.map((name) => ({ name, Hidden: name === '判断题' ? 1 : 0 })),
      };
    if (kind === 'hidden-column') sheet['!cols'] = [{ hidden: true }];
    if (kind === 'merge') sheet['!merges'] = [XLSX.utils.decode_range('A2:B2')];
    if (kind === 'link') setCell(sheet, 'A2', { text: '链接', hyperlink: 'https://example.com' });
    if (kind === 'note-formula')
      XLSX.utils.book_append_sheet(
        book,
        XLSX.utils.aoa_to_sheet([[{ t: 'n', f: '1+1', v: 2 }]]),
        '填写说明',
      );
    let bytes = workbookBytes(book);
    if (kind === 'image') {
      const zip = unzipSync(bytes);
      zip['xl/media/image1.png'] = strToU8('test');
      bytes = Buffer.from(zipSync(zip));
    }
    await assert.rejects(parseWorkbook(bytes), /INVALID_WORKBOOK/, kind);
  }
  const formulaHeader = officialWorkbook();
  formulaHeader.Sheets['单选题']!['A1'] = { t: 's', f: '"题干"', v: '题干' };
  await assert.rejects(parseWorkbook(workbookBytes(formulaHeader)), /INVALID_TEMPLATE/);
  for (const part of [
    'xl/vbaProject.bin',
    'xl/externalLinks/externalLink1.xml',
    'xl/embeddings/object1.xml',
  ]) {
    const zip = unzipSync(workbookBytes(officialWorkbook()));
    zip[part] = strToU8('forbidden');
    await assert.rejects(parseWorkbook(Buffer.from(zipSync(zip))), /INVALID_WORKBOOK/);
  }
  const oversized = unzipSync(workbookBytes(officialWorkbook()));
  oversized['xl/oversized.xml'] = new Uint8Array(8 * 1024 * 1024 + 1).fill(32);
  await assert.rejects(parseWorkbook(Buffer.from(zipSync(oversized))), /INVALID_WORKBOOK/);
  const hidden = officialWorkbook();
  hidden.Sheets['判断题']!['!rows'] = [{}, { hidden: true }];
  assert.match((await parseWorkbook(workbookBytes(hidden)))[2]!.errors.join(';'), /隐藏/);
  for (const headers of [
    ['题型', '题干', '选项A', '选项B', '答案', '难度'],
    ['题目ID', '题目类型', '题目难度', '题目描述'],
  ]) {
    const legacy = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(legacy, XLSX.utils.aoa_to_sheet([headers, ['旧题']]), '题目');
    await assert.rejects(parseWorkbook(workbookBytes(legacy)), /INVALID_TEMPLATE/);
  }
  console.log(
    'PASS V2 five sheets, text fidelity, defaults, source locations, blank rules, total 500/501, styles and unsafe/legacy rejection',
  );
}
