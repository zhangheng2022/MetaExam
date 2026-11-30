import * as XLSX from 'xlsx';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';

export { XLSX };
export interface SheetLayout {
  widths: number[];
  required?: number[];
  textColumns?: number[];
  title?: boolean;
  rowHeight?: number;
  validations?: { column: number; values: string[]; prompt: string }[];
}
const xmlText = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

// SheetJS CE owns workbook data serialization. Its free writer does not expose
// cell formatting, validation or panes. Add only these fixed presentation parts
// to OUR generated files, never rewrite an uploaded workbook with this helper.
export function writeWorkbook(book: XLSX.WorkBook, layouts: SheetLayout[]): Buffer {
  book.SheetNames.forEach((name, i) => {
    book.Sheets[name]!['!cols'] = layouts[i]!.widths.map((wch) => ({ wch }));
  });
  const files = unzipSync(
    XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }),
  );
  files['xl/styles.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FF1677FF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1677FF"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5">${[
      [0, 0, 0],
      [49, 0, 0],
      [49, 1, 2],
      [49, 2, 2],
      [49, 3, 0],
    ]
      .map(
        ([numFmtId, fontId, fillId]) =>
          `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1"><alignment ${fillId === 2 ? 'horizontal="center" vertical="center"' : 'vertical="top"'} wrapText="1"/></xf>`,
      )
      .join(
        '',
      )}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  );
  book.SheetNames.forEach((name, i) => {
    const layout = layouts[i]!;
    const part = `xl/worksheets/sheet${i + 1}.xml`;
    let xml = strFromU8(files[part]!);
    xml = xml.replace(/<c\b([^>]*?)(\/?)>/g, (_, attributes: string, close: string) => {
      const address = /\br="([A-Z]+\d+)"/.exec(attributes)?.[1];
      if (!address) throw new Error('WORKBOOK_LAYOUT_INVALID');
      const { r, c } = XLSX.utils.decode_cell(address);
      const cell = book.Sheets[name]![address] as XLSX.CellObject | undefined;
      const style =
        r === 0
          ? layout.title
            ? 4
            : !layout.required || layout.required.includes(c + 1)
              ? 2
              : 3
          : cell?.t === 's'
            ? 1
            : 0;
      return `<c${attributes.replace(/\s+s="\d+"/g, '')} s="${style}"${close}>`;
    });
    xml = xml.replace(/<col\b([^>]*?)\/>/g, (_, attributes: string) => {
      const min = Number(/\bmin="(\d+)"/.exec(attributes)?.[1]);
      return `<col${attributes.replace(/\s+style="\d+"/g, '')} style="${layout.textColumns?.includes(min) ? 1 : 0}"/>`;
    });
    xml = xml.replace(/<row\b([^>]*?)>/g, (_, attributes: string) => {
      const row = Number(/\br="(\d+)"/.exec(attributes)?.[1]);
      const height = layout.rowHeight ?? (row === 1 ? 32 : undefined);
      return `<row${height ? attributes.replace(/\s+(?:ht|customHeight)="[^"]*"/g, '') + ` ht="${height}" customHeight="1"` : attributes}>`;
    });
    const panes =
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>';
    xml = xml.replace(/<sheetViews>[\s\S]*?<\/sheetViews>/, panes);
    if (!xml.includes('<pane ')) throw new Error('WORKBOOK_LAYOUT_INVALID');
    if (layout.validations?.length) {
      const validations = `<dataValidations count="${layout.validations.length}">${layout.validations
        .map((v) => {
          const column = XLSX.utils.encode_col(v.column - 1);
          return `<dataValidation type="list" allowBlank="1" showInputMessage="1" prompt="${xmlText(v.prompt)}" sqref="${column}2:${column}501"><formula1>${xmlText('"' + v.values.join(',') + '"')}</formula1></dataValidation>`;
        })
        .join('')}</dataValidations>`;
      // OOXML order: after autoFilter/mergeCells, before ignoredErrors/margins.
      const before =
        /<(?:ignoredErrors|pageMargins)\b/.exec(xml)?.index ?? xml.indexOf('</worksheet>');
      xml = xml.slice(0, before) + validations + xml.slice(before);
    }
    files[part] = strToU8(xml);
  });
  return Buffer.from(zipSync(files, { level: 6 }));
}

export function readWorkbook(bytes: Buffer): XLSX.WorkBook {
  return XLSX.read(bytes, {
    type: 'buffer',
    cellFormula: true,
    cellStyles: true,
    cellNF: true,
    cellHTML: false,
    cellText: false,
    cellDates: true,
    sheetStubs: true,
    WTF: true,
    nodim: true,
  });
}
export const hasCellContent = (cell: XLSX.CellObject | undefined) =>
  !!cell &&
  (cell.f !== undefined ||
    cell.F !== undefined ||
    !!cell.l ||
    (cell.t !== 'z' &&
      cell.v !== undefined &&
      cell.v !== null &&
      (typeof cell.v !== 'string' || cell.v.trim() !== '')));
// Iterate actual cell keys instead of trusting !ref or allocating a huge sparse rectangle.
export function populatedRows(sheet: XLSX.WorkSheet): number[] {
  return [
    ...new Set(
      Object.keys(sheet)
        .filter((key) => /^[A-Z]+[1-9]\d*$/.test(key) && hasCellContent(sheet[key]))
        .map((key) => XLSX.utils.decode_cell(key).r + 1),
    ),
  ].sort((a, b) => a - b);
}
