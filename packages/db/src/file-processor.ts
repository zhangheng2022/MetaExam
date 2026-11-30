import { parentPort, workerData } from 'node:worker_threads';
import { XLSX, writeWorkbook, readWorkbook, populatedRows } from './spreadsheet';
import { resultWorkbook } from './result-workbook';
import sharp from 'sharp';
import type { AccountImportInput } from '@metaexam/contracts';
import { validateArchive } from './workbook-archive';
import { makeTemplate, parseWorkbook } from './question-workbook';
export { makeTemplate, parseWorkbook } from './question-workbook';
export async function normalizeImage(data: Buffer) {
  if (
    !data.length ||
    data.length > 2 * 1024 * 1024 ||
    !(
      data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
      (data[0] === 255 && data[1] === 216)
    )
  )
    throw new Error('INVALID_IMAGE');
  const img = sharp(data, { limitInputPixels: 8000000, failOn: 'warning' });
  const meta = await img.metadata();
  if (!['png', 'jpeg'].includes(meta.format ?? '') || (meta.pages ?? 1) !== 1)
    throw new Error('INVALID_IMAGE');
  const { data: buffer, info } = await img.autoOrient().png().toBuffer({ resolveWithObject: true });
  if (buffer.length > 8 * 1024 * 1024) throw new Error('INVALID_IMAGE');
  return { buffer, width: info.width, height: info.height };
}
const accountHeaders = ['用户名', '姓名', '角色', '班级编码', '初始密码'];
export async function accountTemplate() {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([accountHeaders]), '账号');
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ['角色填写学生或教师；班级须已存在且启用，教师留空班级。'],
      [
        '新账号填写各自初始密码（6～128 字符），首次登录强制改密；已有账号密码必须留空，姓名和角色须匹配。',
      ],
      [
        '已有学生可加入班级，已存在的成员关系跳过；不覆盖账号资料。最多 500 行、2 MiB，所有单元格使用文本，不含公式或链接。',
      ],
    ]),
    '说明',
  );
  return writeWorkbook(book, [
    { widths: [24, 24, 24, 24, 24], textColumns: [1, 2, 3, 4, 5] },
    { widths: [110], title: true, rowHeight: 48, textColumns: [1] },
  ]);
}
export async function accountWorkbook(data: Buffer): Promise<AccountImportInput[]> {
  if (!data.length || data.length > 2 * 1024 * 1024) throw new Error('INVALID_WORKBOOK');
  await validateArchive(data);
  const book = readWorkbook(data);
  const sheet = book.Sheets['账号'];
  if (
    !sheet ||
    !accountHeaders.every((h, i) => {
      const cell = sheet[XLSX.utils.encode_cell({ r: 0, c: i })] as XLSX.CellObject | undefined;
      return (
        cell?.t === 's' && cell.v === h && cell.f === undefined && cell.F === undefined && !cell.l
      );
    })
  )
    throw new Error('INVALID_WORKBOOK');
  const index = book.SheetNames.indexOf('账号');
  const range = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1');
  if (
    book.Workbook?.Sheets?.[index]?.Hidden ||
    range.e.r > 500 ||
    range.e.c > 4 ||
    sheet['!rows']?.[0]?.hidden ||
    sheet['!merges']?.length
  )
    throw new Error('INVALID_WORKBOOK');
  const result: AccountImportInput[] = [];
  for (const n of populatedRows(sheet)) {
    if (n === 1) continue;
    const values = accountHeaders.map((_, i) => {
      const cell = sheet[XLSX.utils.encode_cell({ r: n - 1, c: i })] as XLSX.CellObject | undefined;
      if (
        cell?.f !== undefined ||
        cell?.F !== undefined ||
        cell?.l ||
        (cell && !['s', 'z'].includes(cell.t)) ||
        sheet['!cols']?.[i]?.hidden
      )
        throw new Error('INVALID_WORKBOOK');
      const value = cell?.v ?? '';
      if (typeof value !== 'string' || value.length > 128) throw new Error('INVALID_WORKBOOK');
      return value;
    });
    if (sheet['!rows']?.[n - 1]?.hidden) throw new Error('INVALID_WORKBOOK');
    result.push({
      row: n,
      username: values[0]!.trim().toLowerCase(),
      displayName: values[1]!.trim(),
      role: (values[2] === '学生'
        ? 'student'
        : values[2] === '教师'
          ? 'teacher'
          : values[2]) as AccountImportInput['role'],
      classCode: values[3]!.trim(),
      password: values[4]!,
    });
  }
  if (!result.length) throw new Error('INVALID_WORKBOOK');
  return result;
}
if (parentPort)
  void (async () => {
    try {
      const d = workerData as { kind: string; data: Uint8Array };
      const result =
        d.kind === 'account-template'
          ? await accountTemplate()
          : d.kind === 'account-workbook'
            ? await accountWorkbook(Buffer.from(d.data))
            : d.kind === 'results'
              ? await resultWorkbook(JSON.parse(Buffer.from(d.data).toString('utf8')))
              : d.kind === 'template'
                ? await makeTemplate()
                : d.kind === 'image'
                  ? await normalizeImage(Buffer.from(d.data))
                  : await parseWorkbook(Buffer.from(d.data));
      parentPort!.postMessage({ ok: true, result });
    } catch (e) {
      const message = (e as Error).message;
      parentPort!.postMessage({
        ok: false,
        code:
          workerData.kind === 'results'
            ? 'RESULT_EXPORT_FAILED'
            : workerData.kind === 'image'
              ? 'INVALID_IMAGE'
              : ['INVALID_TEMPLATE', 'EMPTY_WORKBOOK'].includes(message)
                ? message
                : 'INVALID_WORKBOOK',
      });
    }
  })();
