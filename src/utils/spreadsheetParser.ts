import * as XLSX from 'xlsx';

export interface SpreadsheetExtractionResult {
  content: string;
  sheetCount: number;
  rowCount: number;
}

const MAX_TOTAL_CHARS = 120_000;

/**
 * Decodes raw CSV/TSV bytes accurately across UTF-8 (with/without BOM),
 * UTF-16LE/BE, and Windows-1255 (Hebrew) / Windows-1256 (Arabic) legacy Excel exports.
 */
export function decodeDelimitedBuffer(buffer: Buffer): string {
  if (buffer.length === 0) return '';

  // UTF-8 BOM
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xef &&
    buffer[1] === 0xbb &&
    buffer[2] === 0xbf
  ) {
    return buffer.subarray(3).toString('utf8');
  }

  // UTF-16 LE BOM (very common from Excel "Unicode Text" exports)
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }

  // UTF-16 BE BOM
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.alloc(buffer.length - 2);
    for (let i = 2; i + 1 < buffer.length; i += 2) {
      swapped[i - 2] = buffer[i + 1];
      swapped[i - 1] = buffer[i];
    }
    return swapped.toString('utf16le');
  }

  // Try strict UTF-8 first
  try {
    const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
    return strictUtf8.decode(buffer);
  } catch {
    // Not valid UTF-8 — inspect high bytes to distinguish Hebrew (windows-1255) vs Arabic (windows-1256)
    let hebrewRangeCount = 0;
    let arabicOnlyCount = 0;
    for (let i = 0; i < buffer.length; i++) {
      const b = buffer[i];
      if (b >= 0xe0 && b <= 0xfa) hebrewRangeCount++;
      if ((b >= 0xc1 && b <= 0xdf) || b === 0xfb || b === 0xfc) arabicOnlyCount++;
    }

    const candidates: string[] =
      arabicOnlyCount > hebrewRangeCount
        ? ['windows-1256', 'windows-1255', 'windows-1252']
        : hebrewRangeCount > 0
        ? ['windows-1255', 'windows-1256', 'windows-1252']
        : ['windows-1252', 'windows-1255', 'windows-1256'];

    for (const encoding of candidates) {
      try {
        return new TextDecoder(encoding).decode(buffer);
      } catch {
        // try next encoding
      }
    }
    return buffer.toString('utf8');
  }
}

function isDelimitedFile(fileName?: string, mimeType?: string): boolean {
  const lower = (fileName || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();
  return (
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv') ||
    lowerMime === 'text/csv' ||
    lowerMime === 'text/tab-separated-values'
  );
}

function escapeCell(value: string): string {
  return value.replace(/\r?\n/g, ' / ').replace(/\|/g, '\\|').trim();
}

/**
 * Extracts structured, merge-aware, Unicode-safe text from any Excel (.xlsx, .xls, .xlsm, .xlsb, .ods)
 * or CSV/TSV file so AI models can reliably read tasks in English, Arabic, Hebrew, or mixed languages.
 */
export function extractSpreadsheetText(
  base64Data: string,
  fileName?: string,
  mimeType?: string
): SpreadsheetExtractionResult {
  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.length === 0) {
    throw new Error(`Spreadsheet "${fileName || 'file'}" is empty.`);
  }

  let workbook: XLSX.WorkBook;

  if (isDelimitedFile(fileName, mimeType)) {
    const decoded = decodeDelimitedBuffer(buffer);
    workbook = XLSX.read(decoded, {
      type: 'string',
      cellDates: true,
      cellNF: true,
      dateNF: 'yyyy-mm-dd',
    });
  } else {
    workbook = XLSX.read(buffer, {
      type: 'buffer',
      cellDates: true,
      cellNF: true,
      cellText: true,
      codepage: 65001,
      dateNF: 'yyyy-mm-dd',
    });
  }

  const sheetBlocks: { name: string; lines: string[]; rowCount: number }[] = [];
  let totalRows = 0;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || !sheet['!ref']) continue;

    const range = XLSX.utils.decode_range(sheet['!ref']);
    const merges = sheet['!merges'] || [];

    // Build a dense 2D string grid with formatted values & cell comments
    const numRows = Math.min(range.e.r - range.s.r + 1, 2000);
    const numCols = Math.min(range.e.c - range.s.c + 1, 60);
    const grid: string[][] = Array.from({ length: numRows }, () =>
      Array<string>(numCols).fill('')
    );

    for (let r = 0; r < numRows; r++) {
      for (let c = 0; c < numCols; c++) {
        const addr = XLSX.utils.encode_cell({ r: range.s.r + r, c: range.s.c + c });
        const cell = sheet[addr];
        if (!cell) continue;

        let text = '';
        if (cell.t === 'd' && cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
          const y = cell.v.getFullYear();
          const m = String(cell.v.getMonth() + 1).padStart(2, '0');
          const d = String(cell.v.getDate()).padStart(2, '0');
          text = `${y}-${m}-${d}`;
        } else if (typeof cell.w === 'string' && cell.w.trim()) {
          text = cell.w.trim();
        } else if (cell.v !== undefined && cell.v !== null) {
          text = String(cell.v).trim();
        }

        // Preserve Excel cell comments/notes if present (often contain task instructions)
        if (Array.isArray(cell.c) && cell.c.length > 0) {
          const notes = cell.c
            .map((cm: { t?: string }) => (typeof cm?.t === 'string' ? cm.t.trim() : ''))
            .filter(Boolean)
            .join('; ');
          if (notes) {
            text = text ? `${text} [Note: ${notes}]` : `[Note: ${notes}]`;
          }
        }

        grid[r][c] = escapeCell(text);
      }
    }

    // Propagate merged cell values:
    // - Vertical merges (same column spanning multiple rows) usually represent Group/Category/Phase labels
    // - Horizontal merges spanning the whole table usually represent Section Headings
    for (const merge of merges) {
      const startR = merge.s.r - range.s.r;
      const startC = merge.s.c - range.s.c;
      const endR = Math.min(merge.e.r - range.s.r, numRows - 1);
      const endC = Math.min(merge.e.c - range.s.c, numCols - 1);
      if (startR < 0 || startC < 0 || startR >= numRows || startC >= numCols) continue;
      const topVal = grid[startR][startC];
      if (!topVal) continue;

      const isVerticalMerge = endR > startR && endC === startC;
      if (isVerticalMerge) {
        for (let r = startR + 1; r <= endR; r++) {
          if (!grid[r][startC]) {
            grid[r][startC] = topVal;
          }
        }
      }
    }

    // Determine active non-empty columns
    const activeCols: number[] = [];
    for (let c = 0; c < numCols; c++) {
      if (grid.some((row) => row[c] !== '')) {
        activeCols.push(c);
      }
    }
    if (activeCols.length === 0) continue;

    const lines: string[] = [];
    let sheetRowCount = 0;

    for (let r = 0; r < numRows; r++) {
      const cells = activeCols.map((c) => grid[r][c]);
      if (cells.every((val) => val === '')) continue;
      sheetRowCount++;
      lines.push(`Row ${r + 1}: | ${cells.join(' | ')} |`);
    }

    if (lines.length > 0) {
      totalRows += sheetRowCount;
      sheetBlocks.push({ name: sheetName, lines, rowCount: sheetRowCount });
    }
  }

  if (sheetBlocks.length === 0) {
    throw new Error(
      `No readable rows were found in spreadsheet "${fileName || 'file'}".`
    );
  }

  // Fairly budget characters across all sheets so Sheet 2/3 are never silently truncated away
  const perSheetBudget = Math.max(
    6_000,
    Math.floor(MAX_TOTAL_CHARS / sheetBlocks.length)
  );
  const formattedSections = sheetBlocks.map((block) => {
    const header = `=== Sheet: ${block.name} (${block.rowCount} rows) ===\n`;
    const body = block.lines.join('\n');
    if (header.length + body.length <= perSheetBudget) {
      return header + body;
    }
    return (
      header +
      body.slice(0, perSheetBudget - header.length - 48) +
      '\n... [remaining rows truncated due to size]'
    );
  });

  return {
    content: formattedSections.join('\n\n').slice(0, MAX_TOTAL_CHARS),
    sheetCount: sheetBlocks.length,
    rowCount: totalRows,
  };
}
