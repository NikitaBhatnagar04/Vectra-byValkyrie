import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search, ShieldCheck } from 'lucide-react';
import type { AuditCategory, AuditLogEntry, StoreBranch } from '../types/vectra';

interface AuditLogViewProps {
  authToken: string;
  stores: StoreBranch[];
}

const CATEGORIES: Array<'ALL' | AuditCategory> = [
  'ALL',
  'Authentication',
  'Store',
  'Employee',
  'Vehicle',
  'Import',
  'Approval',
  'Decision',
  'Task',
  'Report',
  'Assumptions',
];

export function AuditLogView({ authToken, stores }: AuditLogViewProps) {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [storeId, setStoreId] = useState('ALL');
  const [category, setCategory] = useState<'ALL' | AuditCategory>('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (storeId !== 'ALL') params.set('storeId', storeId);
      if (category !== 'ALL') params.set('category', category);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      if (search.trim()) params.set('search', search.trim());

      const res = await fetch(`/api/audit-logs?${params.toString()}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Unable to load audit logs.');
      }
      setLogs(Array.isArray(data?.logs) ? data.logs : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch audit logs.');
    } finally {
      setLoading(false);
    }
  }, [authToken, storeId, category, fromDate, toDate, search]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  return (
    <div className="vectra-enter space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Manager-Only Append-Only Governance Record
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0B1742]">
            Audit Log
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Immutable chronological log of sign-ins, store and employee updates, vehicle entries, CSV imports, strategy decisions, approvals, tasks, and report exports.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchLogs()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Log
        </button>
      </div>

      {/* Filters */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 text-xs">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user, vehicle ID, action..."
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={storeId}
            onChange={(e) => setStoreId(e.target.value)}
            aria-label="Filter audit logs by store"
            className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 font-medium text-slate-700"
          >
            <option value="ALL">All Stores</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as 'ALL' | AuditCategory)}
            aria-label="Filter audit logs by category"
            className="h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 font-medium text-slate-700"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c === 'ALL' ? 'All Categories' : c}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="From date"
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-slate-700"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="To date"
              className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 text-slate-700"
            />
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Audit Entries Table */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Loading audit events...
          </div>
        ) : logs.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No audit events match the active filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 font-medium text-slate-500">
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">User &amp; Role</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Affected Record</th>
                  <th className="px-4 py-3">Change / Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                      {entry.timestamp}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#0B1742]">{entry.userName}</div>
                      <div className="text-[11px] text-slate-500">{entry.userRole}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#1D4ED8] whitespace-nowrap">
                      {entry.category}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {entry.action}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800">
                        {entry.affectedRecordLabel}
                      </div>
                      {entry.storeName && (
                        <div className="text-[11px] text-slate-500">{entry.storeName}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {entry.previousValue && (
                        <div>
                          <span className="text-slate-400">From:</span> {entry.previousValue}
                        </div>
                      )}
                      {entry.newValue && (
                        <div className="font-medium text-[#0B1742]">
                          <span className="font-normal text-slate-400">To:</span> {entry.newValue}
                        </div>
                      )}
                      {entry.details && (
                        <div className="text-[11px] text-slate-500">{entry.details}</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
