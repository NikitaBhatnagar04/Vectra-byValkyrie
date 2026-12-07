import React, { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Edit3,
  Mail,
  MapPin,
  Phone,
  Plus,
  Power,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { formatINR, getRecommendedStrategy } from '../engine/decisionEngine';
import type {
  DailyOpeningHours,
  StoreBranch,
  StoreCoordinates,
  UserAccount,
  VehicleRecord,
  WeekdayKey,
} from '../types/vectra';
import { getStoreOpenStatus, WEEKDAYS_ORDER } from '../utils/geoAndHours';
import { ConfirmModal, RiskStatus } from './ui/VectraUI';

interface StoreManagementProps {
  stores: StoreBranch[];
  fleet: VehicleRecord[];
  employees: UserAccount[];
  onCreateStore: (payload: {
    id?: string;
    name: string;
    city: string;
    address: string;
    phone: string;
    email: string;
    managerName: string;
    coordinates?: StoreCoordinates;
    timezone?: string;
    openingHours?: Record<WeekdayKey, DailyOpeningHours>;
    evDemandIndex: number;
    suvDemandIndex: number;
    sedanDemandIndex: number;
    serviceBayUtilization: number;
    partsInStock: string[];
  }) => Promise<boolean>;
  onUpdateStore: (
    storeId: string,
    payload: Partial<StoreBranch>
  ) => Promise<boolean>;
  onToggleStoreStatus: (
    storeId: string,
    status: 'Active' | 'Inactive'
  ) => Promise<void>;
  onInspectVehicle: (vehicleId: string) => void;
  onNavigateEmployees: () => void;
}

const DEFAULT_HOURS_MAP: Record<WeekdayKey, DailyOpeningHours> = {
  Mon: { open: '09:30', close: '19:30' },
  Tue: { open: '09:30', close: '19:30' },
  Wed: { open: '09:30', close: '19:30' },
  Thu: { open: '09:30', close: '19:30' },
  Fri: { open: '09:30', close: '19:30' },
  Sat: { open: '10:00', close: '19:00' },
  Sun: { open: '10:30', close: '17:00' },
};

interface StoreFormState {
  id: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  email: string;
  managerName: string;
  lat: string;
  lng: string;
  timezone: string;
  includeHours: boolean;
  openingHours: Record<WeekdayKey, DailyOpeningHours>;
  evDemandIndex: number;
  suvDemandIndex: number;
  sedanDemandIndex: number;
  serviceBayUtilization: number;
  partsText: string;
}

const EMPTY_FORM: StoreFormState = {
  id: '',
  name: '',
  city: '',
  address: '',
  phone: '+91 11 4082 5500',
  email: '',
  managerName: '',
  lat: '',
  lng: '',
  timezone: 'Asia/Kolkata',
  includeHours: true,
  openingHours: { ...DEFAULT_HOURS_MAP },
  evDemandIndex: 78,
  suvDemandIndex: 76,
  sedanDemandIndex: 72,
  serviceBayUtilization: 60,
  partsText: '12V Auxiliary Battery, Brake Pad Kit, Cabin Air Assembly',
};

export function StoreManagement({
  stores,
  fleet,
  employees,
  onCreateStore,
  onUpdateStore,
  onToggleStoreStatus,
  onInspectVehicle,
  onNavigateEmployees,
}: StoreManagementProps) {
  const [selectedStoreId, setSelectedStoreId] = useState<string>(
    stores[0]?.id ?? ''
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStore, setEditingStore] = useState<StoreBranch | null>(null);
  const [form, setForm] = useState<StoreFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusTarget, setStatusTarget] = useState<{
    store: StoreBranch;
    nextStatus: 'Active' | 'Inactive';
  } | null>(null);

  const storeStats = useMemo(() => {
    const map = new Map<
      string,
      {
        vehicles: VehicleRecord[];
        agedCount: number;
        criticalCount: number;
        potentialUplift: number;
        assignedStaff: UserAccount[];
      }
    >();

    for (const st of stores) {
      const vehicles = fleet.filter((v) => v.storeId === st.id);
      const agedCount = vehicles.filter((v) => v.riskTier !== 'Nominal').length;
      const criticalCount = vehicles.filter((v) => v.riskTier === 'Critical').length;
      const potentialUplift = vehicles.reduce(
        (sum, v) => sum + Math.max(0, getRecommendedStrategy(v).benefitVsDoNothing),
        0
      );
      const assignedStaff = employees.filter(
        (u) => u.role === 'MANAGER' || u.assignedStoreIds.includes(st.id)
      );
      map.set(st.id, {
        vehicles,
        agedCount,
        criticalCount,
        potentialUplift,
        assignedStaff,
      });
    }
    return map;
  }, [stores, fleet, employees]);

  const activeDetailStore =
    stores.find((s) => s.id === selectedStoreId) ?? stores[0] ?? null;
  const activeDetailStats = activeDetailStore
    ? storeStats.get(activeDetailStore.id)
    : undefined;

  const openCreateModal = () => {
    setEditingStore(null);
    setForm({
      ...EMPTY_FORM,
      id: `STORE-${String.fromCharCode(65 + stores.length)}`,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (store: StoreBranch) => {
    setEditingStore(store);
    setForm({
      id: store.id,
      name: store.name,
      city: store.city,
      address: store.address ?? '',
      phone: store.phone ?? '',
      email: store.email ?? '',
      managerName: store.managerName ?? '',
      lat: store.coordinates ? String(store.coordinates.lat) : '',
      lng: store.coordinates ? String(store.coordinates.lng) : '',
      timezone: store.timezone ?? 'Asia/Kolkata',
      includeHours: Boolean(store.openingHours),
      openingHours: store.openingHours
        ? { ...store.openingHours }
        : { ...DEFAULT_HOURS_MAP },
      evDemandIndex: store.evDemandIndex,
      suvDemandIndex: store.suvDemandIndex,
      sedanDemandIndex: store.sedanDemandIndex,
      serviceBayUtilization: store.serviceBayUtilization,
      partsText: store.partsInStock.join(', '),
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.name.trim() || !form.city.trim() || !form.address.trim()) {
      setFormError('Store name, city, and street address are required.');
      return;
    }
    const partsInStock = form.partsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const parsedLat = Number(form.lat);
    const parsedLng = Number(form.lng);
    const coordinates =
      form.lat.trim() &&
      form.lng.trim() &&
      Number.isFinite(parsedLat) &&
      Number.isFinite(parsedLng)
        ? { lat: parsedLat, lng: parsedLng }
        : undefined;

    setSaving(true);
    try {
      let ok = false;
      if (editingStore) {
        ok = await onUpdateStore(editingStore.id, {
          name: form.name.trim(),
          city: form.city.trim(),
          address: form.address.trim(),
          phone: form.phone.trim(),
          email: form.email.trim(),
          managerName: form.managerName.trim(),
          coordinates,
          timezone: form.timezone.trim() || undefined,
          openingHours: form.includeHours ? form.openingHours : undefined,
          evDemandIndex: Number(form.evDemandIndex),
          suvDemandIndex: Number(form.suvDemandIndex),
          sedanDemandIndex: Number(form.sedanDemandIndex),
          serviceBayUtilization: Number(form.serviceBayUtilization),
          partsInStock,
        });
      } else {
        ok = await onCreateStore({
          id: form.id.trim() || undefined,
          name: form.name.trim(),
          city: form.city.trim(),
          address: form.address.trim(),
          phone: form.phone.trim() || '+91 11 4082 5500',
          email: form.email.trim() || 'branch@valkyrieauto.in',
          managerName: form.managerName.trim() || 'Branch Lead',
          coordinates,
          timezone: form.timezone.trim() || undefined,
          openingHours: form.includeHours ? form.openingHours : undefined,
          evDemandIndex: Number(form.evDemandIndex),
          suvDemandIndex: Number(form.suvDemandIndex),
          sedanDemandIndex: Number(form.sedanDemandIndex),
          serviceBayUtilization: Number(form.serviceBayUtilization),
          partsInStock,
        });
      }
      if (ok) {
        setModalOpen(false);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="vectra-enter space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold text-[#1D4ED8]">
            Organisation Store Registry &amp; Branch Operations
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0B1742]">
            Manage Stores
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Register dealership branches, update branch leads and workshop capacity, inspect store vehicles, or deactivate stores safely without losing history.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 rounded-lg bg-[#EA580C] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#DC4E07] whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          Add New Store
        </button>
      </div>

      {/* Store Summary Grid */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {stores.map((store) => {
          const stats = storeStats.get(store.id);
          const isInactive = store.status === 'Inactive';
          const isSelected = activeDetailStore?.id === store.id;

          return (
            <article
              key={store.id}
              onClick={() => setSelectedStoreId(store.id)}
              className={`cursor-pointer rounded-xl border bg-white p-6 transition-colors ${
                isSelected
                  ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]/25'
                  : 'border-slate-200 hover:border-slate-300'
              } ${isInactive ? 'opacity-75' : ''}`}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-[#1D4ED8]">
                      {store.id}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-500">{store.city}</span>
                    <span className="text-slate-300">·</span>
                    <span
                      className={`font-semibold ${
                        isInactive ? 'text-slate-500' : 'text-emerald-700'
                      }`}
                    >
                      {store.status ?? 'Active'}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-600">
                      {getStoreOpenStatus(store).status}
                    </span>
                  </div>
                  <h2 className="mt-1 text-base font-bold text-[#0B1742]">
                    {store.name}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {store.address || store.city}
                  </p>
                </div>

                <div
                  className="flex items-center gap-1.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => openEditModal(store)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Edit3 className="inline h-3.5 w-3.5 mr-1" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setStatusTarget({
                        store,
                        nextStatus: isInactive ? 'Active' : 'Inactive',
                      })
                    }
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                      isInactive
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-red-50 hover:text-red-700'
                    }`}
                  >
                    <Power className="inline h-3.5 w-3.5 mr-1" />
                    {isInactive ? 'Reactivate' : 'Deactivate'}
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-3 border-t border-slate-100 pt-4 text-xs">
                <div>
                  <div className="text-slate-500">Vehicles</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-[#0B1742] tabular-nums">
                    {stats?.vehicles.length ?? 0} ({stats?.agedCount ?? 0} aged)
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Recovery Value</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-emerald-700 tabular-nums">
                    {formatINR(stats?.potentialUplift ?? 0, true)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Workshop Load</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-[#0B1742] tabular-nums">
                    {store.serviceBayUtilization}%
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <Building2 className="h-3.5 w-3.5 text-slate-400" />
                  Lead: {store.managerName || 'Unassigned'}
                </span>
                {store.phone && (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5 text-slate-400" />
                    {store.phone}
                  </span>
                )}
                {store.email && (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="h-3.5 w-3.5 text-slate-400" />
                    {store.email}
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* Selected Store Deep Dive */}
      {activeDetailStore && activeDetailStats && (
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-xs font-semibold text-[#1D4ED8]">
                Branch Roster &amp; Active Inventory · {activeDetailStore.id}
              </div>
              <h2 className="mt-0.5 text-lg font-bold text-[#0B1742]">
                {activeDetailStore.name}
              </h2>
            </div>
            <button
              type="button"
              onClick={onNavigateEmployees}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Users className="h-3.5 w-3.5 text-[#1D4ED8]" />
              Manage Store Team
            </button>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Store Vehicles */}
            <div className="lg:col-span-7">
              <h3 className="text-xs font-bold text-[#0B1742]">
                Vehicles Currently Held ({activeDetailStats.vehicles.length})
              </h3>
              {activeDetailStats.vehicles.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  No vehicles currently assigned to this store. Add vehicles manually or import via CSV.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100">
                  {activeDetailStats.vehicles.map((v) => {
                    const rec = getRecommendedStrategy(v);
                    return (
                      <div
                        key={v.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-[#0B1742]">
                            <span className="mr-1.5 font-mono text-[#1D4ED8]">
                              {v.id}
                            </span>
                            {v.year} {v.modelName}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-slate-500">
                            <RiskStatus tier={v.riskTier} />
                            <span>·</span>
                            <span className="tabular-nums">{v.daysInInventory}d held</span>
                            <span>·</span>
                            <span>{rec.label}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onInspectVehicle(v.id)}
                          className="rounded-lg bg-[#0F1F5C] px-3 py-1.5 font-semibold text-white hover:bg-[#1D4ED8] whitespace-nowrap"
                        >
                          Investigate
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Assigned Staff & On-Site Parts */}
            <div className="space-y-5 lg:col-span-5">
              <div>
                <h3 className="text-xs font-bold text-[#0B1742]">
                  Authorised Personnel ({activeDetailStats.assignedStaff.length})
                </h3>
                {activeDetailStats.assignedStaff.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">
                    No employees specifically assigned yet. Managers have automatic organisation-wide access.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-slate-100 text-xs">
                    {activeDetailStats.assignedStaff.map((u) => (
                      <li key={u.id} className="flex items-center justify-between py-2">
                        <div>
                          <div className="font-semibold text-slate-900">{u.name}</div>
                          <div className="text-slate-500">
                            {u.jobTitle || u.role} · {u.email}
                          </div>
                        </div>
                        <span
                          className={`font-semibold ${
                            u.status === 'Active' ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {u.role}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="border-t border-slate-100 pt-4">
                <h3 className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0B1742]">
                  <Wrench className="h-3.5 w-3.5 text-[#EA580C]" />
                  On-Site Parts &amp; Demand Indices
                </h3>
                <div className="mt-2 grid grid-cols-3 gap-2 text-xs text-slate-600 tabular-nums">
                  <div className="rounded-lg bg-slate-50 p-2">
                    EV Demand: <strong className="text-[#0B1742]">{activeDetailStore.evDemandIndex}</strong>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2">
                    SUV Demand: <strong className="text-[#0B1742]">{activeDetailStore.suvDemandIndex}</strong>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2">
                    Sedan: <strong className="text-[#0B1742]">{activeDetailStore.sedanDemandIndex}</strong>
                  </div>
                </div>
                <ul className="mt-2.5 grid grid-cols-1 gap-1 text-xs text-slate-600 sm:grid-cols-2">
                  {activeDetailStore.partsInStock.map((part) => (
                    <li key={part}>• {part}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Create / Edit Store Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="vectra-enter max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <div className="text-xs font-semibold text-[#1D4ED8]">
                  {editingStore ? `Edit ${editingStore.id}` : 'Register New Dealership Branch'}
                </div>
                <h2 className="mt-0.5 text-lg font-bold text-[#0B1742]">
                  {editingStore ? editingStore.name : 'Add Store to Organisation'}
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
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block font-semibold text-slate-700">Store ID</label>
                  <input
                    type="text"
                    disabled={Boolean(editingStore)}
                    value={form.id}
                    onChange={(e) => setForm({ ...form, id: e.target.value.toUpperCase() })}
                    placeholder="STORE-E"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 disabled:opacity-60"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700">Store Name *</label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Store E — East Corridor Hub"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block font-semibold text-slate-700">City / Region *</label>
                  <input
                    type="text"
                    required
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    placeholder="East Metro"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Branch Manager Name</label>
                  <input
                    type="text"
                    value={form.managerName}
                    onChange={(e) => setForm({ ...form, managerName: e.target.value })}
                    placeholder="e.g. R. Sharma"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700">Street Address *</label>
                <input
                  type="text"
                  required
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  placeholder="45 Industrial Parkway, East Sector"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block font-semibold text-slate-700">Phone</label>
                  <input
                    type="text"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Store Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="east@valkyrieauto.in"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block font-semibold text-slate-700">EV Demand</label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={form.evDemandIndex}
                    onChange={(e) =>
                      setForm({ ...form, evDemandIndex: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">SUV Demand</label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={form.suvDemandIndex}
                    onChange={(e) =>
                      setForm({ ...form, suvDemandIndex: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Sedan Demand</label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={form.sedanDemandIndex}
                    onChange={(e) =>
                      setForm({ ...form, sedanDemandIndex: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Bay Load %</label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={form.serviceBayUtilization}
                    onChange={(e) =>
                      setForm({ ...form, serviceBayUtilization: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700">
                  Parts in Stock (comma-separated)
                </label>
                <input
                  type="text"
                  value={form.partsText}
                  onChange={(e) => setForm({ ...form, partsText: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-3">
                <div>
                  <label className="block font-semibold text-slate-700">
                    Latitude (Optional)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    value={form.lat}
                    onChange={(e) => setForm({ ...form, lat: e.target.value })}
                    placeholder="28.6139"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">
                    Longitude (Optional)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    value={form.lng}
                    onChange={(e) => setForm({ ...form, lng: e.target.value })}
                    placeholder="77.2090"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700">Timezone</label>
                  <input
                    type="text"
                    value={form.timezone}
                    onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                    placeholder="Asia/Kolkata"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#0B1742]">
                    Daily Opening Hours (Optional)
                  </span>
                  <label className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                    <input
                      type="checkbox"
                      checked={form.includeHours}
                      onChange={(e) =>
                        setForm({ ...form, includeHours: e.target.checked })
                      }
                    />
                    Configure schedule
                  </label>
                </div>
                {form.includeHours && (
                  <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {WEEKDAYS_ORDER.map((day) => {
                      const row = form.openingHours[day];
                      return (
                        <div
                          key={day}
                          className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5"
                        >
                          <span className="w-8 font-mono font-semibold text-slate-700">
                            {day}
                          </span>
                          <input
                            type="time"
                            disabled={row.closed}
                            value={row.open}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                openingHours: {
                                  ...form.openingHours,
                                  [day]: { ...row, open: e.target.value },
                                },
                              })
                            }
                            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] disabled:opacity-40"
                          />
                          <span className="text-slate-400">–</span>
                          <input
                            type="time"
                            disabled={row.closed}
                            value={row.close}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                openingHours: {
                                  ...form.openingHours,
                                  [day]: { ...row, close: e.target.value },
                                },
                              })
                            }
                            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] disabled:opacity-40"
                          />
                          <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                            <input
                              type="checkbox"
                              checked={Boolean(row.closed)}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  openingHours: {
                                    ...form.openingHours,
                                    [day]: { ...row, closed: e.target.checked },
                                  },
                                })
                              }
                            />
                            Closed
                          </label>
                        </div>
                      );
                    })}
                  </div>
                )}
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
                  {saving ? 'Saving...' : editingStore ? 'Save Changes' : 'Create Store'}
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
            ? `${statusTarget.nextStatus === 'Inactive' ? 'Deactivate' : 'Reactivate'} ${
                statusTarget.store.name
              }?`
            : ''
        }
        description={
          statusTarget?.nextStatus === 'Inactive'
            ? 'Deactivating a branch hides it from active transfer recommendations while preserving all historical vehicles, tasks, and audit logs.'
            : 'Reactivating restores this store to active operations and cross-store recommendations.'
        }
        confirmLabel={
          statusTarget?.nextStatus === 'Inactive' ? 'Deactivate Store' : 'Reactivate Store'
        }
        tone={statusTarget?.nextStatus === 'Inactive' ? 'danger' : 'success'}
        onConfirm={() => {
          if (statusTarget) {
            void onToggleStoreStatus(statusTarget.store.id, statusTarget.nextStatus);
          }
          setStatusTarget(null);
        }}
        onCancel={() => setStatusTarget(null)}
      />
    </div>
  );
}
