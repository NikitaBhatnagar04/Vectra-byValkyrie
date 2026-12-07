import React, { useCallback, useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  FileBarChart2,
  FileDown,
  FileSpreadsheet,
  RefreshCw,
} from 'lucide-react';
import { formatINR } from '../engine/decisionEngine';
import type { ManagerReportPayload, StoreBranch } from '../types/vectra';

interface ReportsViewProps {
  authToken: string;
  stores: StoreBranch[];
  onToast: (type: 'success' | 'error', message: string) => void;
}

export function ReportsView({ authToken, stores, onToast }: ReportsViewProps) {
  const [report, setReport] = useState<ManagerReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [storeId, setStoreId] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exportingCsv, setExportingCsv] = useState(false);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (storeId !== 'ALL') params.set('storeId', storeId);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);

      const res = await fetch(`/api/reports/summary?${params.toString()}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to generate organisation report.');
      }
      setReport(data.report as ManagerReportPayload);
    } catch (err) {
      onToast(
        'error',
        err instanceof Error ? err.message : 'Unable to generate report.'
      );
    } finally {
      setLoading(false);
    }
  }, [authToken, storeId, fromDate, toDate, onToast]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleDownloadCsv = async () => {
    setExportingCsv(true);
    try {
      const params = new URLSearchParams();
      if (storeId !== 'ALL') params.set('storeId', storeId);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);

      const res = await fetch(`/api/reports/export.csv?${params.toString()}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'CSV export failed.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vectra-report-${storeId.toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      onToast('success', 'Organisation CSV report downloaded and logged.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!report) return;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    let y = 48;
    const lineH = 16;

    const addHeading = (title: string) => {
      if (y > 750) {
        doc.addPage();
        y = 48;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(11, 23, 66);
      doc.text(title, 42, y);
      y += 18;
    };

    const addLine = (text: string) => {
      if (y > 780) {
        doc.addPage();
        y = 48;
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(51, 65, 85);
      const wrapped = doc.splitTextToSize(text, 510);
      doc.text(wrapped, 42, y);
      y += wrapped.length * lineH;
    };

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(11, 23, 66);
    doc.text('VECTRA Organisation Operations & Recovery Report', 42, y);
    y += 20;
    addLine(
      `${report.organizationName} | Scope: ${report.filters.storeId} | Generated: ${report.generatedAt}`
    );
    y += 8;

    addHeading('1. Executive Summary (Actual & Predicted)');
    addLine(
      `Stores: ${report.executiveSummary.activeStores} active / ${report.executiveSummary.totalStores} total | Monitored Vehicles: ${report.executiveSummary.totalVehicles} (Healthy: ${report.executiveSummary.healthyVehicles}, At Risk: ${report.executiveSummary.atRiskVehicles}, Critical: ${report.executiveSummary.criticalVehicles})`
    );
    addLine(
      `Pending Approvals: ${report.executiveSummary.pendingApprovals} | Tied-Up Capital (Actual): ${formatINR(report.executiveSummary.trappedCapital)} | Predicted Potential Uplift: ${formatINR(report.executiveSummary.totalPotentialUplift, true)} | Approved Realised Uplift: ${formatINR(report.executiveSummary.realisedUplift, true)}`
    );
    y += 6;

    addHeading('2. Store Performance Breakdown');
    for (const s of report.storePerformance) {
      addLine(
        `${s.storeId} · ${s.storeName} (${s.city}, ${s.status}): ${s.vehicleCount} vehicles (${s.agedCount} aged, avg ${s.avgDaysHeld}d held) | Predicted Uplift ${formatINR(s.expectedUplift, true)} | Approved Realised ${formatINR(s.realisedUplift, true)}`
      );
    }
    y += 6;

    addHeading('3. Vehicle Intelligence & Model Benchmarks');
    addLine(
      `[Simulated / Offline Holdout Reference] MAE: ${report.vehicleIntelligence.modelBenchmarks.maeDays}d | C-Index: ${report.vehicleIntelligence.modelBenchmarks.cIndex} | Precision@10%: ${report.vehicleIntelligence.modelBenchmarks.precisionAt10Pct}%`
    );
    for (const v of report.vehicleIntelligence.vehicles) {
      addLine(
        `${v.id} ${v.modelName} (${v.storeName}) — ${v.riskTier}, ${v.daysInInventory}d held / ${v.predictedMedianDays}d pred | Strategy: ${v.recommendedStrategy} [${v.approvalStatus}] | Net ${formatINR(v.expectedNetRecovery)} (${formatINR(v.expectedUplift, true)})`
      );
    }
    y += 6;

    addHeading('4. Recovery Spend & Strategy Totals');
    addLine(
      `Expected Net Recovery: ${formatINR(report.recoveryPerformance.totalExpectedNetRecovery)} | Projected Holding: ${formatINR(report.recoveryPerformance.totalHoldingCost)} | Repair Spend: ${formatINR(report.recoveryPerformance.totalRepairSpend)} | Transfer Spend: ${formatINR(report.recoveryPerformance.totalTransferSpend)}`
    );
    y += 6;

    addHeading('5. Employee Operations (Actual)');
    addLine(
      `Team: ${report.employeeOperations.activeEmployees} active / ${report.employeeOperations.totalEmployees} total | Tasks: ${report.employeeOperations.completedTasks}/${report.employeeOperations.totalTasks} completed (${report.employeeOperations.overdueTasks} Day-1 urgent)`
    );
    for (const emp of report.employeeOperations.workload) {
      addLine(
        `${emp.name} (${emp.role}) — Stores: ${emp.assignedStores} | Tasks: ${emp.completedTasks}/${emp.assignedTasks} done`
      );
    }
    y += 6;

    addHeading('6. Recent Audit Log Summary');
    for (const a of report.auditSummary.slice(0, 12)) {
      addLine(`[${a.timestamp}] ${a.userName} (${a.category}): ${a.action}`);
    }

    doc.save(`vectra-organisation-report-${storeId.toLowerCase()}.pdf`);

    try {
      await fetch('/api/reports/log-pdf', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ storeId }),
      });
    } catch {
      // non-fatal
    }
    onToast('success', 'Organisation PDF report downloaded and logged.');
  };

  return (
    <div className="vectra-enter space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8]">
            <FileBarChart2 className="h-3.5 w-3.5" />
            Manager-Only Organisation Reporting &amp; Exports
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0B1742]">
            Organisation Reports
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Live database-backed report across executive metrics, store performance, vehicle intelligence, recovery spend, employee execution, and audit activity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={!report || exportingCsv}
            onClick={() => void handleDownloadCsv()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
            {exportingCsv ? 'Exporting...' : 'Download CSV'}
          </button>
          <button
            type="button"
            disabled={!report}
            onClick={() => void handleDownloadPdf()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC4E07] disabled:opacity-50"
          >
            <FileDown className="h-3.5 w-3.5" />
            Download PDF
          </button>
        </div>
      </div>

      {/* Filters */}
      <section className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs">
        <select
          value={storeId}
          onChange={(e) => setStoreId(e.target.value)}
          aria-label="Filter report by store"
          className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 font-medium text-slate-800"
        >
          <option value="ALL">All Stores (Organisation-Wide)</option>
          {stores.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-2">
          <span className="text-slate-500">Audit Window:</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="Report start date"
            className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-slate-700"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="Report end date"
            className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-slate-700"
          />
        </div>

        <button
          type="button"
          onClick={() => void loadReport()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B1742] px-3.5 font-semibold text-white hover:bg-[#1D4ED8]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Report
        </button>
      </section>

      {loading || !report ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-xs text-slate-500">
          Compiling live organisation report...
        </div>
      ) : (
        <div className="space-y-6">
          {/* 1. Executive Summary */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0B1742]">
                1. Executive Summary
              </h2>
              <span className="text-xs font-medium text-slate-500">
                Actual Records + Predicted Outcomes · Generated {report.generatedAt}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-5 text-xs">
              <div>
                <div className="text-slate-500">Stores (Actual)</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0B1742] tabular-nums">
                  {report.executiveSummary.activeStores}/{report.executiveSummary.totalStores}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Monitored Fleet (Actual)</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0B1742] tabular-nums">
                  {report.executiveSummary.totalVehicles} units
                </div>
              </div>
              <div>
                <div className="text-slate-500">Tied-Up Capital (Actual)</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#EA580C] tabular-nums">
                  {formatINR(report.executiveSummary.trappedCapital)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Potential Uplift (Predicted)</div>
                <div className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
                  {formatINR(report.executiveSummary.totalPotentialUplift, true)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Authorised Uplift (Actual)</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#1D4ED8] tabular-nums">
                  {formatINR(report.executiveSummary.realisedUplift, true)}
                </div>
              </div>
            </div>
          </section>

          {/* 2. Store Performance */}
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-6 py-4">
              <h2 className="text-base font-bold text-[#0B1742]">
                2. Store Performance
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-5 py-3">Branch</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Vehicles (Actual)</th>
                    <th className="px-4 py-3 text-right">Aged</th>
                    <th className="px-4 py-3 text-right">Avg Days Held</th>
                    <th className="px-4 py-3 text-right">Predicted Uplift</th>
                    <th className="px-5 py-3 text-right">Authorised Uplift</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.storePerformance.map((s) => (
                    <tr key={s.storeId}>
                      <td className="px-5 py-3 font-semibold text-[#0B1742]">
                        {s.storeName} <span className="text-slate-400">({s.city})</span>
                      </td>
                      <td className="px-4 py-3">{s.status}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {s.vehicleCount}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {s.agedCount} ({s.criticalCount} critical)
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {s.avgDaysHeld}d
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-emerald-700 tabular-nums">
                        {formatINR(s.expectedUplift, true)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-semibold text-[#1D4ED8] tabular-nums">
                        {formatINR(s.realisedUplift, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 3. Vehicle Intelligence */}
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-6 py-4">
              <div>
                <h2 className="text-base font-bold text-[#0B1742]">
                  3. Vehicle Intelligence &amp; Model Reference
                </h2>
                <p className="text-xs text-slate-500">
                  {report.vehicleIntelligence.modelBenchmarks.note}
                </p>
              </div>
              <div className="font-mono text-xs text-[#1D4ED8] tabular-nums">
                [Simulated Benchmark] MAE {report.vehicleIntelligence.modelBenchmarks.maeDays}d · C-Index{' '}
                {report.vehicleIntelligence.modelBenchmarks.cIndex} · P@10%{' '}
                {report.vehicleIntelligence.modelBenchmarks.precisionAt10Pct}%
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="px-5 py-3">Vehicle</th>
                    <th className="px-4 py-3">Store</th>
                    <th className="px-4 py-3 text-right">Held / Pred</th>
                    <th className="px-4 py-3">Top Blocker</th>
                    <th className="px-4 py-3">Recommended</th>
                    <th className="px-4 py-3">Approval</th>
                    <th className="px-5 py-3 text-right">Expected Net / Uplift</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.vehicleIntelligence.vehicles.map((v) => (
                    <tr key={v.id}>
                      <td className="px-5 py-3 font-semibold text-[#0B1742]">
                        {v.id} · {v.modelName}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{v.storeName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {v.daysInInventory}d / {v.predictedMedianDays}d
                      </td>
                      <td className="px-4 py-3 text-slate-600">{v.topBlocker}</td>
                      <td className="px-4 py-3 font-semibold text-[#1D4ED8]">
                        {v.recommendedStrategy}
                      </td>
                      <td className="px-4 py-3">{v.approvalStatus}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums">
                        <span className="font-bold text-[#0B1742]">
                          {formatINR(v.expectedNetRecovery)}
                        </span>{' '}
                        <span className="text-emerald-700">
                          ({formatINR(v.expectedUplift, true)})
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 4 & 5: Recovery Performance & Employee Operations */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-bold text-[#0B1742]">
                4. Recovery Performance &amp; Cost Breakdown (Predicted)
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-4 text-xs">
                <div>
                  <div className="text-slate-500">Expected Net Recovery</div>
                  <div className="mt-1 font-mono text-lg font-bold text-[#0B1742] tabular-nums">
                    {formatINR(report.recoveryPerformance.totalExpectedNetRecovery)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Projected Carrying Cost</div>
                  <div className="mt-1 font-mono text-lg font-bold text-[#C2410C] tabular-nums">
                    {formatINR(report.recoveryPerformance.totalHoldingCost)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Repair Budget Total</div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-800 tabular-nums">
                    {formatINR(report.recoveryPerformance.totalRepairSpend)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Carrier Transfer Budget</div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-800 tabular-nums">
                    {formatINR(report.recoveryPerformance.totalTransferSpend)}
                  </div>
                </div>
              </div>
              <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-600">
                Strategy Mix:{' '}
                {Object.entries(report.recoveryPerformance.strategyCounts)
                  .map(([k, count]) => `${k}: ${count}`)
                  .join(' · ')}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-bold text-[#0B1742]">
                5. Employee Operations (Actual)
              </h2>
              <div className="mt-3 flex flex-wrap gap-6 text-xs text-slate-700 tabular-nums">
                <span>
                  Team: <strong>{report.employeeOperations.activeEmployees}</strong> active
                </span>
                <span>
                  Tasks Done:{' '}
                  <strong>
                    {report.employeeOperations.completedTasks}/
                    {report.employeeOperations.totalTasks}
                  </strong>
                </span>
                <span className="text-[#C2410C]">
                  Day-1 Urgent: <strong>{report.employeeOperations.overdueTasks}</strong>
                </span>
              </div>
              <div className="mt-4 divide-y divide-slate-100 text-xs">
                {report.employeeOperations.workload.length === 0 ? (
                  <p className="py-2 text-slate-500">No active accounts logged yet.</p>
                ) : (
                  report.employeeOperations.workload.map((w) => (
                    <div key={w.employeeId} className="flex items-center justify-between py-2">
                      <div>
                        <span className="font-semibold text-[#0B1742]">{w.name}</span>{' '}
                        <span className="text-slate-500">({w.assignedStores})</span>
                      </div>
                      <span className="font-mono font-semibold text-slate-800 tabular-nums">
                        {w.completedTasks}/{w.assignedTasks} done
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* 6. Audit Summary */}
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-bold text-[#0B1742]">
              6. Recent Audit Log Summary ({report.auditSummary.length} events in window)
            </h2>
            <div className="mt-3 divide-y divide-slate-100 text-xs">
              {report.auditSummary.slice(0, 10).map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <span className="font-semibold text-[#0B1742]">{a.userName}</span>{' '}
                    <span className="text-slate-500">({a.category})</span> — {a.action}
                  </div>
                  <span className="font-mono text-slate-400 tabular-nums">{a.timestamp}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
