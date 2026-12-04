import React, { useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Download,
  Upload,
  Plus,
  Trash2,
  Copy,
  Wand2,
  X,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { PRODUCT_CATEGORIES, ProductCategory } from '../types/pos';
import {
  BulkImportDraftRow,
  createEmptyBulkRow,
  isRowBlank,
  parsePastedText,
  toSanitizedInventoryPayload,
  validateBulkRow,
} from '../utils/bulkImport';

interface BulkImportModalProps {
  open: boolean;
  onClose: () => void;
}

type BulkTab = 'grid' | 'file';

export const BulkImportModal: React.FC<BulkImportModalProps> = ({ open, onClose }) => {
  const { inventory, bulkImportInventoryItems, notify } = usePos();

  const [activeTab, setActiveTab] = useState<BulkTab>('grid');
  const [rows, setRows] = useState<BulkImportDraftRow[]>(() =>
    Array.from({ length: 5 }, (_, idx) => createEmptyBulkRow(idx))
  );
  const [duplicatePolicy, setDuplicatePolicy] = useState<'restock' | 'skip'>('restock');
  const [pasteText, setPasteText] = useState('');
  const [parsingFile, setParsingFile] = useState(false);
  const [importedSource, setImportedSource] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const rowChecks = useMemo(() => {
    return rows.map((row) => {
      if (isRowBlank(row)) {
        return { row, blank: true, valid: false, errors: [] as string[] };
      }
      const check = validateBulkRow(row);
      return { row, blank: false, valid: check.valid, errors: check.errors };
    });
  }, [rows]);

  const validRows = useMemo(
    () => rowChecks.filter((c) => !c.blank && c.valid).map((c) => c.row),
    [rowChecks]
  );
  const invalidNonBlankCount = useMemo(
    () => rowChecks.filter((c) => !c.blank && !c.valid).length,
    [rowChecks]
  );

  if (!open) return null;

  const updateCell = <K extends keyof BulkImportDraftRow>(
    rowId: string,
    field: K,
    value: BulkImportDraftRow[K]
  ) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, [field]: value } : r)));
  };

  const addRows = (count: number) => {
    setRows((prev) => [
      ...prev,
      ...Array.from({ length: count }, (_, idx) => createEmptyBulkRow(prev.length + idx)),
    ]);
  };

  const duplicateRow = (row: BulkImportDraftRow) => {
    const copy: BulkImportDraftRow = {
      ...row,
      rowId: createEmptyBulkRow(rows.length).rowId,
      sku: row.sku ? `${row.sku}-2` : '',
      barcode: row.barcode ? `${row.barcode}2` : '',
    };
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.rowId === row.rowId);
      if (idx < 0) return [...prev, copy];
      return [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)];
    });
  };

  const removeRow = (rowId: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.rowId !== rowId);
      return next.length > 0 ? next : [createEmptyBulkRow(0)];
    });
  };

  const autoFillMissingSkus = () => {
    let counter = inventory.length + 101;
    setRows((prev) =>
      prev.map((row) => {
        if (isRowBlank(row) && !row.name.trim()) return row;
        if (row.sku.trim() && row.barcode.trim()) return row;
        const generatedSku = row.sku.trim() || `ELA-${String(counter++)}`;
        const generatedBarcode = row.barcode.trim() || generatedSku;
        return { ...row, sku: generatedSku, barcode: generatedBarcode };
      })
    );
  };

  const handleDownloadExcel = async () => {
    const mod = await import('../utils/bulkImportFiles');
    mod.downloadExcelTemplate();
  };

  const handleDownloadCsv = async () => {
    const mod = await import('../utils/bulkImportFiles');
    mod.downloadCsvTemplate();
  };

  const handleDownloadPdf = async () => {
    const mod = await import('../utils/bulkImportFiles');
    mod.downloadPdfTemplate();
  };

  const handleFileSelected = async (file: File | null) => {
    if (!file) return;
    setParseError(null);
    setParsingFile(true);
    try {
      const { parseUploadedInventoryFile } = await import('../utils/bulkImportFiles');
      const result = await parseUploadedInventoryFile(file);
      if (result.rows.length === 0) {
        setParseError(
          `No tabular product rows were detected in ${file.name}. Try using the downloadable Excel/CSV/PDF template.`
        );
        return;
      }
      setRows(result.rows);
      setImportedSource(result.sourceLabel);
      setActiveTab('grid');
      notify('success', `Loaded ${result.rows.length} row(s) from ${result.sourceLabel}.`);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to read uploaded file.');
    } finally {
      setParsingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleLoadPasted = () => {
    setParseError(null);
    if (!pasteText.trim()) {
      setParseError('Paste rows from Excel, Google Sheets, or PDF first.');
      return;
    }
    const parsed = parsePastedText(pasteText);
    if (parsed.length === 0) {
      setParseError('Could not detect any rows in pasted text.');
      return;
    }
    setRows(parsed);
    setImportedSource(`Pasted table (${parsed.length} rows)`);
    setPasteText('');
    setActiveTab('grid');
    notify('success', `Loaded ${parsed.length} row(s) into bulk editor.`);
  };

  const handleConfirmImport = async () => {
    if (validRows.length === 0) {
      setParseError('Add or import at least one complete valid row before importing.');
      return;
    }
    setSubmitting(true);
    try {
      const payloads = validRows.map(toSanitizedInventoryPayload);
      await bulkImportInventoryItems(payloads, duplicatePolicy);
      setRows(Array.from({ length: 5 }, (_, idx) => createEmptyBulkRow(idx)));
      setImportedSource(null);
      onClose();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-import-title"
      className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-5"
    >
      <div className="bg-white border border-[#E8DFD3] rounded-t-2xl sm:rounded-2xl max-w-6xl w-full max-h-[92dvh] flex flex-col overflow-hidden pb-safe">
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#E8DFD3] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 id="bulk-import-title" className="font-display text-lg sm:text-xl font-semibold text-[#231712] truncate">
              Bulk Inventory Entry &amp; Import
            </h2>
            <p className="text-xs text-[#766257] mt-0.5 line-clamp-2">
              Enter multiple items in the grid or import from Excel (.xlsx/.xls/.csv) and PDF
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bulk import modal"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#766257] hover:bg-[#FAF8F5] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Template Download Bar */}
        <div className="px-4 sm:px-5 py-2.5 sm:py-3 bg-[#FAF8F5] border-b border-[#E8DFD3] flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 sm:gap-3">
          <div className="text-xs text-[#5C493F]">
            <span className="font-semibold text-[#231712]">Import Templates:</span>{' '}
            <span className="hidden sm:inline">
              Ready-to-fill columns (SKU, Barcode, Name, Category, Cost, Retail, Qty, Reorder, Supplier, Notes)
            </span>
          </div>
          <div className="grid grid-cols-3 sm:flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => void handleDownloadExcel()}
              className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-white border border-[#E8DFD3] hover:bg-[#F8EBAB]/50 text-[#231712] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#16A34A] shrink-0" aria-hidden="true" />
              <span className="sm:hidden">Excel</span>
              <span className="hidden sm:inline">Excel Template (.xlsx)</span>
              <Download className="w-3 h-3 text-[#766257] hidden sm:inline shrink-0" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadCsv()}
              className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-white border border-[#E8DFD3] hover:bg-[#F8EBAB]/50 text-[#231712] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-[#5C493F] shrink-0" aria-hidden="true" />
              <span className="sm:hidden">CSV</span>
              <span className="hidden sm:inline">CSV Template</span>
              <Download className="w-3 h-3 text-[#766257] hidden sm:inline shrink-0" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadPdf()}
              className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-white border border-[#E8DFD3] hover:bg-[#F8EBAB]/50 text-[#231712] text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-[#BE1A1A] shrink-0" aria-hidden="true" />
              <span className="sm:hidden">PDF</span>
              <span className="hidden sm:inline">PDF Template (.pdf)</span>
              <Download className="w-3 h-3 text-[#766257] hidden sm:inline shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Mode Switcher + Source Banner */}
        <div className="px-4 sm:px-5 py-2.5 sm:py-3 border-b border-[#E8DFD3] flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Bulk entry mode"
            className="grid grid-cols-2 sm:inline-flex items-center gap-1 bg-[#FAF8F5] p-1 rounded-lg border border-[#E8DFD3] w-full sm:w-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'grid'}
              onClick={() => setActiveTab('grid')}
              className={`px-2.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap text-center ${
                activeTab === 'grid'
                  ? 'bg-[#231712] text-[#F7D87F]'
                  : 'text-[#5C493F] hover:text-[#231712]'
              }`}
            >
              Spreadsheet Grid ({rows.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'file'}
              onClick={() => setActiveTab('file')}
              className={`px-2.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap text-center ${
                activeTab === 'file'
                  ? 'bg-[#BE1A1A] text-white'
                  : 'text-[#5C493F] hover:text-[#231712]'
              }`}
            >
              Upload Excel / CSV / PDF
            </button>
          </div>

          {importedSource && (
            <div className="inline-flex items-center gap-1.5 text-xs text-[#16A34A] font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Loaded from {importedSource}</span>
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {parseError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl bg-[#FCE8E6] border border-[#D0311E]/40 px-3.5 py-2.5 text-xs font-medium text-[#BE1A1A]"
            >
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{parseError}</span>
            </div>
          )}

          {activeTab === 'file' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* File Dropzone */}
              <div className="border-2 border-dashed border-[#D8CBBF] rounded-xl p-6 bg-[#FAF8F5] flex flex-col items-center justify-center text-center space-y-3">
                <div className="w-11 h-11 rounded-full bg-white border border-[#E8DFD3] flex items-center justify-center text-[#BE1A1A]">
                  <Upload className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#231712]">
                    Upload Excel (.xlsx, .xls), CSV, or PDF Catalog
                  </p>
                  <p className="text-xs text-[#766257] mt-1 max-w-sm">
                    Columns are auto-mapped and loaded into the editable spreadsheet grid so you can verify prices and quantities before saving.
                  </p>
                </div>
                <input
                  id="bulk-file-input"
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv,.pdf"
                  aria-label="Choose Excel, CSV, or PDF file"
                  onChange={(e) => void handleFileSelected(e.target.files?.[0] || null)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={parsingFile}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 bg-[#BE1A1A] hover:bg-[#D0311E] disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {parsingFile ? 'Reading File...' : 'Choose Excel / CSV / PDF File'}
                </button>
              </div>

              {/* Paste from Excel / Sheets / PDF */}
              <div className="border border-[#E8DFD3] rounded-xl p-5 space-y-3 bg-white">
                <div>
                  <label
                    htmlFor="bulk-paste-input"
                    className="block text-sm font-semibold text-[#231712]"
                  >
                    Or Paste Rows from Excel / Google Sheets / PDF
                  </label>
                  <p className="text-xs text-[#766257] mt-0.5">
                    Supports tab-separated, comma-separated (CSV), or pipe-separated tables with or without headers.
                  </p>
                </div>
                <textarea
                  id="bulk-paste-input"
                  rows={6}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={
                    'SKU\tBarcode\tName\tCategory\tCost Price\tRetail Price\tQuantity\nELA-JW-210\t8904500210\t18K Gold Bracelet\tJewelry\t145\t290\t10'
                  }
                  className="w-full p-3 text-base sm:text-xs font-mono bg-[#FAF8F5] border border-[#E8DFD3] rounded-lg focus:outline-none focus:border-[#BE1A1A]"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleLoadPasted}
                    className="w-full sm:w-auto min-h-[42px] sm:min-h-0 px-4 py-2 bg-[#231712] hover:bg-[#3D2B22] text-[#F7D87F] text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    Parse Pasted Rows into Grid
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Grid Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => addRows(1)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#FAF8F5] border border-[#E8DFD3] hover:bg-[#F8EBAB]/40 text-xs font-semibold text-[#231712] rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add Row</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => addRows(5)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#FAF8F5] border border-[#E8DFD3] hover:bg-[#F8EBAB]/40 text-xs font-semibold text-[#231712] rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Add 5 Rows</span>
                  </button>
                  <button
                    type="button"
                    onClick={autoFillMissingSkus}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#FAF8F5] border border-[#E8DFD3] hover:bg-[#F8EBAB]/40 text-xs font-semibold text-[#231712] rounded-lg cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5 text-[#BE1A1A]" aria-hidden="true" />
                    <span>Auto-fill SKUs</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setRows(Array.from({ length: 5 }, (_, idx) => createEmptyBulkRow(idx)));
                    setImportedSource(null);
                    setParseError(null);
                  }}
                  className="text-xs font-medium text-[#766257] hover:text-[#BE1A1A] cursor-pointer"
                >
                  Clear Grid
                </button>
              </div>

              {/* Editable Spreadsheet Grid */}
              <div className="border border-[#E8DFD3] rounded-xl overflow-x-auto">
                <table className="w-full text-xs text-left min-w-[960px]">
                  <thead className="bg-[#FAF8F5] text-[#766257] border-b border-[#E8DFD3]">
                    <tr>
                      <th className="px-2.5 py-2.5 font-medium w-8">#</th>
                      <th className="px-2 py-2.5 font-medium min-w-[120px]">SKU *</th>
                      <th className="px-2 py-2.5 font-medium min-w-[116px]">Barcode</th>
                      <th className="px-2 py-2.5 font-medium min-w-[190px]">Product Name *</th>
                      <th className="px-2 py-2.5 font-medium w-36">Category</th>
                      <th className="px-2 py-2.5 font-medium w-28">Cost (ETB) *</th>
                      <th className="px-2 py-2.5 font-medium w-28">Retail (ETB) *</th>
                      <th className="px-2 py-2.5 font-medium w-20">Qty *</th>
                      <th className="px-2 py-2.5 font-medium w-20">Reorder</th>
                      <th className="px-2 py-2.5 font-medium w-32">Supplier</th>
                      <th className="px-2 py-2.5 font-medium w-32">Notes</th>
                      <th className="px-2 py-2.5 font-medium text-right w-16">Row</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8DFD3]">
                    {rowChecks.map(({ row, blank, valid, errors }, idx) => (
                      <tr
                        key={row.rowId}
                        className={!blank && !valid ? 'bg-[#FFF5F5]' : 'bg-white'}
                      >
                        <td className="px-2.5 py-2 font-mono text-[#766257]">{idx + 1}</td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            aria-label={`Row ${idx + 1} SKU`}
                            value={row.sku}
                            onChange={(e) => updateCell(row.rowId, 'sku', e.target.value)}
                            placeholder="ELA-..."
                            className="w-full px-2 py-1.5 font-mono bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            aria-label={`Row ${idx + 1} Barcode`}
                            value={row.barcode}
                            onChange={(e) => updateCell(row.rowId, 'barcode', e.target.value)}
                            placeholder="Auto"
                            className="w-full px-2 py-1.5 font-mono bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            aria-label={`Row ${idx + 1} Name`}
                            value={row.name}
                            onChange={(e) => updateCell(row.rowId, 'name', e.target.value)}
                            placeholder="Product name"
                            className="w-full px-2 py-1.5 bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          />
                          {!blank && !valid && errors.length > 0 && (
                            <p className="text-[10px] text-[#BE1A1A] mt-0.5">
                              {errors.join(' · ')}
                            </p>
                          )}
                        </td>
                        <td className="px-1.5 py-1.5">
                          <select
                            aria-label={`Row ${idx + 1} Category`}
                            value={row.category}
                            onChange={(e) =>
                              updateCell(row.rowId, 'category', e.target.value as ProductCategory)
                            }
                            className="w-full px-2 py-1.5 bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          >
                            {PRODUCT_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            aria-label={`Row ${idx + 1} Cost Price`}
                            value={row.costPrice}
                            onChange={(e) => updateCell(row.rowId, 'costPrice', e.target.value)}
                            placeholder="0.00"
                            className="w-full px-2 py-1.5 font-mono tabular-nums bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            aria-label={`Row ${idx + 1} Retail Price`}
                            value={row.retailPrice}
                            onChange={(e) => updateCell(row.rowId, 'retailPrice', e.target.value)}
                            placeholder="0.00"
                            className="w-full px-2 py-1.5 font-mono tabular-nums bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            min="0"
                            aria-label={`Row ${idx + 1} Quantity`}
                            value={row.quantity}
                            onChange={(e) => updateCell(row.rowId, 'quantity', e.target.value)}
                            className="w-full px-2 py-1.5 font-mono tabular-nums bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="number"
                            min="0"
                            aria-label={`Row ${idx + 1} Reorder Level`}
                            value={row.reorderLevel}
                            onChange={(e) => updateCell(row.rowId, 'reorderLevel', e.target.value)}
                            className="w-full px-2 py-1.5 font-mono tabular-nums bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            aria-label={`Row ${idx + 1} Supplier`}
                            value={row.supplier}
                            onChange={(e) => updateCell(row.rowId, 'supplier', e.target.value)}
                            placeholder="Optional"
                            className="w-full px-2 py-1.5 bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          />
                        </td>
                        <td className="px-1.5 py-1.5">
                          <input
                            type="text"
                            aria-label={`Row ${idx + 1} Notes`}
                            value={row.notes}
                            onChange={(e) => updateCell(row.rowId, 'notes', e.target.value)}
                            placeholder="Optional"
                            className="w-full px-2 py-1.5 bg-[#FAF8F5] border border-[#E8DFD3] rounded focus:outline-none focus:border-[#BE1A1A]"
                          />
                        </td>
                        <td className="px-1.5 py-1.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => duplicateRow(row)}
                            aria-label={`Duplicate row ${idx + 1}`}
                            title="Duplicate row"
                            className="p-1 text-[#766257] hover:text-[#231712] cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeRow(row.rowId)}
                            aria-label={`Remove row ${idx + 1}`}
                            title="Remove row"
                            className="p-1 text-[#766257] hover:text-[#BE1A1A] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-t border-[#E8DFD3] bg-[#FAF8F5] flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 sm:gap-4">
          <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2.5 sm:gap-4 text-xs">
            <div className="flex items-center gap-2">
              <label htmlFor="bulk-duplicate-policy" className="font-medium text-[#5C493F]">
                Existing SKU:
              </label>
              <select
                id="bulk-duplicate-policy"
                value={duplicatePolicy}
                onChange={(e) => setDuplicatePolicy(e.target.value as 'restock' | 'skip')}
                className="px-2.5 py-1.5 bg-white border border-[#E8DFD3] rounded-lg text-base sm:text-xs font-medium text-[#231712] focus:outline-none focus:border-[#BE1A1A]"
              >
                <option value="restock">Add qty &amp; update</option>
                <option value="skip">Skip existing SKUs</option>
              </select>
            </div>

            <span className="font-mono tabular-nums text-[#5C493F]">
              <strong className="text-[#16A34A]">{validRows.length} valid</strong>
              {invalidNonBlankCount > 0 && (
                <span className="text-[#BE1A1A] ml-2">{invalidNonBlankCount} incomplete</span>
              )}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-semibold text-[#5C493F] border border-[#E8DFD3] sm:border-transparent hover:bg-white rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting || validRows.length === 0}
              onClick={handleConfirmImport}
              className="min-h-[44px] sm:min-h-0 px-5 py-2 bg-[#BE1A1A] hover:bg-[#D0311E] disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {submitting
                ? 'Importing...'
                : `Import ${validRows.length} Item${validRows.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
