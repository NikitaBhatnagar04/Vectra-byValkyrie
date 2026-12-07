import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckSquare,
  Clock,
  Plus,
  RefreshCcw,
  RotateCcw,
  ShieldCheck,
  Square,
  Truck,
  XCircle,
} from 'lucide-react';
import { formatINR, getRecommendedStrategy } from '../engine/decisionEngine';
import type {
  ApprovalStatus,
  UserAccount,
  UserRole,
  VehicleRecord,
} from '../types/vectra';
import {
  ApprovalStatusLabel,
  ConfirmModal,
  HelpHint,
  VehicleImage,
} from './ui/VectraUI';

interface OrchestrationQueueProps {
  fleet: VehicleRecord[];
  userRole: UserRole;
  authToken: string;
  employees: UserAccount[];
  actionError: string | null;
  onDismissError: () => void;
  onApproveCase: (vehicleId: string) => void;
  onRejectCase: (vehicleId: string, reason: string) => void;
  onToggleTask: (vehicleId: string, taskId: string) => void;
  onAddTask: (
    vehicleId: string,
    task: {
      title: string;
      owner: string;
      store: string;
      dueDay: number;
      assignedEmployeeId?: string;
    }
  ) => void;
  onSimulateReassessment: (vehicleId: string) => void;
  onResetFleet: () => void;
  onInspectCase: (vehicleId: string) => void;
}

export function OrchestrationQueue({
  fleet,
  userRole,
  authToken,
  employees,
  actionError,
  onDismissError,
  onApproveCase,
  onRejectCase,
  onToggleTask,
  onAddTask,
  onSimulateReassessment,
  onResetFleet,
  onInspectCase,
}: OrchestrationQueueProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | ApprovalStatus>('ALL');
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionText, setRejectionText] = useState('');
  const [addingTaskId, setAddingTaskId] = useState<string | null>(null);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskOwner, setTaskOwner] = useState('Operations Desk');
  const [selectedAssigneeId, setSelectedAssigneeId] = useState('');
  const [taskDueDay, setTaskDueDay] = useState(2);
  const [expandedEvents, setExpandedEvents] = useState<Record<string, boolean>>({});
  const [confirmApproveId, setConfirmApproveId] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const isManager = userRole === 'MANAGER';

  const metrics = useMemo(() => {
    const awaitingApproval = fleet.filter(
      (v) =>
        v.approvalStatus === 'Pending Approval' ||
        v.approvalStatus === 'Reassessment Required'
    ).length;
    const allTasks = fleet.flatMap((v) => v.tasks);
    const openTasks = allTasks.filter((t) => t.status !== 'Completed').length;
    const urgentTasks = allTasks.filter(
      (t) => t.status !== 'Completed' && t.dueDay <= 2
    ).length;
    const activeTransfers = fleet.filter(
      (v) =>
        v.approvalStatus === 'Approved' && getRecommendedStrategy(v).usesTransfer
    ).length;
    return { awaitingApproval, openTasks, urgentTasks, activeTransfers };
  }, [fleet]);

  const filteredCases = fleet.filter((v) =>
    statusFilter === 'ALL' ? true : v.approvalStatus === statusFilter
  );

  const confirmApproveVehicle = useMemo(
    () => fleet.find((v) => v.id === confirmApproveId) ?? null,
    [fleet, confirmApproveId]
  );

  const submitRejection = (vehicleId: string) => {
    const clean = rejectionText.trim();
    if (!clean) return;
    onRejectCase(vehicleId, clean);
    setRejectingId(null);
    setRejectionText('');
  };

  const submitNewTask = (vehicle: VehicleRecord) => {
    const cleanTitle = taskTitle.trim();
    if (!cleanTitle) return;
    const emp = employees.find((e) => e.id === selectedAssigneeId);
    onAddTask(vehicle.id, {
      title: cleanTitle,
      owner: emp ? emp.name : taskOwner.trim() || 'Operations Desk',
      store: vehicle.storeName,
      dueDay: taskDueDay,
      assignedEmployeeId: emp?.id,
    });
    setAddingTaskId(null);
    setTaskTitle('');
    setSelectedAssigneeId('');
  };

  return (
    <div className="vectra-enter space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold text-[#1D4ED8]">
            Approvals, Execution Tasks &amp; Activity Log
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0B1742] text-balance">
            Tasks &amp; Approvals
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            {isManager
              ? 'Approve recovery plans, assign workshop and transport steps to team owners, and track every saved change.'
              : 'Execute assigned inspection, repair, and transfer steps for your assigned stores and keep progress updated.'}
          </p>
        </div>

        {isManager && (
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmResetOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Demo Inventory
            </button>
          </div>
        )}
      </div>

      {/* Operational KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Decisions Waiting for Sign-Off</div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#EA580C] tabular-nums">
            {metrics.awaitingApproval}
          </div>
          <p className="mt-1 text-xs text-slate-600">Require General Manager review</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Open Team Tasks</div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#0B1742] tabular-nums">
            {metrics.openTasks}
          </div>
          <p className="mt-1 text-xs text-slate-600">Across workshop, pricing &amp; dispatch</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Due Within 48 Hours</div>
          <div className="mt-2 font-mono text-2xl font-bold text-[#C2410C] tabular-nums">
            {metrics.urgentTasks}
          </div>
          <p className="mt-1 text-xs text-slate-600">Day 1–2 priority execution steps</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Approved Transfers Underway</div>
          <div className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {metrics.activeTransfers}
          </div>
          <p className="mt-1 text-xs text-slate-600">Inter-branch carrier dispatches active</p>
        </div>
      </div>

      {!isManager && (
        <div className="flex items-center gap-2.5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-[#0B1742]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
          <span>
            Signed in as <strong>Store Employee</strong>. You can update task status and log execution steps for your assigned stores; strategic plan approvals and rejections are restricted to Managers.
          </span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-700" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            className="font-semibold text-red-800 hover:underline whitespace-nowrap shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Workflow Stage Filter */}
      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 w-fit">
        {(
          [
            { id: 'ALL', label: 'All Cases' },
            { id: 'Pending Approval', label: 'Awaiting Approval' },
            { id: 'Reassessment Required', label: 'Needs Re-Review' },
            { id: 'Approved', label: 'Approved & Active' },
            { id: 'Rejected', label: 'Returned / Rejected' },
          ] as const
        ).map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => setStatusFilter(st.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              statusFilter === st.id
                ? 'bg-[#0B1742] text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {st.label}
          </button>
        ))}
      </div>

      {filteredCases.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
          <p className="text-sm font-semibold text-[#0B1742]">
            No recovery cases in &ldquo;{statusFilter}&rdquo;.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Switch back to All Cases to view every monitored vehicle and its action checklist.
          </p>
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className="mt-4 rounded-lg bg-[#0F1F5C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
          >
            Show All Cases
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredCases.map((vehicle) => {
            const rec = getRecommendedStrategy(vehicle);
            const completedTasks = vehicle.tasks.filter(
              (t) => t.status === 'Completed'
            ).length;
            const isExpanded = Boolean(expandedEvents[vehicle.id]);
            const visibleEvents = isExpanded ? vehicle.events : vehicle.events.slice(0, 5);

            return (
              <article
                key={vehicle.id}
                className="overflow-hidden rounded-xl border border-slate-200 bg-white p-5 sm:p-6"
              >
                <div className="flex flex-col gap-4 border-b border-slate-100 pb-5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex items-start gap-4">
                    <button
                      type="button"
                      onClick={() => onInspectCase(vehicle.id)}
                      className="hidden h-16 w-28 shrink-0 overflow-hidden rounded-lg border border-slate-200 sm:block"
                    >
                      <VehicleImage
                        vehicleId={vehicle.id}
                        modelName={vehicle.modelName}
                        imageUrl={vehicle.imageUrl}
                        authToken={authToken}
                        className="h-full w-full"
                      />
                    </button>

                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-bold text-[#0B1742]">
                          {vehicle.id}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{vehicle.storeName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {vehicle.daysInInventory} days parked
                        </span>
                        <span aria-hidden="true">·</span>
                        <ApprovalStatusLabel status={vehicle.approvalStatus} />
                      </div>

                      <h2 className="mt-1 text-base font-bold text-[#0B1742]">
                        {vehicle.year} {vehicle.modelName}
                        <span className="mx-2 text-slate-300">—</span>
                        <span className="text-[#1D4ED8]">{rec.label}</span>
                        <span className="ml-2 font-mono text-sm text-emerald-700 tabular-nums">
                          {rec.benefitVsDoNothing > 0
                            ? formatINR(rec.benefitVsDoNothing, true)
                            : 'Baseline'}
                        </span>
                      </h2>

                      {vehicle.rejectionReason && (
                        <p className="mt-1 text-xs font-medium text-red-700">
                          Manager note: {vehicle.rejectionReason}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onInspectCase(vehicle.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      Investigate
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>

                    {isManager && (
                      <>
                        <div className="inline-flex items-center">
                          <button
                            type="button"
                            onClick={() => onSimulateReassessment(vehicle.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                          >
                            <RefreshCcw className="h-3.5 w-3.5" />
                            Test 7-Day Shift
                          </button>
                          <HelpHint
                            label="Simulate 7-Day Market Shift"
                            text="Adds 7 days to lot age and +₹20/day to carrying cost to verify whether the recommended plan still holds or requires manager re-review."
                          />
                        </div>

                        {vehicle.approvalStatus !== 'Approved' && (
                          <button
                            type="button"
                            onClick={() => setConfirmApproveId(vehicle.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve Plan
                          </button>
                        )}

                        {vehicle.approvalStatus !== 'Rejected' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingId(vehicle.id);
                              setRejectionText('');
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Reject
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {isManager && rejectingId === vehicle.id && (
                  <div className="mt-4 flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50/70 p-3.5 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      value={rejectionText}
                      onChange={(e) => setRejectionText(e.target.value)}
                      placeholder="Explain why this plan is being returned or overridden..."
                      aria-label="Rejection rationale"
                      className="flex-1 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-red-500 focus:outline-none"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => submitRejection(vehicle.id)}
                        className="rounded-lg bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800"
                      >
                        Confirm Rejection
                      </button>
                      <button
                        type="button"
                        onClick={() => setRejectingId(null)}
                        className="rounded-lg px-2.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <div>
                    <div className="flex items-center justify-between text-xs font-bold text-[#0B1742]">
                      <span className="inline-flex items-center gap-1.5">
                        <Truck className="h-3.5 w-3.5 text-[#1D4ED8]" />
                        Team Action Checklist
                      </span>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-medium text-slate-500 tabular-nums">
                          {completedTasks}/{vehicle.tasks.length} done
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setAddingTaskId(addingTaskId === vehicle.id ? null : vehicle.id);
                            setTaskTitle('');
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:text-[#EA580C] whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          {isManager ? 'Assign Task' : 'Log Task'}
                        </button>
                      </div>
                    </div>

                    {addingTaskId === vehicle.id && (
                      <div className="mt-3 flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                        <input
                          type="text"
                          value={taskTitle}
                          onChange={(e) => setTaskTitle(e.target.value)}
                          placeholder="What needs to get done?"
                          aria-label="New task title"
                          className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          {isManager && employees.length > 0 ? (
                            <select
                              value={selectedAssigneeId}
                              onChange={(e) => setSelectedAssigneeId(e.target.value)}
                              aria-label="Assign to team member"
                              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                            >
                              <option value="">General Store Desk</option>
                              {employees
                                .filter((emp) => emp.status === 'Active')
                                .map((emp) => (
                                  <option key={emp.id} value={emp.id}>
                                    {emp.name} ({emp.role})
                                  </option>
                                ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              value={taskOwner}
                              onChange={(e) => setTaskOwner(e.target.value)}
                              placeholder="Assigned owner"
                              aria-label="Task owner"
                              className="w-40 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
                            />
                          )}

                          <div className="flex items-center gap-1.5 text-xs text-slate-600">
                            <span>Due Day</span>
                            <input
                              type="number"
                              min={1}
                              max={60}
                              value={taskDueDay}
                              onChange={(e) => setTaskDueDay(Number(e.target.value))}
                              aria-label="Due day"
                              className="w-16 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => submitNewTask(vehicle)}
                            className="rounded-lg bg-[#0F1F5C] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
                          >
                            Save Task
                          </button>
                          <button
                            type="button"
                            onClick={() => setAddingTaskId(null)}
                            className="px-2 py-1.5 text-xs text-slate-600 hover:text-slate-900"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    {vehicle.tasks.length === 0 ? (
                      <p className="mt-3 text-xs text-slate-400">
                        No action tasks needed while this vehicle stays on track.
                      </p>
                    ) : (
                      <div className="mt-3 divide-y divide-slate-100">
                        {vehicle.tasks.map((task) => {
                          const isDueSoon = task.status !== 'Completed' && task.dueDay <= 2;
                          return (
                            <button
                              key={task.id}
                              type="button"
                              onClick={() => onToggleTask(vehicle.id, task.id)}
                              className="flex w-full items-start justify-between gap-3 py-2.5 text-left transition-colors hover:bg-slate-50"
                            >
                              <div className="flex items-start gap-2.5">
                                {task.status === 'Completed' ? (
                                  <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                                ) : task.status === 'In Progress' ? (
                                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#EA580C]" />
                                ) : (
                                  <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                                )}
                                <div>
                                  <div
                                    className={`text-xs font-semibold ${
                                      task.status === 'Completed'
                                        ? 'text-slate-400 line-through'
                                        : 'text-slate-800'
                                    }`}
                                  >
                                    {task.title}
                                  </div>
                                  <div className="mt-0.5 text-xs text-slate-500">
                                    <span>{task.owner}</span>
                                    <span className="mx-1.5 text-slate-300">·</span>
                                    <span>{task.store}</span>
                                    <span className="mx-1.5 text-slate-300">·</span>
                                    <span
                                      className={isDueSoon ? 'font-semibold text-[#C2410C]' : ''}
                                    >
                                      Due Day {task.dueDay}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <span
                                className={`text-xs font-semibold whitespace-nowrap ${
                                  task.status === 'Completed'
                                    ? 'text-emerald-700'
                                    : task.status === 'In Progress'
                                      ? 'text-[#EA580C]'
                                      : 'text-slate-500'
                                }`}
                              >
                                {task.status}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs font-bold text-[#0B1742]">
                      <span>Activity Timeline</span>
                      {vehicle.events.length > 5 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedEvents((prev) => ({
                              ...prev,
                              [vehicle.id]: !isExpanded,
                            }))
                          }
                          className="font-semibold text-[#1D4ED8] hover:text-[#EA580C] whitespace-nowrap"
                        >
                          {isExpanded ? 'Show Latest 5' : `Show All (${vehicle.events.length})`}
                        </button>
                      )}
                    </div>
                    <div className="mt-3 space-y-3">
                      {visibleEvents.map((ev) => (
                        <div key={ev.id} className="relative pl-5 text-xs">
                          <span
                            className="absolute left-0 top-1.5 h-2 w-2 rounded-full bg-[#1D4ED8]"
                            aria-hidden="true"
                          />
                          <div className="flex flex-wrap items-center gap-2 text-slate-500">
                            <span className="font-mono">{ev.timestamp}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-[#0B1742]">{ev.eventType}</span>
                            <span aria-hidden="true">·</span>
                            <span>{ev.actor}</span>
                          </div>
                          <p className="mt-0.5 leading-relaxed text-slate-700">{ev.summary}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmApproveVehicle)}
        title={
          confirmApproveVehicle
            ? `Approve ${getRecommendedStrategy(confirmApproveVehicle).label} for ${
                confirmApproveVehicle.id
              }?`
            : ''
        }
        description={
          confirmApproveVehicle
            ? `This signs off on the recommended recovery plan (${formatINR(
                getRecommendedStrategy(confirmApproveVehicle).benefitVsDoNothing,
                true
              )} expected gain over holding) and starts execution tasks immediately.`
            : ''
        }
        confirmLabel="Approve Plan"
        tone="success"
        onConfirm={() => {
          if (confirmApproveVehicle) {
            onApproveCase(confirmApproveVehicle.id);
          }
          setConfirmApproveId(null);
        }}
        onCancel={() => setConfirmApproveId(null)}
      />

      <ConfirmModal
        open={confirmResetOpen}
        title="Restore initial demo inventory?"
        description="This resets all vehicles, stores, approvals, custom tasks, and destination selections back to the starting showcase dataset while keeping accounts and audit history intact."
        confirmLabel="Restore Demo State"
        tone="danger"
        onConfirm={() => {
          setConfirmResetOpen(false);
          onResetFleet();
        }}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
}
