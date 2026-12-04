import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PRODUCT_CATEGORIES } from '../types/pos';
import { toCsv } from './posLogic';
import {
  BULK_TEMPLATE_COLUMNS,
  BULK_TEMPLATE_SAMPLE_ROWS,
  BulkImportDraftRow,
  groupPdfTextItemsIntoRows,
  parseMatrixRows,
  parsePastedText,
} from './bulkImport';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadExcelTemplate() {
  const wb = XLSX.utils.book_new();
  const rows: Array<Array<string | number>> = [
    [...BULK_TEMPLATE_COLUMNS],
    ...BULK_TEMPLATE_SAMPLE_ROWS,
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 14 },
    { wch: 15 },
    { wch: 32 },
    { wch: 22 },
    { wch: 12 },
    { wch: 12 },
    { wch: 10 },
    { wch: 14 },
    { wch: 20 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Inventory Import');

  const guideSheet = XLSX.utils.aoa_to_sheet([
    ['ELA Jewelry Bulk Inventory Import Guide'],
    ['Required Columns', 'SKU, Name, Cost Price, Retail Price, Quantity'],
    ['Optional Columns', 'Barcode (defaults to SKU), Category, Reorder Level, Supplier, Notes'],
    ['Valid Categories', PRODUCT_CATEGORIES.join(' | ')],
  ]);
  guideSheet['!cols'] = [{ wch: 24 }, { wch: 68 }];
  XLSX.utils.book_append_sheet(wb, guideSheet, 'Guide');

  const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, 'ela-inventory-bulk-template.xlsx');
}

export function downloadCsvTemplate() {
  const csv = toCsv(
    [...BULK_TEMPLATE_COLUMNS],
    BULK_TEMPLATE_SAMPLE_ROWS.map((row) => [...row])
  );
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, 'ela-inventory-bulk-template.csv');
}

export function downloadPdfTemplate() {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(35, 23, 18);
  doc.text('ELA Jewelry — Bulk Inventory Import Template', 32, 38);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(118, 98, 87);
  doc.text(
    `Valid Categories: ${PRODUCT_CATEGORIES.join(' · ')}   |   Keep column order intact for PDF re-import`,
    32,
    56
  );

  // Column x-positions in landscape A4 (842pt wide)
  const colX = [32, 100, 172, 344, 434, 490, 546, 594, 654, 734];
  const startY = 84;

  // Header bar
  doc.setFillColor(35, 23, 18);
  doc.rect(28, startY - 14, 788, 20, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(247, 216, 127);
  BULK_TEMPLATE_COLUMNS.forEach((col, i) => {
    doc.text(col, colX[i], startY);
  });

  // Sample rows + blank fillable lines
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(35, 23, 18);

  BULK_TEMPLATE_SAMPLE_ROWS.forEach((row, rIdx) => {
    const y = startY + 24 + rIdx * 24;
    row.forEach((val, cIdx) => {
      const limit = cIdx === 2 ? 40 : cIdx === 3 ? 22 : cIdx === 8 ? 20 : cIdx === 9 ? 24 : 18;
      const text = String(val).slice(0, limit);
      doc.text(text, colX[cIdx], y);
    });
    doc.setDrawColor(232, 223, 211);
    doc.line(28, y + 7, 816, y + 7);
  });

  // 8 clean blank lines for printable/manual completion
  for (let b = 0; b < 8; b += 1) {
    const y = startY + 24 + (BULK_TEMPLATE_SAMPLE_ROWS.length + b) * 24;
    doc.setDrawColor(232, 223, 211);
    doc.line(28, y + 7, 814, y + 7);
  }

  const pdfBlob = doc.output('blob');
  triggerBlobDownload(pdfBlob, 'ela-inventory-bulk-template.pdf');
}

export async function parseUploadedInventoryFile(file: File): Promise<{
  rows: BulkImportDraftRow[];
  sourceLabel: string;
}> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.csv')) {
    const text = await file.text();
    const rows = parsePastedText(text);
    return { rows, sourceLabel: `${file.name} (CSV)` };
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const targetSheetName =
      workbook.SheetNames.find((name) => name.toLowerCase() !== 'guide') ||
      workbook.SheetNames[0];
    if (!targetSheetName) {
      throw new Error('The uploaded Excel workbook has no readable sheets.');
    }
    const sheet = workbook.Sheets[targetSheetName];
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    const matrix = aoa.map((row) =>
      Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []
    );
    const rows = parseMatrixRows(matrix);
    return { rows, sourceLabel: `${file.name} (${targetSheetName})` };
  }

  if (lower.endsWith('.pdf')) {
    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    const pdf = await loadingTask.promise;
    const allMatrixRows: string[][] = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const positioned = content.items
        .map((item) => {
          if (!('str' in item) || !Array.isArray(item.transform)) return null;
          return {
            str: item.str,
            x: Number(item.transform[4]) || 0,
            y: Number(item.transform[5]) || 0,
            width: 'width' in item ? Number(item.width) || 0 : 0,
          };
        })
        .filter((x): x is { str: string; x: number; y: number; width: number } => x !== null);

      const pageRows = groupPdfTextItemsIntoRows(positioned);
      allMatrixRows.push(...pageRows);
    }

    const rows = parseMatrixRows(allMatrixRows);
    return { rows, sourceLabel: `${file.name} (${pdf.numPages} page PDF)` };
  }

  throw new Error('Unsupported file format. Upload .xlsx, .xls, .csv, or .pdf.');
}
