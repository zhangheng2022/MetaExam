import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  parseWorkbook,
  makeTemplate,
  QUESTION_HEADERS,
  questionTemplate,
} from '../../packages/db/dist/question-workbook.js';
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
export type FixtureRow = { type: string; values: unknown[] };
export function fixtureRow(
  type: string,
  stem: unknown,
  answer: unknown,
  options: unknown[] = [],
  difficulty: unknown = '',
): FixtureRow {
  return {
    type,
    values: [
      stem,
      ...Array.from({ length: 8 }, (_, i) => options[i] ?? ''),
      answer,
      '',
      difficulty,
      '',
      '',
      '',
      '',
    ],
  };
}
export const exampleRows: FixtureRow[] = [
  fixtureRow('单选题', '一加一等于几？', 'A', [2, 3], '容易'),
  fixtureRow('多选题', '选择偶数', 'A|C', [2, 3, 4], 3),
  fixtureRow('判断题', '零是偶数', '正确', [], '容易'),
  fixtureRow('填空题', '编号 [[blank]]，英文 [[blank]]', '001\nHello', [], 2),
  fixtureRow('简答题', '说明你的计算步骤', '列式后计算', [], 3),
];
// Synthetic V3 workbooks, never user questions or legacy conversion logic.
export function officialWorkbook(rows: FixtureRow[] = exampleRows) {
  const { book } = questionTemplate();
  for (const row of rows)
    XLSX.utils.sheet_add_aoa(book.Sheets['题库']!, [[row.type, ...row.values]], { origin: -1 });
  return book;
}
export async function workbook(rows: FixtureRow[] = exampleRows) {
  return workbookBytes(officialWorkbook(rows));
}
export async function verifyImportFormats() {
  const templateBytes = await makeTemplate();
  const template = XLSX.read(templateBytes, { type: 'buffer', cellStyles: true, cellNF: true });
  const zip = unzipSync(templateBytes);
  assert.deepEqual(template.SheetNames, ['填写说明', '题库']);
  assert.equal(QUESTION_HEADERS.length, 17);
  assert.deepEqual(XLSX.utils.sheet_to_json(template.Sheets['题库']!, { header: 1 }), [
    QUESTION_HEADERS,
  ]);
  const xml = strFromU8(zip['xl/worksheets/sheet2.xml']);
  assert.match(xml, /ySplit="1"/);
  assert.match(xml, /style="1"/);
  assert.match(xml, /单选题,多选题,判断题,填空题,简答题/);
  assert.match(strFromU8(zip['xl/styles.xml']), /horizontal="center" vertical="center"/);
  assert.match(strFromU8(zip['xl/styles.xml']), /FF1677FF/);
  await assert.rejects(parseWorkbook(templateBytes), /EMPTY_WORKBOOK/);
  const rows = await parseWorkbook(await workbook());
  assert.deepEqual(
    rows.map((r) => r.rowNumber),
    [2, 3, 4, 5, 6],
  );
  assert.deepEqual(
    rows.map((r) => r.sheetName),
    Array(5).fill('题库'),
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
  const mixed = await parseWorkbook(
    await workbook([exampleRows[4]!, exampleRows[0]!, exampleRows[2]!]),
  );
  assert.deepEqual(
    mixed.map((r) => r.questionType),
    ['essay', 'single', 'boolean'],
  );
  const keywordCases = [
    ['单选文本题', 0],
    ['普通单选题', 0],
    [' \t单　选\r\n文本题 ', 0],
    ['多选文本题', 1],
    ['多选选择题', 1],
    ['文本判断题', 2],
    ['普通填空题', 3],
    ['简答文本题', 4],
    ['问答题', 4],
    ['简答与问答题', 4],
  ] as const;
  const recognized = await parseWorkbook(
    await workbook(keywordCases.map(([type, index]) => ({ ...exampleRows[index]!, type }))),
  );
  recognized.forEach((row, i) => {
    const expected = rows[keywordCases[i]![1]]!;
    assert.deepEqual(row.errors, [], keywordCases[i]![0]);
    assert.equal(row.questionType, expected.questionType);
    assert.equal(row.question?.stem, expected.question?.stem);
    assert.equal(row.question?.content.type, expected.questionType);
  });
  for (const original of ['', '　\r\n', '选择题', '单项选择题', '未知', '单选/多选', '判断填空']) {
    const bytes = await workbook([{ ...exampleRows[0]!, type: original }]);
    const row = (await parseWorkbook(bytes))[0]!;
    // XLSX round trips may normalize CRLF; report the cell value as read, before keyword cleanup.
    const cellValue = XLSX.read(bytes, { type: 'buffer' }).Sheets['题库']!['A2']?.v ?? '';
    assert.equal(row.questionType, null);
    assert.equal(row.question, null);
    assert.equal(row.errors.length, 1, 'unrecognized type must not cause secondary answer errors');
    assert.match(row.errors[0]!, /题库!A2（题型）/);
    assert.ok(row.errors[0]!.includes(JSON.stringify(cellValue)));
    assert.match(
      row.errors[0]!,
      ['单选/多选', '判断填空'].includes(original)
        ? /题型不明确/
        : /请包含关键词：单选、多选、判断、填空、简答或问答/,
    );
  }
  assert.ok(
    XLSX.utils
      .sheet_to_json(template.Sheets['填写说明']!, { header: 1 })
      .some((row) => JSON.stringify(row).includes('题型按关键词识别')),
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
        await workbook(levels.map((level) => fixtureRow('判断题', '难度', '正确', [], level))),
      )
    ).map((r) => r.question?.difficulty),
    levels.map((_, i) => (i === 15 ? 3 : (i % 5) + 1)),
  );
  for (const [number, expected] of [
    [0, '0'],
    [-2.5, '-2.5'],
    [100, '100'],
    [0.0000001, '0.0000001'],
    [999999999999999, '999999999999999'],
    [1.23456789012345, '1.23456789012345'],
  ] as const) {
    const row = fixtureRow('简答题', number, number);
    row.values[10] = number;
    row.values[12] = number;
    row.values[13] = number;
    const report = await parseWorkbook(
      await workbook([row, fixtureRow('填空题', '数字 [[blank]]', number)]),
    );
    assert.ok(
      report.every((r) => !r.errors.length),
      JSON.stringify(report),
    );
    const essay = report[0]!.question!;
    assert.equal(essay.stem, expected);
    assert.equal(essay.explanation, expected);
    assert.deepEqual(essay.knowledgePoints, [expected]);
    assert.deepEqual(essay.tags, [expected]);
    assert.ok(essay.content.type === 'essay' && essay.content.referenceAnswer === expected);
    const fill = report[1]!.question!.content;
    assert.ok(fill.type === 'blank' && fill.blanks[0]!.answers[0] === expected);
  }
  for (const format of ['General', '@', '0', '0.00', '#,##0.00']) {
    const book = officialWorkbook([fixtureRow('简答题', '小数', 1234.5)]);
    book.Sheets['题库']!['K2'].z = format;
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
    { formula: '1+1', result: 2 },
  ]) {
    const book = officialWorkbook([exampleRows[0]!]);
    setCell(book.Sheets['题库']!, 'C2', value);
    const row = (await parseWorkbook(workbookBytes(book)))[0]!;
    assert.equal(row.question, null);
    assert.equal(row.errors.length, 1);
    assert.match(row.errors[0]!, /题库!C2/);
  }
  for (const format of ['000', '0%', '$0.00', '0.00E+00']) {
    const book = officialWorkbook([exampleRows[0]!]);
    book.Sheets['题库']!['C2'].z = format;
    const row = (await parseWorkbook(workbookBytes(book)))[0]!;
    assert.equal(row.question, null);
    assert.match(row.errors[0]!, /特殊格式/);
  }
  const longText = '001234567890123456789';
  const longRow = (
    await parseWorkbook(await workbook([fixtureRow('简答题', '编号', longText)]))
  )[0]!;
  assert.ok(
    longRow.question?.content.type === 'essay' &&
      longRow.question.content.referenceAnswer === longText,
  );
  for (const separator of ['\n', '\r\n', '\r']) {
    const book = officialWorkbook([
      fixtureRow('填空题', '编号 [[blank]]；英文 [[blank]]', '001' + separator + ' Hello '),
    ]);
    setCell(book.Sheets['题库']!, 'Q2', '否');
    const row = (await parseWorkbook(workbookBytes(book)))[0]!;
    assert.deepEqual(row.errors, []);
    const content = row.question!.content;
    assert.ok(content.type === 'blank');
    assert.deepEqual(
      content.blanks.map((b) => b.answers),
      [['001'], [' Hello ']],
    );
    assert.equal(content.caseSensitive, false);
    assert.equal(content.trimWhitespace, false);
  }
  const blankDefault = (await parseWorkbook(await workbook([exampleRows[3]!])))[0]!.question!
    .content;
  assert.ok(
    blankDefault.type === 'blank' && !blankDefault.caseSensitive && blankDefault.trimWhitespace,
  );
  for (const answer of ['one', 'one\n', '\none', 'one\n\ntwo', 'one\ntwo\n']) {
    const row = (
      await parseWorkbook(await workbook([fixtureRow('填空题', '[[blank]] [[blank]]', answer)]))
    )[0]!;
    assert.equal(row.question, null);
    assert.match(row.errors.join(';'), /题库!K2/);
  }
  for (const count of [20, 21]) {
    const row = (
      await parseWorkbook(
        await workbook([
          fixtureRow(
            '填空题',
            Array(count).fill('[[blank]]').join(' '),
            Array(count).fill('a').join('\n'),
          ),
        ]),
      )
    )[0]!;
    assert.equal(row.errors.length === 0, count === 20);
  }
  const essay = (
    await parseWorkbook(await workbook([fixtureRow('简答题', '步骤', '第一步\n第二步')]))
  )[0]!.question!.content;
  assert.ok(essay.type === 'essay' && essay.referenceAnswer === '第一步\n第二步');
  for (const [type, cell, value, pattern] of [
    ['单选题', 'K2', 'A|B', /题库!K2/],
    ['单选题', 'K2', 'Z', /有效选项/],
    ['单选题', 'C2', '', /连续填写/],
    ['单选题', 'D2', '2', /重复/],
    ['判断题', 'K2', '是', /正确或错误/],
    ['判断题', 'M2', '未知', /难度/],
    ['判断题', 'C2', 2, /非选择题/],
    ['简答题', 'P2', '否', /仅适用于填空题/],
    ['单选题', 'Q2', '是', /仅适用于填空题/],
    ['填空题', 'P2', 'maybe', /填写是或否/],
    ['单选题', 'A2', '未知', /题型/],
    ['单选题', 'A2', '', /题型/],
  ] as const) {
    const book = officialWorkbook([exampleRows.find((r) => r.type === type)!]);
    setCell(book.Sheets['题库']!, cell, value);
    const row = (await parseWorkbook(workbookBytes(book)))[0]!;
    assert.equal(row.question, null);
    assert.match(row.errors.join(';'), pattern);
  }
  const styled = officialWorkbook([exampleRows[2]!]);
  styled.Sheets['题库']!['ZZ999'] = { t: 'z', v: undefined, s: { font: { bold: true } } };
  styled.Sheets['题库']!['!ref'] = 'A1:ZZ999';
  setCell(styled.Sheets['题库']!, 'B600', '  ');
  assert.equal((await parseWorkbook(workbookBytes(styled))).length, 1);
  const limits = Array.from({ length: 500 }, (_, i) => exampleRows[i % 5]!);
  assert.equal((await parseWorkbook(await workbook(limits))).length, 500);
  await assert.rejects(
    parseWorkbook(await workbook([...limits, exampleRows[4]!])),
    /INVALID_WORKBOOK/,
  );
  for (const kind of [
    'extra',
    'hidden-sheet',
    'hidden-column',
    'merge',
    'link',
    'note-formula',
    'note-hidden',
    'note-link',
    'note-merge',
    'image',
  ]) {
    const book = officialWorkbook(),
      sheet = book.Sheets['题库']!,
      notes = book.Sheets['填写说明']!;
    if (kind === 'extra') setCell(sheet, 'R2', '额外');
    if (kind === 'hidden-sheet')
      book.Workbook = {
        Sheets: book.SheetNames.map((name) => ({ name, Hidden: name === '题库' ? 1 : 0 })),
      };
    if (kind === 'hidden-column') sheet['!cols'] = [{ hidden: true }];
    if (kind === 'merge') sheet['!merges'] = [XLSX.utils.decode_range('A2:B2')];
    if (kind === 'link') setCell(sheet, 'B2', { text: '链接', hyperlink: 'https://example.com' });
    if (kind === 'note-formula') setCell(notes, 'A2', { formula: '1+1', result: 2 });
    if (kind === 'note-hidden') notes['!rows'] = [{}, { hidden: true }];
    if (kind === 'note-link')
      setCell(notes, 'A2', { text: '链接', hyperlink: 'https://example.com' });
    if (kind === 'note-merge') notes['!merges'] = [XLSX.utils.decode_range('A2:B2')];
    let bytes = workbookBytes(book);
    if (kind === 'image') {
      const files = unzipSync(bytes);
      files['xl/media/image1.png'] = strToU8('test');
      bytes = Buffer.from(zipSync(files));
    }
    await assert.rejects(parseWorkbook(bytes), /INVALID_WORKBOOK/, kind);
  }
  for (const kind of [
    'extra-empty',
    'extra-data',
    'missing-notes',
    'rename',
    'header-formula',
    'old-five',
    'old-single',
  ]) {
    const book = officialWorkbook();
    if (kind.startsWith('extra'))
      XLSX.utils.book_append_sheet(
        book,
        XLSX.utils.aoa_to_sheet(kind === 'extra-data' ? [['data']] : []),
        '其他',
      );
    if (kind === 'missing-notes') {
      book.SheetNames.shift();
      delete book.Sheets['填写说明'];
    }
    if (kind === 'rename') {
      book.Sheets['问题'] = book.Sheets['题库']!;
      delete book.Sheets['题库'];
      book.SheetNames[1] = '问题';
    }
    if (kind === 'header-formula') book.Sheets['题库']!['A1'] = { t: 's', f: '"题型"', v: '题型' };
    if (kind === 'old-five') {
      book.SheetNames = ['填写说明'];
      delete book.Sheets['题库'];
      for (const type of ['单选题', '多选题', '判断题', '填空题', '简答题'])
        XLSX.utils.book_append_sheet(
          book,
          XLSX.utils.aoa_to_sheet([
            ['题干', '正确答案'],
            ['旧题', '正确'],
          ]),
          type,
        );
    }
    if (kind === 'old-single')
      book.Sheets['题库'] = XLSX.utils.aoa_to_sheet([
        ['题型', '题干', '答案', '难度'],
        ['判断', '旧题', '正确', 2],
      ]);
    await assert.rejects(parseWorkbook(workbookBytes(book)), /INVALID_TEMPLATE/, kind);
  }
  for (const part of [
    'xl/vbaProject.bin',
    'xl/externalLinks/externalLink1.xml',
    'xl/embeddings/object1.xml',
  ]) {
    const files = unzipSync(workbookBytes(officialWorkbook()));
    files[part] = strToU8('forbidden');
    await assert.rejects(parseWorkbook(Buffer.from(zipSync(files))), /INVALID_WORKBOOK/);
  }
  const oversized = unzipSync(workbookBytes(officialWorkbook()));
  oversized['xl/oversized.xml'] = new Uint8Array(8 * 1024 * 1024 + 1).fill(32);
  await assert.rejects(parseWorkbook(Buffer.from(zipSync(oversized))), /INVALID_WORKBOOK/);
  const hidden = officialWorkbook();
  hidden.Sheets['题库']!['!rows'] = [{}, { hidden: true }];
  assert.match((await parseWorkbook(workbookBytes(hidden)))[0]!.errors.join(';'), /隐藏/);
  console.log(
    'PASS V3 single question sheet, five types, numeric fidelity, newline answers, 500/501, source errors, instructions isolation and unsafe/legacy rejection',
  );
}
