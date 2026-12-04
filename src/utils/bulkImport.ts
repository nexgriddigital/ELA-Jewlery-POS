import { PRODUCT_CATEGORIES, ProductCategory } from '../types/pos';
import { generateId, roundMoney, sanitizeText } from './posLogic';

export interface BulkImportDraftRow {
  rowId: string;
  sku: string;
  barcode: string;
  name: string;
  category: ProductCategory;
  costPrice: string;
  retailPrice: string;
  quantity: string;
  reorderLevel: string;
  supplier: string;
  notes: string;
}

export const BULK_TEMPLATE_COLUMNS = [
  'SKU',
  'Barcode',
  'Name',
  'Category',
  'Cost Price',
  'Retail Price',
  'Quantity',
  'Reorder Level',
  'Supplier',
  'Notes',
] as const;

export const BULK_TEMPLATE_SAMPLE_ROWS: Array<
  [string, string, string, ProductCategory, number, number, number, number, string, string]
> = [
  [
    'ELA-JW-210',
    '8904500210',
    '18K Gold Herringbone Bracelet',
    'Jewelry',
    145.0,
    290.0,
    10,
    3,
    'Addis Fine Metals',
    '7.5 inch Italian clasp',
  ],
  [
    'ELA-PF-215',
    '8904500215',
    'Imperial Saffron Extrait 100ml',
    'Perfumes',
    52.0,
    128.0,
    16,
    4,
    'Maison Orient',
    'Unisex gold flacon',
  ],
];

export function createEmptyBulkRow(indexOffset = 0): BulkImportDraftRow {
  return {
    rowId: generateId(`bulk_${indexOffset}`),
    sku: '',
    barcode: '',
    name: '',
    category: 'Jewelry',
    costPrice: '',
    retailPrice: '',
    quantity: '1',
    reorderLevel: '3',
    supplier: '',
    notes: '',
  };
}

export function normalizeCategory(raw: string): ProductCategory {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return 'Jewelry';

  const exact = PRODUCT_CATEGORIES.find((cat) => cat.toLowerCase() === value);
  if (exact) return exact;

  if (value.includes('perfum') || value.includes('fragr') || value.includes('oud') || value.includes('scent')) {
    return 'Perfumes';
  }
  if (value.includes('cosmet') || value.includes('lip') || value.includes('makeup') || value.includes('beauty')) {
    return 'Cosmetics';
  }
  if (value.includes('watch') || value.includes('chrono') || value.includes('accessor')) {
    return 'Watches & Accessories';
  }
  if (value.includes('gift') || value.includes('coffret') || value.includes('set')) {
    return 'Gift Sets';
  }
  return 'Jewelry';
}

function cleanNumberString(raw: unknown, fallback = ''): string {
  if (raw === null || raw === undefined) return fallback;
  const cleaned = String(raw).replace(/(?:ETB|USD|Br|[$,\s])/gi, '').trim();
  if (!cleaned) return fallback;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? String(parsed) : fallback;
}

type CanonicalField =
  | 'sku'
  | 'barcode'
  | 'name'
  | 'category'
  | 'costPrice'
  | 'retailPrice'
  | 'quantity'
  | 'reorderLevel'
  | 'supplier'
  | 'notes';

function matchHeaderField(header: string): CanonicalField | null {
  const h = header.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!h) return null;
  if (h === 'sku' || h === 'itemcode' || h === 'productcode' || h === 'code') return 'sku';
  if (h === 'barcode' || h === 'upc' || h === 'ean' || h === 'gtin') return 'barcode';
  if (h === 'name' || h === 'productname' || h === 'product' || h === 'itemname' || h === 'item' || h === 'title') {
    return 'name';
  }
  if (h === 'category' || h === 'dept' || h === 'department' || h === 'type') return 'category';
  if (h === 'cost' || h === 'costprice' || h === 'unitcost' || h === 'buyprice' || h === 'wholesale') {
    return 'costPrice';
  }
  if (
    h === 'retail' ||
    h === 'retailprice' ||
    h === 'price' ||
    h === 'sellingprice' ||
    h === 'saleprice' ||
    h === 'unitprice'
  ) {
    return 'retailPrice';
  }
  if (h === 'qty' || h === 'quantity' || h === 'stock' || h === 'instock' || h === 'count') {
    return 'quantity';
  }
  if (h === 'reorder' || h === 'reorderlevel' || h === 'minstock' || h === 'threshold') {
    return 'reorderLevel';
  }
  if (h === 'supplier' || h === 'vendor' || h === 'brand') return 'supplier';
  if (h === 'notes' || h === 'note' || h === 'specs' || h === 'description' || h === 'details') {
    return 'notes';
  }
  return null;
}

export function isRowBlank(row: BulkImportDraftRow): boolean {
  return (
    !row.sku.trim() &&
    !row.barcode.trim() &&
    !row.name.trim() &&
    !row.costPrice.trim() &&
    !row.retailPrice.trim() &&
    !row.supplier.trim() &&
    !row.notes.trim()
  );
}

export function validateBulkRow(row: BulkImportDraftRow): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!row.sku.trim()) errors.push('SKU required');
  if (!row.name.trim()) errors.push('Name required');

  const cost = Number(row.costPrice);
  const retail = Number(row.retailPrice);
  const qty = Number(row.quantity);
  const reorder = Number(row.reorderLevel || '0');

  if (row.costPrice.trim() === '' || !Number.isFinite(cost) || cost < 0) {
    errors.push('Valid cost >= 0');
  }
  if (row.retailPrice.trim() === '' || !Number.isFinite(retail) || retail < 0) {
    errors.push('Valid retail >= 0');
  }
  if (row.quantity.trim() === '' || !Number.isFinite(qty) || qty < 0) {
    errors.push('Valid qty >= 0');
  }
  if (!Number.isFinite(reorder) || reorder < 0) {
    errors.push('Valid reorder >= 0');
  }

  return { valid: errors.length === 0, errors };
}

export function toSanitizedInventoryPayload(row: BulkImportDraftRow) {
  const sku = sanitizeText(row.sku, 40);
  return {
    sku,
    barcode: sanitizeText(row.barcode || sku, 40),
    name: sanitizeText(row.name, 120),
    category: row.category,
    costPrice: roundMoney(Math.max(0, Number(row.costPrice) || 0)),
    retailPrice: roundMoney(Math.max(0, Number(row.retailPrice) || 0)),
    quantity: Math.max(0, Math.floor(Number(row.quantity) || 0)),
    reorderLevel: Math.max(0, Math.floor(Number(row.reorderLevel) || 0)),
    supplier: sanitizeText(row.supplier, 100),
    notes: sanitizeText(row.notes, 300),
  };
}

/**
 * Converts 2D matrix rows (from Excel AOA, CSV, pasted tabular text, or PDF table extraction)
 * into structured BulkImportDraftRow items using flexible header detection or template column order.
 */
export function parseMatrixRows(matrix: string[][]): BulkImportDraftRow[] {
  const nonEmptyRows = matrix
    .map((cells) => cells.map((c) => String(c ?? '').trim()))
    .filter((cells) => cells.some((c) => c.length > 0));

  if (nonEmptyRows.length === 0) return [];

  // Locate header row within the first 6 rows (helpful for PDF templates with title banners above the table)
  let headerRowIdx = -1;
  let columnMap: Map<number, CanonicalField> = new Map();

  for (let i = 0; i < Math.min(nonEmptyRows.length, 6); i += 1) {
    const candidateMap = new Map<number, CanonicalField>();
    nonEmptyRows[i].forEach((cell, colIdx) => {
      const matched = matchHeaderField(cell);
      if (matched) candidateMap.set(colIdx, matched);
    });
    if (
      candidateMap.size >= 3 &&
      (Array.from(candidateMap.values()).includes('sku') ||
        Array.from(candidateMap.values()).includes('name'))
    ) {
      headerRowIdx = i;
      columnMap = candidateMap;
      break;
    }
  }

  const dataRows = headerRowIdx >= 0 ? nonEmptyRows.slice(headerRowIdx + 1) : nonEmptyRows;

  // Positional fallback follows BULK_TEMPLATE_COLUMNS order:
  // 0: SKU, 1: Barcode, 2: Name, 3: Category, 4: Cost Price, 5: Retail Price, 6: Quantity, 7: Reorder, 8: Supplier, 9: Notes
  const positionalOrder: CanonicalField[] = [
    'sku',
    'barcode',
    'name',
    'category',
    'costPrice',
    'retailPrice',
    'quantity',
    'reorderLevel',
    'supplier',
    'notes',
  ];

  const drafts: BulkImportDraftRow[] = [];
  dataRows.forEach((cells, idx) => {
    const raw: Partial<Record<CanonicalField, string>> = {};
    if (headerRowIdx >= 0) {
      columnMap.forEach((field, colIdx) => {
        if (colIdx < cells.length) {
          raw[field] = cells[colIdx];
        }
      });
    } else {
      positionalOrder.forEach((field, colIdx) => {
        if (colIdx < cells.length) {
          raw[field] = cells[colIdx];
        }
      });
    }

    const sku = sanitizeText(raw.sku || '', 40);
    const name = sanitizeText(raw.name || '', 120);
    // Skip PDF footer/instruction lines that have neither SKU nor numeric price
    if (!sku && !name) return;
    if (
      sku.toLowerCase().startsWith('ela jewelry') ||
      sku.toLowerCase().startsWith('valid categories') ||
      sku.toLowerCase().startsWith('page ')
    ) {
      return;
    }

    drafts.push({
      rowId: generateId(`imp_${idx}`),
      sku,
      barcode: sanitizeText(raw.barcode || sku, 40),
      name,
      category: normalizeCategory(raw.category || 'Jewelry'),
      costPrice: cleanNumberString(raw.costPrice, ''),
      retailPrice: cleanNumberString(raw.retailPrice, ''),
      quantity: cleanNumberString(raw.quantity, '1'),
      reorderLevel: cleanNumberString(raw.reorderLevel, '3'),
      supplier: sanitizeText(raw.supplier || '', 100),
      notes: sanitizeText(raw.notes || '', 300),
    });
  });

  return drafts;
}

export function parsePastedText(text: string): BulkImportDraftRow[] {
  const lines = text
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];

  const matrix = lines.map((line) => {
    const cleanLine = line.replace(/\r$/, '');
    if (cleanLine.includes('\t')) return cleanLine.split('\t').map((c) => c.trim());
    if (cleanLine.includes('|')) {
      return cleanLine
        .split('|')
        .map((c) => c.trim())
        .filter((_, idx, arr) => !(idx === 0 && arr[0] === '') && !(idx === arr.length - 1 && arr[arr.length - 1] === ''));
    }
    // Simple CSV split respecting quotes
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < cleanLine.length; i += 1) {
      const ch = cleanLine[i];
      if (ch === '"') {
        if (inQuotes && cleanLine[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });

  return parseMatrixRows(matrix);
}

/**
 * Groups positioned PDF text items into table rows and columns using Y-line clustering,
 * X-gap detection, and header column X-anchor alignment when headers are detected.
 */
export function groupPdfTextItemsIntoRows(
  items: Array<{ str: string; x: number; y: number; width?: number }>
): string[][] {
  const cleanItems = items
    .map((it) => ({ ...it, str: it.str.trim() }))
    .filter((it) => it.str.length > 0);
  if (cleanItems.length === 0) return [];

  // PDF coordinates typically increase upward (higher y = higher on page); sort top-to-bottom
  const sorted = [...cleanItems].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 4) return b.y - a.y;
    return a.x - b.x;
  });

  const lineGroups: Array<typeof sorted> = [];
  for (const item of sorted) {
    const currentGroup = lineGroups[lineGroups.length - 1];
    if (!currentGroup || Math.abs(currentGroup[0].y - item.y) > 4) {
      lineGroups.push([item]);
    } else {
      currentGroup.push(item);
    }
  }

  let headerColXs: number[] | null = null;

  return lineGroups.map((group) => {
    const byX = [...group].sort((a, b) => a.x - b.x);
    const lineJoined = byX.map((g) => g.str).join(' ');
    if (lineJoined.includes('|')) {
      return lineJoined
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
    }

    // Group adjacent fragments on the line into segments with start X
    const segments: Array<{ x: number; text: string }> = [
      { x: byX[0].x, text: byX[0].str },
    ];
    let prevEnd = byX[0].x + (byX[0].width && byX[0].width > 0 ? byX[0].width : byX[0].str.length * 4.2);

    for (let i = 1; i < byX.length; i += 1) {
      const part = byX[i];
      const gap = part.x - prevEnd;
      if (gap > 5.5) {
        segments.push({ x: part.x, text: part.str });
      } else {
        segments[segments.length - 1].text += ` ${part.str}`;
      }
      prevEnd = Math.max(
        prevEnd,
        part.x + (part.width && part.width > 0 ? part.width : part.str.length * 4.2)
      );
    }

    // Check if this row is a recognizable table header row
    const matchedHeaders = segments.filter((seg) => matchHeaderField(seg.text) !== null);
    if (
      matchedHeaders.length >= 3 &&
      matchedHeaders.some((seg) => {
        const f = matchHeaderField(seg.text);
        return f === 'sku' || f === 'name';
      })
    ) {
      headerColXs = segments.map((seg) => seg.x);
      return segments.map((seg) => seg.text.trim());
    }

    // If we know the column X-anchors from the header, map each fragment into its matching column
    if (headerColXs && headerColXs.length >= 3 && segments.length > 1) {
      const aligned = new Array<string>(headerColXs.length).fill('');
      for (const item of byX) {
        let bestCol = 0;
        let bestDist = Infinity;
        for (let c = 0; c < headerColXs.length; c += 1) {
          const anchor = headerColXs[c];
          const nextAnchor = headerColXs[c + 1] ?? Infinity;
          if (item.x >= anchor - 10 && item.x < nextAnchor - 6) {
            bestCol = c;
            bestDist = 0;
            break;
          }
          const dist = Math.abs(item.x - anchor);
          if (dist < bestDist) {
            bestDist = dist;
            bestCol = c;
          }
        }
        aligned[bestCol] = aligned[bestCol]
          ? `${aligned[bestCol]} ${item.str}`
          : item.str;
      }
      return aligned.map((c) => c.trim());
    }

    return segments.map((seg) => seg.text.trim()).filter(Boolean);
  });
}
