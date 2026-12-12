import { Fragment, useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { useApp } from '../context/AppContext';
import { formatCurrencyAmount, getComparisonCurrency } from '../utils/currency';
import { escapeHtml } from '../utils/helpers';

const inputClass =
  'px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white text-sm';

const varianceClass = (value) => {
  if (value === null || value === undefined) return 'text-gray-400';
  const amount = Number(value);
  if (amount === 0) return 'text-emerald-500';
  return amount < 0 ? 'text-red-500' : 'text-amber-500';
};

const downloadBlob = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

const PAGE_SIZE = 20;

const shiftDaysIso = (daysAgo) => {
  const dt = new Date();
  dt.setDate(dt.getDate() - daysAgo);
  const offset = dt.getTimezoneOffset() * 60000;
  return new Date(dt.getTime() - offset).toISOString().slice(0, 10);
};

const monthStartIso = () => {
  const dt = new Date();
  const offset = dt.getTimezoneOffset() * 60000;
  return `${new Date(dt.getTime() - offset).toISOString().slice(0, 7)}-01`;
};

const DailyReportsPage = () => {
  const { currencySettings, baseCurrency, language, showAlert, t } = useApp();
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [reports, setReports] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState(null);

  const fmtReport = (report, value) =>
    formatCurrencyAmount(value, report?.base_currency || baseCurrency);
  const secondaryCode = getComparisonCurrency(currencySettings);
  const fmtSecondary = (value) => formatCurrencyAmount(value, secondaryCode);
  const formatClosedBy = (report) => {
    if (!report?.closed_by || report.closed_by === 'auto' || report.metadata?.auto_closed) {
      return t('auto_closed_label');
    }
    return report.closed_by;
  };
  const rangeParams = useCallback(
    () => ({ ...(start && { start }), ...(end && { end }) }),
    [start, end],
  );

  useEffect(() => {
    let cancelled = false;
    axios
      .get('/daily-reports/', { params: { ...rangeParams(), page, page_size: PAGE_SIZE } })
      .then(({ data }) => {
        if (cancelled) return;
        if (Array.isArray(data)) {
          setReports(data);
          setTotalCount(data.length);
        } else {
          setReports(data.results ?? []);
          setTotalCount(Number(data.count || 0));
        }
      })
      .catch(() => {
        if (!cancelled) showAlert(t('reports_load_failed'), { title: t('dialog_error'), variant: 'danger' });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // showAlert and t change identity between renders; refetch only for a new range/page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeParams, page]);

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const applyPreset = (nextStart, nextEnd) => {
    setStart(nextStart);
    setEnd(nextEnd);
    setPage(1);
  };

  const exportExcel = async () => {
    try {
      const { data } = await axios.get('/daily-reports/export/', {
        params: { ...rangeParams(), lang: language },
        responseType: 'blob',
      });
      downloadBlob(data, 'daily-reports.xlsx');
    } catch {
      await showAlert(t('export_failed'), { title: t('dialog_error'), variant: 'danger' });
    }
  };

  // The browser's "Save as PDF" print option renders Arabic correctly.
  const exportPdf = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      showAlert(t('export_failed'), { title: t('dialog_error'), variant: 'danger' });
      return;
    }
    const headers = [
      t('report_date'), t('revenue_sessions'), t('revenue_sales'),
      t('total_revenue'), t('inventory_cost'), t('net_profit'), t('closed_by'),
    ];
    const rows = reports.map((report) => [
      report.date,
      fmtReport(report, report.revenue_sessions),
      fmtReport(report, report.revenue_standalone),
      fmtReport(report, report.total_revenue),
      fmtReport(report, report.total_cost),
      fmtReport(report, report.net_profit),
      formatClosedBy(report),
    ]);
    const cells = (values, tag) =>
      values.map((value) => `<${tag}>${escapeHtml(String(value))}</${tag}>`).join('');

    printWindow.document.write(`<!DOCTYPE html>
<html dir="${language === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8">
<title>${escapeHtml(t('daily_reports_title'))}</title>
<style>
  body { font-family: Tahoma, Arial, sans-serif; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #999; padding: 6px; text-align: start; }
  th { background: #eee; }
</style></head><body>
<h2>${escapeHtml(t('daily_reports_title'))}</h2>
<table><thead><tr>${cells(headers, 'th')}</tr></thead>
<tbody>${rows.map((row) => `<tr>${cells(row, 'td')}</tr>`).join('')}</tbody></table>
</body></html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  };

  const DetailItem = ({ label, value }) => (
    <div>
      <div className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">{label}</div>
      <div className="font-bold dark:text-gray-200 text-gray-800">{value}</div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl sm:text-2xl font-black dark:text-white text-gray-800 flex items-center gap-2">
          <i className="fas fa-file-lines text-indigo-500" />
          {t('daily_reports_title')}
        </h2>
        <p className="text-sm dark:text-gray-500 text-gray-400 mt-1">{t('daily_reports_subtitle')}</p>
      </div>

      <div className="rounded-xl p-3 sm:p-4 dark:bg-gray-800/80 bg-white border dark:border-gray-700 border-gray-200 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { label: t('last_7_days'), s: shiftDaysIso(7), e: shiftDaysIso(0) },
            { label: t('last_30_days'), s: shiftDaysIso(30), e: shiftDaysIso(0) },
            { label: t('this_month'), s: monthStartIso(), e: shiftDaysIso(0) },
            { label: t('all_time'), s: '', e: '' },
          ].map((preset) => {
            const active = start === preset.s && end === preset.e;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset.s, preset.e)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                  active
                    ? 'bg-indigo-500 text-white border-indigo-500'
                    : 'dark:bg-gray-900 bg-gray-50 dark:border-gray-700 border-gray-200 dark:text-gray-300 text-gray-600 hover:border-indigo-400'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
          <span className="ms-auto text-xs font-bold text-gray-400">
            {t('showing_count').replace('{count}', totalCount)}
          </span>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">{t('report_from')}</span>
            <input
              type="date"
              value={start}
              onChange={(event) => {
                setStart(event.target.value);
                setPage(1);
              }}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 mb-1">{t('report_to')}</span>
            <input
              type="date"
              value={end}
              onChange={(event) => {
                setEnd(event.target.value);
                setPage(1);
              }}
              className={inputClass}
            />
          </label>
          <div className="flex gap-2 ms-auto">
            <button
              type="button"
              onClick={exportExcel}
              disabled={reports.length === 0}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-bold transition disabled:opacity-50"
            >
              <i className="fas fa-file-excel me-2" />
              {t('export_excel')}
            </button>
            <button
              type="button"
              onClick={exportPdf}
              disabled={reports.length === 0}
              className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-sm font-bold transition disabled:opacity-50"
            >
              <i className="fas fa-file-pdf me-2" />
              {t('export_pdf')}
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-2xl overflow-hidden shadow-xl dark:bg-gray-800/70 bg-white/90">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="dark:bg-gray-900/80 bg-gray-100 dark:text-gray-300 text-gray-700">
              <tr>
                {['report_date', 'revenue_sessions', 'revenue_sales', 'total_revenue', 'inventory_cost', 'net_profit', 'closed_by'].map((key) => (
                  <th key={key} className="px-4 py-3 text-start">{t(key)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!loading && reports.length === 0 && (
                <tr>
                  <td colSpan="7" className="text-center py-8 dark:text-gray-400 text-gray-500">{t('no_reports')}</td>
                </tr>
              )}
              {reports.map((report) => {
                const countedVal = report.counted_base ?? report.counted_usd;
                const varianceVal = report.base_variance ?? report.usd_variance;
                const hasCashCount = countedVal !== null && countedVal !== undefined;
                const hasSecondaryCash =
                  Number(report.actual_local_received) > 0 || report.counted_local !== null;
                return (
                <Fragment key={report.id}>
                  <tr
                    onClick={() => setExpandedId((current) => (current === report.id ? null : report.id))}
                    className="cursor-pointer border-b dark:border-gray-700 border-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700/40"
                  >
                    <td className="px-4 py-2.5 font-mono text-xs dark:text-gray-300">{report.date}</td>
                    <td className="px-4 py-2.5 dark:text-gray-300">{fmtReport(report, report.revenue_sessions)}</td>
                    <td className="px-4 py-2.5 dark:text-gray-300">{fmtReport(report, report.revenue_standalone)}</td>
                    <td className="px-4 py-2.5 font-bold dark:text-white text-gray-800">{fmtReport(report, report.total_revenue)}</td>
                    <td className="px-4 py-2.5 text-rose-500">{fmtReport(report, report.total_cost)}</td>
                    <td className="px-4 py-2.5 font-bold text-emerald-500">{fmtReport(report, report.net_profit)}</td>
                    <td className="px-4 py-2.5 dark:text-gray-300 text-xs">{formatClosedBy(report)}</td>
                  </tr>
                  {expandedId === report.id && (
                    <tr className="border-b dark:border-gray-700 border-gray-200 bg-gray-50 dark:bg-gray-900/40">
                      <td colSpan="7" className="px-4 py-3">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                          <DetailItem label={t('expected_cash')} value={fmtReport(report, report.expected_base ?? report.actual_usd_received)} />
                          {hasCashCount && (
                            <>
                              <DetailItem label={t('counted_cash')} value={fmtReport(report, countedVal)} />
                              <DetailItem
                                label={t('cash_difference')}
                                value={
                                  <span className={varianceClass(varianceVal)}>
                                    {varianceVal === null || varianceVal === undefined ? '—' : fmtReport(report, varianceVal)}
                                  </span>
                                }
                              />
                            </>
                          )}
                          {hasSecondaryCash && (
                            <>
                              <DetailItem label={`${t('expected_cash')} (${secondaryCode})`} value={fmtSecondary(report.actual_local_received)} />
                              <DetailItem
                                label={`${t('counted_cash')} (${secondaryCode})`}
                                value={report.counted_local === null ? t('not_counted') : fmtSecondary(report.counted_local)}
                              />
                            </>
                          )}
                          <DetailItem label={t('running_at_close')} value={report.active_sessions_at_close} />
                          <DetailItem
                            label={t('report_updates')}
                            value={report.metadata?.revisions?.length || 0}
                          />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t dark:border-gray-700 border-gray-200 bg-gray-50/70 dark:bg-gray-900/50 flex items-center justify-between gap-3 flex-wrap">
            <span className="text-xs font-bold text-gray-500 dark:text-gray-400">
              {t('page_of').replace('{page}', page).replace('{total}', totalPages)}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-bold dark:text-gray-200 text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 transition"
              >
                {t('previous_page')}
              </button>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-bold dark:text-gray-200 text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 transition"
              >
                {t('next_page')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default DailyReportsPage;
