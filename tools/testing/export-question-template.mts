import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  makeTemplate,
  parseWorkbook,
  questionTemplate,
  QUESTION_HEADERS,
} from '../../packages/db/dist/question-workbook.js';
import { XLSX, writeWorkbook } from '../../packages/db/dist/spreadsheet.js';

const directory = path.resolve('artifacts/question-template-v3');
await mkdir(directory, { recursive: true });
const blank = await makeTemplate();
await assert.rejects(parseWorkbook(blank), /EMPTY_WORKBOOK/);
await writeFile(path.join(directory, 'MetaExam-题库模板-V3.xlsx'), blank);
const { book, layouts } = questionTemplate();
const examples: Record<string, string | number>[] = [
  { 题型: '单选题', 题干: '一加一等于几？', 选项A: 2, 选项B: 3, 正确答案: 'A', 难度: '容易' },
  { 题型: '多选题', 题干: '选择偶数', 选项A: 2, 选项B: 3, 选项C: 4, 正确答案: 'A|C', 难度: '中等' },
  { 题型: '判断题', 题干: '零是偶数', 正确答案: '正确' },
  {
    题型: '填空题',
    题干: '编号 [[blank]]，英文 [[blank]]',
    正确答案: '001\nHello',
    区分大小写: '否',
    忽略首尾空白: '是',
  },
  { 题型: '简答题', 题干: '说明加法计算步骤', 正确答案: '第一步：列式\n第二步：计算' },
];
XLSX.utils.sheet_add_aoa(
  book.Sheets['题库']!,
  examples.map((row) => QUESTION_HEADERS.map((header) => row[header] ?? '')),
  { origin: 'A2' },
);
const sample = writeWorkbook(book, layouts);
const report = await parseWorkbook(sample);
assert.equal(report.length, 5);
assert.ok(report.every((row) => row.question && row.errors.length === 0));
await writeFile(path.join(directory, 'MetaExam-题库合成示例-V3.xlsx'), sample);
console.log('V3_TEMPLATE_AND_SYNTHETIC_EXAMPLE_VALIDATED: ' + directory);
