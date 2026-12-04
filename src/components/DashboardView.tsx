import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ShoppingBag,
  Upload,
  Package,
  AlertTriangle,
  BookOpen,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { ActiveView, DateRange } from '../types/pos';
import {
  buildDashboardMetrics,
  formatCurrency,
  getTodayDateString,
} from '../utils/posLogic';

interface DashboardViewProps {
  onNavigate: (view: ActiveView) => void;
}

type PeriodPreset = 'today' | '7d' | '30d' | 'all';

function offsetDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return getTodayDateString(d);
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const { inventory, sales, purchases, debts, staff, can } = usePos();
  const [period, setPeriod] = useState<PeriodPreset>('30d');

  const range: DateRange = useMemo(() => {
    const today = getTodayDateString();
    if (period === 'today') return { from: today, to: today };
    if (period === '7d') return { from: offsetDays(7), to: today };
    if (period === '30d') return { from: offsetDays(30), to: today };
    return { from: '', to: '' };
  }, [period]);

  const metrics = useMemo(
    () =>
      buildDashboardMetrics(
        { inventory, sales, purchases, debts, staff },
        range
      ),
    [inventory, sales, purchases, debts, staff, range]
  );

  const maxDailyRevenue = useMemo(
    () => Math.max(1, ...metrics.dailySeries.map((d) => d.revenue)),
    [metrics.dailySeries]
  );

  const maxCategoryRetail = useMemo(
    () => Math.max(1, ...metrics.valuation.byCategory.map((c) => c.retailValue)),
    [metrics.valuation.byCategory]
  );

  const canEditInventory = can('inventory_edit');

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header & Primary Workspace Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-3xl font-semibold text-[#231712] text-balance">
            Boutique Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-[#766257] mt-0.5">
            ELA Jewelry performance · Sales, inventory valuation, stock alerts &amp; credit ledger
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 w-full lg:w-auto">
          <div
            role="group"
            aria-label="Dashboard date range"
            className="grid grid-cols-4 sm:inline-flex items-center gap-1 bg-white p-1 rounded-lg border border-[#E8DFD3] w-full sm:w-auto"
          >
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7D' },
                { id: '30d', label: '30D' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  period === opt.id
                    ? 'bg-[#231712] text-[#F7D87F]'
                    : 'text-[#5C493F] hover:text-[#231712]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className={`grid ${canEditInventory ? 'grid-cols-2' : 'grid-cols-1'} sm:flex items-center gap-2.5 w-full sm:w-auto`}>
            {canEditInventory && (
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2 bg-white border border-[#E8DFD3] hover:bg-[#F8EBAB]/40 text-[#231712] text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4 text-[#BE1A1A] shrink-0" aria-hidden="true" />
                <span>Bulk Import</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-3 sm:px-4 py-2 bg-[#BE1A1A] hover:bg-[#D0311E] text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="sm:hidden">POS Register</span>
              <span className="hidden sm:inline">Open POS Register</span>
            </button>
          </div>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="bg-white border border-[#E8DFD3] rounded-xl p-3.5 sm:p-5">
          <p className="text-xs font-medium text-[#766257]">Gross Revenue</p>
          <p className="font-mono tabular-nums text-[15px] sm:text-2xl font-semibold text-[#231712] mt-1 sm:mt-1.5">
            {formatCurrency(metrics.salesReport.grossRevenue)}
          </p>
          <p className="text-[11px] sm:text-xs text-[#766257] mt-1 sm:mt-1.5 font-mono tabular-nums">
            Profit {formatCurrency(metrics.salesReport.netProfit)} ·{' '}
            {metrics.salesReport.profitMarginPercent}%
          </p>
        </div>

        <div className="bg-white border border-[#E8DFD3] rounded-xl p-3.5 sm:p-5">
          <p className="text-xs font-medium text-[#766257]">Completed Sales</p>
          <p className="font-mono tabular-nums text-[15px] sm:text-2xl font-semibold text-[#231712] mt-1 sm:mt-1.5">
            {metrics.salesReport.transactionCount}{' '}
            <span className="text-xs sm:text-sm font-normal text-[#766257]">
              ({metrics.salesReport.unitsSold} pcs)
            </span>
          </p>
          <p className="text-[11px] sm:text-xs text-[#766257] mt-1 sm:mt-1.5 font-mono tabular-nums">
            Avg {formatCurrency(metrics.avgOrderValue)}
          </p>
        </div>

        <div className="bg-white border border-[#E8DFD3] rounded-xl p-3.5 sm:p-5">
          <p className="text-xs font-medium text-[#766257]">Stock Retail Val.</p>
          <p className="font-mono tabular-nums text-[15px] sm:text-2xl font-semibold text-[#BE1A1A] mt-1 sm:mt-1.5">
            {formatCurrency(metrics.valuation.totalRetailValue)}
          </p>
          <p className="text-[11px] sm:text-xs text-[#766257] mt-1 sm:mt-1.5 font-mono tabular-nums">
            {metrics.valuation.totalSkus} SKUs · {metrics.valuation.totalUnits} units
          </p>
        </div>

        <div className="bg-white border border-[#E8DFD3] rounded-xl p-3.5 sm:p-5">
          <p className="text-xs font-medium text-[#766257]">Open Credit Tabs</p>
          <p className="font-mono tabular-nums text-[15px] sm:text-2xl font-semibold text-[#231712] mt-1 sm:mt-1.5">
            {formatCurrency(metrics.debtReport.totalOutstandingBalance)}
          </p>
          <p className="text-[11px] sm:text-xs text-[#766257] mt-1 sm:mt-1.5 font-mono tabular-nums">
            {metrics.debtReport.openTabsCount} tabs ·{' '}
            <span className={metrics.valuation.lowStockCount + metrics.valuation.outOfStockCount > 0 ? 'text-[#D0311E] font-semibold' : ''}>
              {metrics.valuation.lowStockCount} low / {metrics.valuation.outOfStockCount} out
            </span>
          </p>
        </div>
      </div>

      {/* 2-Column Analytical Grid: Revenue Trend & Category Valuation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Daily Sales Trend */}
        <section className="lg:col-span-7 bg-white border border-[#E8DFD3] rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#231712]">
                Daily Revenue &amp; Profit Trend
              </h2>
              <p className="text-xs text-[#766257]">
                Completed checkout totals across the selected period
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#BE1A1A] hover:text-[#D0311E] cursor-pointer whitespace-nowrap"
            >
              <span>Full Reports</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {metrics.dailySeries.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#766257] border border-dashed border-[#E8DFD3] rounded-lg">
              No completed sales recorded in this date range yet. Ring up a sale in POS Register to populate trend bars.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto -mx-1 px-1">
                <div className="h-44 min-w-[260px] flex items-end gap-2 pt-4 pb-1 border-b border-[#E8DFD3]">
                  {metrics.dailySeries.map((day) => {
                    const revHeightPct = Math.max(8, Math.round((day.revenue / maxDailyRevenue) * 100));
                    const profitHeightPct =
                      day.revenue > 0
                        ? Math.max(4, Math.round((Math.max(0, day.profit) / maxDailyRevenue) * 100))
                        : 0;
                    return (
                      <div
                        key={day.date}
                        className="flex-1 min-w-[32px] h-full flex flex-col justify-end items-center gap-1 group"
                        title={`${day.date}: Revenue ${formatCurrency(day.revenue)}, Profit ${formatCurrency(day.profit)} (${day.count} sales)`}
                      >
                        <span className="text-[10px] font-mono tabular-nums text-[#766257] opacity-0 group-hover:opacity-100 transition-opacity truncate max-w-full">
                          {formatCurrency(day.revenue)}
                        </span>
                        <div className="w-full max-w-[34px] flex-1 flex items-end justify-center gap-0.5">
                          <div
                            style={{ height: `${revHeightPct}%` }}
                            className="w-1/2 bg-[#BE1A1A] rounded-t-sm transition-all"
                          />
                          <div
                            style={{ height: `${profitHeightPct}%` }}
                            className="w-1/2 bg-[#F7D87F] rounded-t-sm transition-all"
                          />
                        </div>
                        <span className="text-[10px] font-mono tabular-nums text-[#766257] whitespace-nowrap">
                          {day.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#766257]">
                <div className="flex items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 bg-[#BE1A1A] rounded-xs inline-block" />
                    <span>Revenue</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 bg-[#F7D87F] rounded-xs inline-block" />
                    <span>Gross Profit</span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                  {metrics.salesReport.byPaymentMethod
                    .filter((m) => m.count > 0)
                    .map((m) => (
                      <span key={m.method}>
                        {m.method}: {formatCurrency(m.total)}
                      </span>
                    ))}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Category Stock Valuation */}
        <section className="lg:col-span-5 bg-white border border-[#E8DFD3] rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#231712]">
                Inventory by Category
              </h2>
              <p className="text-xs text-[#766257]">
                Retail value and potential margin per department
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#BE1A1A] hover:text-[#D0311E] cursor-pointer whitespace-nowrap"
            >
              <span>Manage Stock</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {metrics.valuation.byCategory.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#766257] border border-dashed border-[#E8DFD3] rounded-lg">
              No inventory items yet. Add items or bulk import from Excel/PDF in Inventory.
            </div>
          ) : (
            <div className="space-y-3.5">
              {metrics.valuation.byCategory.map((cat) => {
                const barWidth = Math.max(
                  6,
                  Math.round((cat.retailValue / maxCategoryRetail) * 100)
                );
                return (
                  <div key={cat.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-[#231712] truncate">
                        {cat.category}{' '}
                        <span className="text-[#766257] font-mono tabular-nums">
                          ({cat.skuCount} SKUs · {cat.totalUnits} pcs)
                        </span>
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#231712] shrink-0">
                        {formatCurrency(cat.retailValue)}
                      </span>
                    </div>
                    <div className="h-2 w-full bg-[#FAF8F5] rounded-full overflow-hidden border border-[#E8DFD3]/70">
                      <div
                        style={{ width: `${barWidth}%` }}
                        className="h-full bg-[#231712] rounded-full"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* 2-Column Operational Tables: Recent Sales & Stock/Credit Watchlist */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Sales */}
        <section className="bg-white border border-[#E8DFD3] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E8DFD3] flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#231712]">
                Recent Receipts
              </h2>
              <p className="text-xs text-[#766257]">Latest terminal checkouts</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className="text-xs font-semibold text-[#BE1A1A] hover:text-[#D0311E] cursor-pointer whitespace-nowrap"
            >
              POS Register
            </button>
          </div>

          {metrics.recentSales.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#766257]">
              No sales recorded yet.
            </div>
          ) : (
            <>
              {/* Mobile Recent Receipts Cards */}
              <ul className="sm:hidden divide-y divide-[#E8DFD3]">
                {metrics.recentSales.map((sale) => (
                  <li key={sale.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#231712] truncate">
                        {sale.customerName || 'Walk-in Client'}
                        {sale.status === 'voided' && (
                          <span className="ml-1.5 text-[#BE1A1A]">(Voided)</span>
                        )}
                      </p>
                      <p className="text-[11px] font-mono text-[#766257] mt-0.5 truncate">
                        {sale.receiptNumber} · {sale.saleDate} · {sale.paymentMethod}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums text-xs font-semibold text-[#231712] shrink-0">
                      {formatCurrency(sale.total)}
                    </span>
                  </li>
                ))}
              </ul>

              {/* Desktop Table */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#FAF8F5] text-[#766257] border-b border-[#E8DFD3]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Receipt</th>
                      <th className="px-4 py-2.5 font-medium">Customer</th>
                      <th className="px-4 py-2.5 font-medium">Method</th>
                      <th className="px-4 py-2.5 font-medium text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E8DFD3]">
                    {metrics.recentSales.map((sale) => (
                      <tr key={sale.id} className="hover:bg-[#FAF8F5]/70">
                        <td className="px-4 py-2.5 font-mono text-[#231712] whitespace-nowrap">
                          {sale.receiptNumber}
                          <span className="block text-[11px] text-[#766257]">{sale.saleDate}</span>
                        </td>
                        <td className="px-4 py-2.5 text-[#231712]">
                          {sale.customerName || 'Walk-in Client'}
                          {sale.status === 'voided' && (
                            <span className="ml-1.5 text-[#BE1A1A] font-semibold">(Voided)</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-[#5C493F] whitespace-nowrap">
                          {sale.paymentMethod}
                        </td>
                        <td className="px-4 py-2.5 font-mono tabular-nums text-right font-semibold text-[#231712]">
                          {formatCurrency(sale.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        {/* Low Stock & Open Credit Watchlist */}
        <section className="bg-white border border-[#E8DFD3] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E8DFD3] flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#231712]">
                Action Watchlist
              </h2>
              <p className="text-xs text-[#766257]">
                Low-stock items &amp; outstanding customer credit tabs
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs font-semibold">
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="inline-flex items-center gap-1 text-[#BE1A1A] hover:text-[#D0311E] cursor-pointer whitespace-nowrap"
              >
                <Package className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Restock</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('debts')}
                className="inline-flex items-center gap-1 text-[#5C493F] hover:text-[#231712] cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Debts</span>
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#E8DFD3]">
            {metrics.lowStockItems.length === 0 && metrics.openDebtTabs.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#766257]">
                All inventory levels are healthy and no open credit tabs need attention.
              </div>
            ) : (
              <>
                {metrics.lowStockItems.map((item) => (
                  <div
                    key={item.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#231712] truncate flex items-center gap-1.5">
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-[#D0311E] shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">{item.name}</span>
                      </p>
                      <p className="text-[#766257] font-mono mt-0.5">
                        {item.sku} · Reorder threshold {item.reorderLevel}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-[#BE1A1A] shrink-0">
                      {item.quantity <= 0 ? 'Out of stock' : `${item.quantity} left`}
                    </span>
                  </div>
                ))}

                {metrics.openDebtTabs.map((tab) => (
                  <div
                    key={tab.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 text-xs bg-[#FAF8F5]/50"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#231712] truncate">
                        Credit Tab · {tab.customerName}
                      </p>
                      <p className="text-[#766257] mt-0.5 truncate">
                        Due {tab.dueDate || 'On arrangement'} · Paid {formatCurrency(tab.paidAmount)}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-[#231712] shrink-0">
                      {formatCurrency(tab.balance)} due
                    </span>
                  </div>
                ))}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
