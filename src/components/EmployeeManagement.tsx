import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  KeyRound,
  Plus,
  Power,
  Shield,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  StoreBranch,
  UserAccount,
  UserRole,
  VehicleRecord,
} from '../types/vectra';
import { ConfirmModal } from './ui/VectraUI';

interface EmployeeManagementProps {
  currentUserId: string;
  employees: UserAccount[];
  stores: StoreBranch[];
  fleet: VehicleRecord[];
  onCreateEmployee: (payload: {
    name: string;
    email: string;
    role: UserRole;
    assignedStoreIds: string[];
    password?: string;
    phone?: string;
    jobTitle?: string;
  }) => Promise<{ ok: boolean; inviteCode?: string }>;
  onUpdateEmployee: (
    employeeId: string,
    payload: {
      name?: string;
      role?: UserRole;
      assignedStoreIds?: string[];
      phone?: string;
      jobTitle?: string;
      newPassword?: string;
    }
  ) => Promise<boolean>;
  onToggleEmployeeStatus: (
    employeeId: string,
    status: 'Active' | 'Deactivated'
  ) => Promise<void>;
  onRegenerateInvite: (
    employeeId: string
  ) => Promise<{ ok: boolean; inviteCode?: string }>;
}

export function EmployeeManagement({
  currentUserId,
  employees,
  stores,
  fleet,
  onCreateEmployee,
  onUpdateEmployee,
  onToggleEmployeeStatus,
  onRegenerateInvite,
}: EmployeeManagementProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('EMPLOYEE');
  const [assignedStoreIds, setAssignedStoreIds] = useState<string[]>(
    stores[0] ? [stores[0].id] : []
  );
  const [jobTitle, setJobTitle] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [issuedInvite, setIssuedInvite] = useState<{
    email: string;
    name: string;
    code: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const [statusTarget, setStatusTarget] = useState<{
    user: UserAccount;
    nextStatus: 'Active' | 'Deactivated';
  } | null>(null);

  const workloadMap = useMemo(() => {
    const map = new Map<string, { assigned: number; completed: number }>();
    const allTasks = fleet.flatMap((v) => v.tasks);
    for (const u of employees) {
      const scoped = allTasks.filter(
        (t) =>
          t.assignedEmployeeId === u.id ||
          t.owner.toLowerCase() === u.name.toLowerCase()
      );
      map.set(u.id, {
        assigned: scoped.length,
        completed: scoped.filter((t) => t.status === 'Completed').length,
      });
    }
    return map;
  }, [employees, fleet]);

  const openCreate = () => {
    setEditingUser(null);
    setName('');
    setEmail('');
    setRole('EMPLOYEE');
    setAssignedStoreIds(stores[0] ? [stores[0].id] : []);
    setJobTitle('Branch Lot Specialist');
    setPhone('');
    setPassword('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (u: UserAccount) => {
    setEditingUser(u);
    setName(u.name);
    setEmail(u.email);
    setRole(u.role);
    setAssignedStoreIds([...u.assignedStoreIds]);
    setJobTitle(u.jobTitle ?? '');
    setPhone(u.phone ?? '');
    setPassword('');
    setFormError(null);
    setModalOpen(true);
  };

  const toggleStoreCheckbox = (storeId: string) => {
    setAssignedStoreIds((prev) =>
      prev.includes(storeId) ? prev.filter((id) => id !== storeId) : [...prev, storeId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError('Full name is required.');
      return;
    }
    if (!editingUser && (!email.trim() || !email.includes('@'))) {
      setFormError('Valid work email is required.');
      return;
    }
    if (role === 'EMPLOYEE' && assignedStoreIds.length === 0) {
      setFormError('Select at least one store for an Employee account.');
      return;
    }
    if (password && password.length < 8) {
      setFormError('Password must be at least 8 characters if specified.');
      return;
    }

    setSaving(true);
    try {
      if (editingUser) {
        const ok = await onUpdateEmployee(editingUser.id, {
          name: name.trim(),
          role,
          assignedStoreIds: role === 'MANAGER' ? [] : assignedStoreIds,
          jobTitle: jobTitle.trim(),
          phone: phone.trim(),
          newPassword: password || undefined,
        });
        if (ok) setModalOpen(false);
      } else {
        const res = await onCreateEmployee({
          name: name.trim(),
          email: email.trim(),
          role,
          assignedStoreIds: role === 'MANAGER' ? [] : assignedStoreIds,
          password: password || undefined,
          jobTitle: jobTitle.trim() || undefined,
          phone: phone.trim() || undefined,
        });
        if (res.ok) {
          if (res.inviteCode) {
            setIssuedInvite({
              email: email.trim().toLowerCase(),
              name: name.trim(),
              code: res.inviteCode,
            });
            setCopiedCode(false);
          }
          setModalOpen(false);
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRegen = async (u: UserAccount) => {
    const res = await onRegenerateInvite(u.id);
    if (res.ok && res.inviteCode) {
      setIssuedInvite({
        email: u.email,
        name: u.name,
        code: res.inviteCode,
      });
      setCopiedCode(false);
    }
  };

  const copyCode = async () => {
    if (!issuedInvite) return;
    try {
      await navigator.clipboard.writeText(issuedInvite.code);
      setCopiedCode(true);
    } catch {
      setCopiedCode(false);
    }
  };

  return (
    <div className="vectra-enter space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold text-[#1D4ED8]">
            Team Accounts, Store Permissions &amp; Onboarding
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0B1742]">
            Manage Employees
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Invite employees with one-time activation codes, assign one or more stores, adjust roles, or deactivate accounts while preserving audit history.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-[#EA580C] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#DC4E07] whitespace-nowrap shrink-0"
        >
          <UserPlus className="h-4 w-4" />
          Add / Invite Employee
        </button>
      </div>

      {/* One-time Invite Code Display */}
      {issuedInvite && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-xl border border-blue-200 bg-blue-50 p-5 text-xs text-[#0B1742] sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <div className="inline-flex items-center gap-1.5 font-bold text-[#1D4ED8]">
              <KeyRound className="h-4 w-4" />
              One-Time Employee Activation Code Issued
            </div>
            <p className="mt-1 text-slate-700">
              Share this onboarding code securely with <strong>{issuedInvite.name}</strong> (
              <span className="font-mono">{issuedInvite.email}</span>). They can use{' '}
              <strong>Activate Invite</strong> on the sign-in page to set their personal password.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="rounded-lg border border-blue-300 bg-white px-3.5 py-2 font-mono text-sm font-bold text-[#0B1742]">
              {issuedInvite.code}
            </span>
            <button
              type="button"
              onClick={copyCode}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1742] px-3 py-2 font-semibold text-white hover:bg-[#1D4ED8]"
            >
              {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedCode ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() => setIssuedInvite(null)}
              aria-label="Close invite banner"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-blue-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Team Directory Table */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                <th className="px-5 py-3">Team Member</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Assigned Stores</th>
                <th className="px-4 py-3">Credentials</th>
                <th className="px-4 py-3 text-right">Tasks</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {employees.map((u) => {
                const work = workloadMap.get(u.id) ?? { assigned: 0, completed: 0 };
                const isSelf = u.id === currentUserId;
                const isDeactivated = u.status === 'Deactivated';
                const storeLabel =
                  u.role === 'MANAGER'
                    ? 'All Organisation Stores'
                    : u.assignedStoreIds
                        .map(
                          (id) =>
                            stores.find((s) => s.id === id)?.name.split(' — ')[0] ?? id
                        )
                        .join(', ') || 'None';

                return (
                  <tr key={u.id} className={isDeactivated ? 'bg-slate-50/70 opacity-75' : ''}>
                    <td className="px-5 py-3.5">
                      <div className="font-bold text-[#0B1742]">
                        {u.name} {isSelf && <span className="text-[#1D4ED8]">(You)</span>}
                      </div>
                      <div className="mt-0.5 text-slate-500">
                        {u.email} · {u.jobTitle || u.role}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-semibold text-slate-800 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        {u.role === 'MANAGER' && (
                          <Shield className="h-3.5 w-3.5 text-[#EA580C]" />
                        )}
                        {u.role}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-slate-700">{storeLabel}</td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      {u.hasPassword ? (
                        <span className="font-semibold text-emerald-700">
                          Password Set
                        </span>
                      ) : u.hasPendingInvite ? (
                        <span className="font-semibold text-[#C2410C]">
                          Invite Pending
                        </span>
                      ) : (
                        <span className="text-slate-400">Needs Invite</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">
                      {work.completed}/{work.assigned}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          isDeactivated ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="inline h-3 w-3 mr-1" />
                          Edit
                        </button>
                        {u.status === 'Active' && (
                          <button
                            type="button"
                            onClick={() => void handleRegen(u)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-[#1D4ED8] hover:bg-blue-50"
                          >
                            <KeyRound className="inline h-3 w-3 mr-1" />
                            New Invite
                          </button>
                        )}
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() =>
                              setStatusTarget({
                                user: u,
                                nextStatus: isDeactivated ? 'Active' : 'Deactivated',
                              })
                            }
                            className={`rounded-lg border px-2.5 py-1.5 font-semibold ${
                              isDeactivated
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-red-50 hover:text-red-700'
                            }`}
                          >
                            <Power className="inline h-3 w-3 mr-1" />
                            {isDeactivated ? 'Reactivate' : 'Deactivate'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add / Edit Employee Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="vectra-enter max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <div className="text-xs font-semibold text-[#1D4ED8]">
                  {editingUser ? 'Update Permissions & Profile' : 'Employee Onboarding'}
                </div>
                <h2 className="mt-0.5 text-lg font-bold text-[#0B1742]">
                  {editingUser ? editingUser.name : 'Add / Invite Team Member'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block font-semibold text-slate-700">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Priya Menon"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Work Email *</label>
                  <input
                    type="email"
                    required
                    disabled={Boolean(editingUser)}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="priya@valkyrieauto.in"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 disabled:opacity-60 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block font-semibold text-slate-700">Access Role</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900"
                  >
                    <option value="EMPLOYEE">Employee (Scoped to Assigned Stores)</option>
                    <option value="MANAGER">Manager (Full Organisation Access)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Job Title</label>
                  <input
                    type="text"
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    placeholder="Service & Lot Lead"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900"
                  />
                </div>
              </div>

              {role === 'EMPLOYEE' && (
                <div>
                  <label className="block font-semibold text-slate-700">
                    Assigned Stores * (Server-enforced access scope)
                  </label>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {stores.map((st) => {
                      const checked = assignedStoreIds.includes(st.id);
                      return (
                        <label
                          key={st.id}
                          className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 ${
                            checked
                              ? 'border-[#1D4ED8] bg-blue-50 text-[#0B1742]'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleStoreCheckbox(st.id)}
                            className="accent-[#0B1742]"
                          />
                          <span className="truncate font-medium">
                            {st.id} · {st.name.split(' — ')[0]}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block font-semibold text-slate-700">Phone</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98..."
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">
                    {editingUser
                      ? 'Reset Password (optional)'
                      : 'Direct Password (optional — leave blank for Invite Code)'}
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      editingUser ? 'Leave unchanged' : 'Leave blank to generate code'
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-4 py-2 font-semibold text-white hover:bg-[#DC4E07] disabled:opacity-60"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {saving
                    ? 'Saving...'
                    : editingUser
                      ? 'Save Changes'
                      : password
                        ? 'Create Account'
                        : 'Create & Issue Invite Code'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(statusTarget)}
        title={
          statusTarget
            ? `${statusTarget.nextStatus === 'Deactivated' ? 'Deactivate' : 'Reactivate'} ${
                statusTarget.user.name
              }?`
            : ''
        }
        description={
          statusTarget?.nextStatus === 'Deactivated'
            ? 'This blocks sign-in immediately while preserving all completed tasks, uploaded evidence, and audit log history.'
            : 'Reactivating restores this team member’s access to their assigned stores.'
        }
        confirmLabel={
          statusTarget?.nextStatus === 'Deactivated'
            ? 'Deactivate Account'
            : 'Reactivate Account'
        }
        tone={statusTarget?.nextStatus === 'Deactivated' ? 'danger' : 'success'}
        onConfirm={() => {
          if (statusTarget) {
            void onToggleEmployeeStatus(statusTarget.user.id, statusTarget.nextStatus);
          }
          setStatusTarget(null);
        }}
        onCancel={() => setStatusTarget(null)}
      />
    </div>
  );
}
