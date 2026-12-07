import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  FileUp,
  MapPin,
  PackageSearch,
  Plus,
  RefreshCw,
  Send,
  Wrench,
} from 'lucide-react';
import { formatINR } from '../engine/decisionEngine';
import type {
  RecoveryCase,
  RecoveryTask,
  SessionUser,
  StoreBranch,
  VehicleDocument,
  VehicleRecord,
} from '../types/vectra';
import type { WorkspaceActionFocus } from './RecoveryWorkspace';
import { RiskStatus, VehicleImage } from './ui/VectraUI';

interface EmployeeDashboardProps {
  user: SessionUser;
  authToken: string | null;
  stores: StoreBranch[];
  fleet: VehicleRecord[];
  recoveryCases: RecoveryCase[];
  onInspectVehicle: (vehicleId: string) => void;
  onUpdateTask: (
    vehicleId: string,
    taskId: string,
    payload: {
      status: RecoveryTask['status'];
      completionNotes?: string;
      evidenceDocId?: string;
    }
  ) => void;
  onUploadDocument: (
    vehicleId: string,
    file: File,
    category: VehicleDocument['category'],
    isImage: boolean
  ) => Promise<void>;
  onOpenTasksView: () => void;
  onOpenRecoveryWorkspace: (focus?: WorkspaceActionFocus, vehicleId?: string) => void;
  onOpenAddVehicle: () => void;
}

export function EmployeeDashboard({
  user,
  authToken,
  stores,
  fleet,
  recoveryCases,
  onInspectVehicle,
  onUpdateTask,
  onUploadDocument,
  onOpenTasksView,
  onOpenRecoveryWorkspace,
  onOpenAddVehicle,
}: EmployeeDashboardProps) {
  const [selectedTaskRef, setSelectedTaskRef] = useState<{
    vehicleId: string;
    task: RecoveryTask;
  } | null>(null);
  const [taskStatus, setTaskStatus] = useState<RecoveryTask['status']>('In Progress');
  const [completionNotes, setCompletionNotes] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  const summary = useMemo(() => {
    const allTasks = fleet.flatMap((v) =>
      v.tasks.map((t) => ({ vehicle: v, task: t }))
    );
    const myTasks = allTasks.filter(
      ({ task }) =>
        !task.assignedEmployeeId ||
        task.assignedEmployeeId === user.id ||
        task.owner.toLowerCase() === user.name.toLowerCase()
    );
    const dueToday = myTasks.filter(
      ({ task }) => task.status !== 'Completed' && task.dueDay <= 2
    );
    const overdue = myTasks.filter(
      ({ task }) => task.status === 'Pending' && task.dueDay === 1
    );
    const repairOrTransfer = myTasks.filter(
      ({ task }) =>
        task.status !== 'Completed' &&
        /repair|pump|radar|carrier|transfer|inspection/i.test(task.title)
    );
    const completedCount = myTasks.filter(
      ({ task }) => task.status === 'Completed'
    ).length;

    const myActiveCases = recoveryCases.filter(
      (c) =>
        c.status !== 'Outcome Recorded' &&
        c.status !== 'Rejected'
    );
    const awaitingReviewCases = recoveryCases.filter(
      (c) =>
        c.status === 'Submitted for Review' ||
        c.status === 'Under Manager Review'
    );
    const revisionCases = recoveryCases.filter(
      (c) => c.status === 'Revision Requested'
    );

    const recentUpdates = [...fleet]
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
      .slice(0, 4);

    return {
      myTasks,
      dueToday,
      overdue,
      repairOrTransfer,
      completedCount,
      myActiveCases,
      awaitingReviewCases,
      revisionCases,
      recentUpdates,
    };
  }, [fleet, recoveryCases, user.id, user.name]);

  const openTaskEditor = (vehicleId: string, task: RecoveryTask) => {
    setSelectedTaskRef({ vehicleId, task });
    setTaskStatus(task.status === 'Pending' ? 'In Progress' : 'Completed');
    setCompletionNotes(task.completionNotes ?? '');
  };

  const handleSaveTaskModal = () => {
    if (!selectedTaskRef) return;
    onUpdateTask(selectedTaskRef.vehicleId, selectedTaskRef.task.id, {
      status: taskStatus,
      completionNotes: completionNotes.trim() || undefined,
    });
    setSelectedTaskRef(null);
  };

  const handleEvidenceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedTaskRef) return;
    setUploadingDoc(true);
    try {
      await onUploadDocument(selectedTaskRef.vehicleId, file, 'Inspection', false);
    } finally {
      setUploadingDoc(false);
    }
  };

  return (
    <div className="vectra-enter space-y-8">
      {/* Operational Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold text-[#1D4ED8]">
            Employee Recovery Operations · {stores.map((s) => s.name.split(' — ')[0]).join(', ')}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0B1742] sm:text-3xl text-balance">
            Welcome back, {user.name}.
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Initiate recovery cases, diagnose slow-turning vehicles, source destination branches &amp; parts, and submit plans for Manager approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenAddVehicle}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-[#0B1742] hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4 text-[#1D4ED8]" />
            Add Store Vehicle
          </button>
          <button
            type="button"
            onClick={onOpenTasksView}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0B1742] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap"
          >
            <ClipboardCheck className="h-4 w-4 text-amber-300" />
            Open Task Queue
          </button>
        </div>
      </div>

      {/* Prominent Employee Recovery Actions */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {
            title: 'New Recovery Case',
            sub: 'Search vehicle or add unit & open structured case',
            icon: FilePlus2,
            tone: 'bg-[#EA580C] text-white hover:bg-[#DC4E07]',
            onClick: () => onOpenRecoveryWorkspace('new_case'),
          },
          {
            title: 'Diagnose Vehicle',
            sub: 'Record yard faults, condition & blocker findings',
            icon: Wrench,
            tone: 'bg-[#0B1742] text-white hover:bg-[#1D4ED8]',
            onClick: () => onOpenRecoveryWorkspace('diagnose'),
          },
          {
            title: 'Find Destination & Parts',
            sub: 'Compare branch demand & parts inventory catalog',
            icon: PackageSearch,
            tone: 'bg-white text-[#0B1742] border border-slate-200 hover:border-[#1D4ED8]',
            onClick: () => onOpenRecoveryWorkspace('sourcing'),
          },
          {
            title: 'Submit Recovery Plan',
            sub: 'Evaluate 6 strategies & send to Manager review',
            icon: Send,
            tone: 'bg-white text-[#0B1742] border border-slate-200 hover:border-[#EA580C]',
            onClick: () => onOpenRecoveryWorkspace('submit_plan'),
          },
        ].map((act) => {
          const Icon = act.icon;
          return (
            <button
              key={act.title}
              type="button"
              onClick={act.onClick}
              className={`flex items-start gap-3 rounded-xl p-4 text-left transition-all ${act.tone}`}
            >
              <Icon className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <div className="text-sm font-bold">{act.title}</div>
                <div className="mt-0.5 text-xs opacity-85">{act.sub}</div>
              </div>
            </button>
          );
        })}
      </section>

      {/* Employee Operational Summary Strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">My Assigned Vehicles</div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#0B1742] tabular-nums">
            {fleet.length}
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Across {stores.length} assigned {stores.length === 1 ? 'store' : 'stores'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">My Active Recovery Cases</div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#1D4ED8] tabular-nums">
            {summary.myActiveCases.length}
          </div>
          <p className="mt-1 text-xs text-slate-600">
            {summary.awaitingReviewCases.length} awaiting review · {summary.revisionCases.length} revision requested
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Tasks Due / Overdue</div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#EA580C] tabular-nums">
            {summary.dueToday.length}
          </div>
          <p className="mt-1 text-xs text-slate-600">
            {summary.overdue.length} urgent Day-1 items · {summary.completedCount} done
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Revision Requests</div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#C2410C] tabular-nums">
            {summary.revisionCases.length}
          </div>
          <p className="mt-1 text-xs text-slate-600">
            {summary.revisionCases.length > 0
              ? 'Manager feedback awaiting update'
              : 'All submitted plans on track'}
          </p>
        </div>
      </section>

      {/* Active Recovery Cases & Revision Requests */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0B1742]">
              Store Recovery Cases, Submitted Plans &amp; Revision Requests
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Open any case in Recovery Workspace to diagnose, source parts, submit plans, or log approved execution.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenRecoveryWorkspace('new_case')}
            className="text-xs font-semibold text-[#1D4ED8] hover:underline"
          >
            Open Recovery Workspace →
          </button>
        </div>

        {recoveryCases.length === 0 ? (
          <p className="mt-4 text-xs text-slate-500">
            No recovery cases logged for your assigned stores yet. Use &ldquo;New Recovery Case&rdquo; above to begin.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {recoveryCases.slice(0, 6).map((rc) => (
              <div
                key={rc.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#0B1742]">{rc.id}</span>
                    <span className="font-semibold text-slate-900">
                      {rc.vehicleId} · {rc.vehicleModelName}
                    </span>
                    <span className="font-semibold text-[#1D4ED8]">· {rc.status}</span>
                    {rc.status === 'Revision Requested' && (
                      <span className="inline-flex items-center gap-1 font-semibold text-[#C2410C]">
                        <RefreshCw className="h-3 w-3" />
                        Needs Revision
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-slate-500">
                    {rc.problemCategory}
                    {rc.decisionSnapshot
                      ? ` · Selected: ${rc.decisionSnapshot.selectedLabel} (${formatINR(rc.decisionSnapshot.benefitVsDoNothing, true)} vs Hold)`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onOpenRecoveryWorkspace(
                      rc.status === 'Draft' || rc.status === 'Revision Requested'
                        ? 'submit_plan'
                        : 'new_case',
                      rc.vehicleId
                    )
                  }
                  className="rounded-lg bg-[#0F1F5C] px-3 py-1.5 font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap"
                >
                  Open Case
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Assigned Stores + Active Tasks */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#0B1742]">
                Tasks Due Today, In Progress &amp; Overdue Work
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Open any task to update progress, add notes, attach inspection evidence, or mark completed.
              </p>
            </div>
          </div>

          {summary.myTasks.length === 0 ? (
            <p className="mt-6 text-xs text-slate-500">
              No active tasks in your assigned stores right now.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {summary.myTasks.map(({ vehicle, task }) => {
                const isOverdue = task.status === 'Pending' && task.dueDay === 1;
                return (
                  <div
                    key={task.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#0B1742]">
                          {vehicle.id}
                        </span>
                        <span className="font-semibold text-slate-900">{task.title}</span>
                        {isOverdue && (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Overdue / Day 1
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-slate-500">
                        {vehicle.modelName} · {task.store} · Due Day {task.dueDay} · Status:{' '}
                        <span className="font-semibold text-slate-800">{task.status}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openTaskEditor(vehicle.id, task)}
                        className="rounded-lg bg-[#0F1F5C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap"
                      >
                        {task.status === 'Completed' ? 'View Note' : 'Update & Submit'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Assigned Stores & Recently Updated Records */}
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-bold text-[#0B1742]">My Assigned Stores</h2>
            <div className="mt-3 divide-y divide-slate-100">
              {stores.map((s) => (
                <div key={s.id} className="py-3 text-xs first:pt-1">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-bold text-[#0B1742]">
                      <MapPin className="h-3.5 w-3.5 text-[#1D4ED8]" />
                      {s.name}
                    </span>
                    <span className="font-mono text-slate-600 tabular-nums">
                      {s.serviceBayUtilization}% bay load
                    </span>
                  </div>
                  <p className="mt-0.5 text-slate-500">
                    {s.address || s.city} · Manager: {s.managerName || 'Branch Lead'}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-bold text-[#0B1742]">Recently Completed &amp; Updated</h2>
            <div className="mt-3 divide-y divide-slate-100">
              {summary.recentUpdates.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onInspectVehicle(v.id)}
                  className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-xs hover:bg-slate-50"
                >
                  <div>
                    <div className="font-semibold text-[#0B1742]">
                      {v.id} · {v.modelName}
                    </div>
                    <div className="text-slate-500">
                      {v.events[0]?.summary ?? 'Updated record'}
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" />
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* Assigned Vehicles & Cases Grid */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-[#0B1742]">
              Assigned Store Vehicles &amp; Quick Actions
            </h2>
            <p className="text-xs text-slate-500">
              Click any vehicle to inspect diagnostics or start a recovery case.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Wrench className="h-3.5 w-3.5 text-[#EA580C]" />
            {summary.repairOrTransfer.length} repair/transfer tasks open
          </span>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {fleet.map((vehicle) => (
            <article
              key={vehicle.id}
              onClick={() => onInspectVehicle(vehicle.id)}
              className="group cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-white transition-all hover:border-[#1D4ED8]"
            >
              <div className="relative aspect-[16/9] w-full bg-slate-100">
                <VehicleImage
                  vehicleId={vehicle.id}
                  modelName={vehicle.modelName}
                  imageUrl={vehicle.imageUrl}
                  authToken={authToken}
                  className="h-full w-full"
                />
                <div
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/75 via-transparent to-transparent"
                  aria-hidden="true"
                />
                <div className="absolute bottom-3 left-3.5 right-3.5 flex items-end justify-between text-white">
                  <div>
                    <div className="font-mono text-[11px] font-semibold text-amber-300">
                      {vehicle.id} · {vehicle.storeName}
                    </div>
                    <div className="text-sm font-bold">
                      {vehicle.year} {vehicle.modelName}
                    </div>
                  </div>
                  <span className="font-mono text-xs font-semibold tabular-nums">
                    {vehicle.daysInInventory}d
                  </span>
                </div>
              </div>

              <div className="p-4 text-xs">
                <div className="flex items-center justify-between">
                  <RiskStatus tier={vehicle.riskTier} />
                  <span className="text-slate-500">
                    {vehicle.operationalStatus ?? 'Available'}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between text-slate-600">
                  <span>
                    {vehicle.tasks.filter((t) => t.status !== 'Completed').length} tasks ·{' '}
                    {vehicle.documents?.length ?? 0} docs
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenRecoveryWorkspace('diagnose', vehicle.id);
                    }}
                    className="font-semibold text-[#1D4ED8] hover:underline"
                  >
                    Recovery Case →
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Task Update & Completion Evidence Modal */}
      {selectedTaskRef && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="vectra-enter w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="text-xs font-semibold text-[#1D4ED8]">
              {selectedTaskRef.vehicleId} · Update Task Progress
            </div>
            <h3 className="mt-1 text-base font-bold text-[#0B1742]">
              {selectedTaskRef.task.title}
            </h3>

            <div className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Progress Status
                </label>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {(['Pending', 'In Progress', 'Completed'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setTaskStatus(st)}
                      className={`rounded-lg border py-2 text-xs font-semibold ${
                        taskStatus === st
                          ? 'border-[#0B1742] bg-[#0B1742] text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Completion / Inspection Notes
                </label>
                <textarea
                  rows={3}
                  value={completionNotes}
                  onChange={(e) => setCompletionNotes(e.target.value)}
                  placeholder="Describe work completed, parts installed, or odometer check..."
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Attach Verification Document (Optional PDF / Photo)
                </label>
                <label className="mt-1.5 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                  <FileUp className="h-4 w-4 text-[#1D4ED8]" />
                  {uploadingDoc ? 'Uploading evidence...' : 'Upload inspection PDF or image'}
                  <input
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,.csv,.txt"
                    onChange={handleEvidenceFile}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setSelectedTaskRef(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveTaskModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#DC4E07]"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Submit Update
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
