import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupPdfTextItemsIntoRows,
  normalizeCategory,
  parseMatrixRows,
  parsePastedText,
  validateBulkRow,
} from './bulkImport';

test('normalizeCategory maps boutique aliases cleanly', () => {
  assert.equal(normalizeCategory('Jewelry'), 'Jewelry');
  assert.equal(normalizeCategory('Fragrance & Oud'), 'Perfumes');
  assert.equal(normalizeCategory('Lipstick Makeup'), 'Cosmetics');
  assert.equal(normalizeCategory('Chronograph Watch'), 'Watches & Accessories');
  assert.equal(normalizeCategory('Bridal Gift Coffret'), 'Gift Sets');
});

test('parseMatrixRows parses Excel-style headers and sample rows accurately', () => {
  const rows = parseMatrixRows([
    ['SKU', 'Barcode', 'Name', 'Category', 'Cost Price', 'Retail Price', 'Quantity', 'Reorder Level', 'Supplier', 'Notes'],
    ['ELA-901', '89000901', 'Gold Chain', 'Jewelry', 'ETB 120.00', 'ETB 260.00', '8', '2', 'Addis Metals', '18K'],
    ['ELA-902', '', 'Amber Musk 50ml', 'Fragrance', '45', '110', '12', '3', 'Maison Orient', ''],
  ]);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].sku, 'ELA-901');
  assert.equal(rows[0].costPrice, '120');
  assert.equal(rows[0].retailPrice, '260');
  assert.equal(rows[0].category, 'Jewelry');
  assert.equal(rows[1].barcode, 'ELA-902');
  assert.equal(rows[1].category, 'Perfumes');
  assert.equal(validateBulkRow(rows[0]).valid, true);
  assert.equal(validateBulkRow(rows[1]).valid, true);
});

test('parsePastedText handles tab-delimited and CSV rows and flags invalid rows', () => {
  const pasted = `SKU\tName\tCost\tRetail\tQty\nELA-500\tPearl Studs\t35\t89\t5\n\tMissing SKU Item\t-5\t20\t2`;
  const rows = parsePastedText(pasted);
  assert.equal(rows.length, 2);
  assert.equal(validateBulkRow(rows[0]).valid, true);
  const invalidCheck = validateBulkRow(rows[1]);
  assert.equal(invalidCheck.valid, false);
  assert.ok(invalidCheck.errors.includes('SKU required'));
});

test('groupPdfTextItemsIntoRows reconstructs table rows from positioned PDF fragments', () => {
  const pdfItems = [
    { str: 'ELA Jewelry — Bulk Inventory Import Template', x: 32, y: 550, width: 220 },
    { str: 'SKU', x: 32, y: 500, width: 20 },
    { str: 'Name', x: 182, y: 500, width: 30 },
    { str: 'Cost Price', x: 434, y: 500, width: 45 },
    { str: 'Retail Price', x: 492, y: 500, width: 50 },
    { str: 'Quantity', x: 550, y: 500, width: 40 },
    { str: 'ELA-PDF-1', x: 32, y: 476, width: 45 },
    { str: 'Diamond', x: 182, y: 476, width: 35 },
    { str: 'Pendant', x: 220, y: 476, width: 35 },
    { str: '150', x: 434, y: 476, width: 20 },
    { str: '340', x: 492, y: 476, width: 20 },
    { str: '6', x: 550, y: 476, width: 10 },
  ];

  const matrix = groupPdfTextItemsIntoRows(pdfItems);
  const parsed = parseMatrixRows(matrix);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].sku, 'ELA-PDF-1');
  assert.equal(parsed[0].name, 'Diamond Pendant');
  assert.equal(parsed[0].costPrice, '150');
  assert.equal(parsed[0].retailPrice, '340');
  assert.equal(parsed[0].quantity, '6');
});
