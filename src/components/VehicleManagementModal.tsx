import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import type {
  CsvImportPreviewRow,
  PowertrainType,
  StoreBranch,
  UserAccount,
  UserRole,
  VehicleCategory,
  VehicleDocument,
  VehicleOperationalStatus,
  VehicleRecord,
} from '../types/vectra';

interface VehicleManagementModalProps {
  open: boolean;
  initialMode: 'manual' | 'csv' | 'edit';
  vehicleToEdit?: VehicleRecord | null;
  userRole?: UserRole;
  stores: StoreBranch[];
  employees: UserAccount[];
  existingFleet: VehicleRecord[];
  onClose: () => void;
  onCreateVehicle: (payload: {
    id: string;
    vin: string;
    registrationNumber?: string;
    make?: string;
    modelName: string;
    variant?: string;
    trim: string;
    year: number;
    powertrain: PowertrainType;
    vehicleCategory?: VehicleCategory;
    storeId: string;
    acquisitionDate?: string;
    inventoryDate?: string;
    acquisitionCost?: number;
    vehicleCondition?: string;
    operationalStatus?: VehicleOperationalStatus;
    daysInInventory: number;
    listPrice: number;
    marketBenchmarkPrice: number;
    dailyHoldingCost: number;
    assignedEmployeeId?: string;
    initialAttachment?: {
      file: File;
      category: VehicleDocument['category'];
      isImage: boolean;
    };
  }) => Promise<boolean>;
  onUpdateVehicle: (
    vehicleId: string,
    payload: {
      registrationNumber?: string;
      make?: string;
      modelName: string;
      variant?: string;
      trim: string;
      year: number;
      vehicleCategory?: VehicleCategory;
      storeId: string;
      acquisitionDate?: string;
      inventoryDate?: string;
      acquisitionCost?: number;
      vehicleCondition?: string;
      operationalStatus?: VehicleOperationalStatus;
      daysInInventory: number;
      listPrice: number;
      marketBenchmarkPrice: number;
      dailyHoldingCost: number;
      assignedEmployeeId?: string;
    }
  ) => Promise<boolean>;
  onImportCsvRows: (
    rows: Array<{
      id: string;
      vin: string;
      modelName: string;
      trim: string;
      year: number;
      powertrain: PowertrainType;
      storeId: string;
      daysInInventory: number;
      listPrice: number;
      marketBenchmarkPrice: number;
      dailyHoldingCost: number;
    }>
  ) => Promise<boolean>;
}

const SAMPLE_CSV = `id,vin,modelName,trim,year,powertrain,storeId,daysInInventory,listPrice,marketBenchmarkPrice,dailyHoldingCost
EV-601,VCTEV601IN900101,Tata Curvv.ev,Empowered+ 55kWh,2025,EV,STORE-A,68,21500,19800,82
SUV-602,VCTSUV602IN900102,Mahindra XUV700,AX7 L AWD,2024,ICE,STORE-B,42,24800,24200,88`;

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  for (const line of lines) {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    rows.push(cells);
  }
  return rows;
}

export function VehicleManagementModal({
  open,
  initialMode,
  vehicleToEdit,
  userRole = 'MANAGER',
  stores,
  employees,
  existingFleet,
  onClose,
  onCreateVehicle,
  onUpdateVehicle,
  onImportCsvRows,
}: VehicleManagementModalProps) {
  const isEdit = initialMode === 'edit' && Boolean(vehicleToEdit);
  const canImportCsv = userRole === 'MANAGER';
  const [tab, setTab] = useState<'manual' | 'csv'>(
    initialMode === 'csv' && canImportCsv ? 'csv' : 'manual'
  );

  const [id, setId] = useState(vehicleToEdit?.id ?? '');
  const [vin, setVin] = useState(vehicleToEdit?.vin ?? '');
  const [registrationNumber, setRegistrationNumber] = useState(
    vehicleToEdit?.registrationNumber ?? ''
  );
  const [make, setMake] = useState(vehicleToEdit?.make ?? '');
  const [modelName, setModelName] = useState(vehicleToEdit?.modelName ?? '');
  const [variant, setVariant] = useState(vehicleToEdit?.variant ?? '');
  const [trim, setTrim] = useState(vehicleToEdit?.trim ?? '');
  const [year, setYear] = useState(vehicleToEdit?.year ?? 2024);
  const [powertrain, setPowertrain] = useState<PowertrainType>(
    vehicleToEdit?.powertrain ?? 'EV'
  );
  const [vehicleCategory, setVehicleCategory] = useState<VehicleCategory>(
    vehicleToEdit?.vehicleCategory ?? 'SUV'
  );
  const [operationalStatus, setOperationalStatus] =
    useState<VehicleOperationalStatus>(
      vehicleToEdit?.operationalStatus ?? 'Available'
    );
  const [storeId, setStoreId] = useState(
    vehicleToEdit?.storeId ?? stores[0]?.id ?? 'STORE-A'
  );
  const [acquisitionDate, setAcquisitionDate] = useState(
    vehicleToEdit?.acquisitionDate ?? new Date().toISOString().slice(0, 10)
  );
  const [inventoryDate, setInventoryDate] = useState(
    vehicleToEdit?.inventoryDate ?? new Date().toISOString().slice(0, 10)
  );
  const [acquisitionCost, setAcquisitionCost] = useState<string>(
    vehicleToEdit?.acquisitionCost !== undefined
      ? String(vehicleToEdit.acquisitionCost)
      : ''
  );
  const [vehicleCondition, setVehicleCondition] = useState(
    vehicleToEdit?.vehicleCondition ?? ''
  );
  const [daysInInventory, setDaysInInventory] = useState(
    vehicleToEdit?.daysInInventory ?? 45
  );
  const [listPrice, setListPrice] = useState(vehicleToEdit?.listPrice ?? 21500);
  const [marketBenchmarkPrice, setMarketBenchmarkPrice] = useState(
    vehicleToEdit?.marketBenchmarkPrice ?? 20200
  );
  const [dailyHoldingCost, setDailyHoldingCost] = useState(
    vehicleToEdit?.dailyHoldingCost ?? 80
  );
  const [assignedEmployeeId, setAssignedEmployeeId] = useState(
    vehicleToEdit?.assignedEmployeeId ?? ''
  );
  const [attachment, setAttachment] = useState<{
    file: File;
    category: VehicleDocument['category'];
    isImage: boolean;
  } | null>(null);

  const [csvText, setCsvText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const csvPreview: CsvImportPreviewRow[] = useMemo(() => {
    if (!csvText.trim()) return [];
    const matrix = parseCsvLines(csvText);
    if (matrix.length === 0) return [];

    const firstRowLower = matrix[0].map((c) => c.toLowerCase());
    const hasHeader =
      firstRowLower.includes('id') || firstRowLower.includes('modelname');
    const dataRows = hasHeader ? matrix.slice(1) : matrix;

    const existingIds = new Set(existingFleet.map((v) => v.id.toUpperCase()));
    const existingVins = new Set(existingFleet.map((v) => v.vin.toUpperCase()));
    const seenIds = new Set<string>();
    const seenVins = new Set<string>();
    const storeIds = new Set(stores.map((s) => s.id.toUpperCase()));

    return dataRows.map((cols, idx) => {
      const rowId = (cols[0] ?? '').toUpperCase();
      const rowVin = (cols[1] ?? '').toUpperCase();
      const rowModel = cols[2] ?? '';
      const rowTrim = cols[3] || 'Standard Trim';
      const rowYear = Number(cols[4] ?? 2024);
      const rawPt = (cols[5] ?? 'ICE').toUpperCase();
      const rowPt: PowertrainType =
        rawPt === 'EV' ? 'EV' : rawPt === 'HYBRID' ? 'Hybrid' : 'ICE';
      const rowStore = (cols[6] ?? '').toUpperCase();
      const rowDays = Number(cols[7] ?? 30);
      const rowList = Number(cols[8] ?? 20000);
      const rowBench = Number(cols[9] ?? rowList);
      const rowHold = Number(cols[10] ?? 75);

      const rowErrors: string[] = [];
      if (!rowId) rowErrors.push('Missing ID');
      if (!rowVin) rowErrors.push('Missing VIN');
      if (!rowModel) rowErrors.push('Missing modelName');
      if (!storeIds.has(rowStore)) rowErrors.push(`Unknown store "${rowStore}"`);
      if (existingIds.has(rowId) || seenIds.has(rowId)) rowErrors.push('Duplicate ID');
      if (existingVins.has(rowVin) || seenVins.has(rowVin)) rowErrors.push('Duplicate VIN');
      if (!Number.isFinite(rowList) || rowList < 1000) rowErrors.push('Invalid listPrice');
      if (!Number.isFinite(rowDays) || rowDays < 0) rowErrors.push('Invalid days');

      if (rowId) seenIds.add(rowId);
      if (rowVin) seenVins.add(rowVin);

      return {
        rowNumber: idx + 1,
        id: rowId,
        vin: rowVin,
        modelName: rowModel,
        trim: rowTrim,
        year: Number.isFinite(rowYear) ? rowYear : 2024,
        powertrain: rowPt,
        storeId: rowStore,
        daysInInventory: Number.isFinite(rowDays) ? rowDays : 30,
        listPrice: Number.isFinite(rowList) ? rowList : 20000,
        marketBenchmarkPrice: Number.isFinite(rowBench) ? rowBench : 19500,
        dailyHoldingCost: Number.isFinite(rowHold) ? rowHold : 75,
        valid: rowErrors.length === 0,
        errors: rowErrors,
      };
    });
  }, [csvText, existingFleet, stores]);

  if (!open) return null;

  const validCsvRows = csvPreview.filter((r) => r.valid);

  const duplicateNotice = useMemo(() => {
    if (isEdit) return null;
    const cid = id.trim().toUpperCase();
    const cvin = vin.trim().toUpperCase();
    const creg = registrationNumber.trim().toUpperCase();
    if (cid && existingFleet.some((v) => v.id.toUpperCase() === cid)) {
      return `Vehicle ID ${cid} already exists in fleet.`;
    }
    if (cvin && existingFleet.some((v) => v.vin.toUpperCase() === cvin)) {
      return `VIN ${cvin} is already registered.`;
    }
    if (
      creg &&
      existingFleet.some(
        (v) => (v.registrationNumber ?? '').toUpperCase() === creg
      )
    ) {
      return `Registration ${creg} is already registered.`;
    }
    return null;
  }, [isEdit, id, vin, registrationNumber, existingFleet]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!modelName.trim() || (!isEdit && (!id.trim() || !vin.trim()))) {
      setError('Vehicle ID, VIN, and model name are required.');
      return;
    }
    if (duplicateNotice) {
      setError(duplicateNotice);
      return;
    }
    setSaving(true);
    try {
      let ok = false;
      const parsedAcqCost = acquisitionCost.trim()
        ? Number(acquisitionCost)
        : undefined;

      if (isEdit && vehicleToEdit) {
        ok = await onUpdateVehicle(vehicleToEdit.id, {
          registrationNumber: registrationNumber.trim().toUpperCase() || undefined,
          make: make.trim() || undefined,
          modelName: modelName.trim(),
          variant: variant.trim() || undefined,
          trim: trim.trim() || variant.trim() || 'Standard Trim',
          year: Number(year),
          vehicleCategory,
          storeId,
          acquisitionDate: acquisitionDate || undefined,
          inventoryDate: inventoryDate || undefined,
          acquisitionCost:
            parsedAcqCost && Number.isFinite(parsedAcqCost)
              ? parsedAcqCost
              : undefined,
          vehicleCondition: vehicleCondition.trim() || undefined,
          operationalStatus,
          daysInInventory: Number(daysInInventory),
          listPrice: Number(listPrice),
          marketBenchmarkPrice: Number(marketBenchmarkPrice),
          dailyHoldingCost: Number(dailyHoldingCost),
          assignedEmployeeId:
            userRole === 'MANAGER' ? assignedEmployeeId || undefined : undefined,
        });
      } else {
        ok = await onCreateVehicle({
          id: id.trim().toUpperCase(),
          vin: vin.trim().toUpperCase(),
          registrationNumber: registrationNumber.trim().toUpperCase() || undefined,
          make: make.trim() || undefined,
          modelName: modelName.trim(),
          variant: variant.trim() || undefined,
          trim: trim.trim() || variant.trim() || 'Standard Trim',
          year: Number(year),
          powertrain,
          vehicleCategory,
          storeId,
          acquisitionDate: acquisitionDate || undefined,
          inventoryDate: inventoryDate || undefined,
          acquisitionCost:
            parsedAcqCost && Number.isFinite(parsedAcqCost)
              ? parsedAcqCost
              : undefined,
          vehicleCondition: vehicleCondition.trim() || undefined,
          operationalStatus,
          daysInInventory: Number(daysInInventory),
          listPrice: Number(listPrice),
          marketBenchmarkPrice: Number(marketBenchmarkPrice),
          dailyHoldingCost: Number(dailyHoldingCost),
          assignedEmployeeId:
            userRole === 'MANAGER' ? assignedEmployeeId || undefined : undefined,
          initialAttachment: attachment ?? undefined,
        });
      }
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const downloadSample = () => {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vectra-vehicle-import-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmImport = async () => {
    if (validCsvRows.length === 0) return;
    setSaving(true);
    try {
      const ok = await onImportCsvRows(
        validCsvRows.map((r) => ({
          id: r.id,
          vin: r.vin,
          modelName: r.modelName,
          trim: r.trim,
          year: r.year,
          powertrain: r.powertrain,
          storeId: r.storeId,
          daysInInventory: r.daysInInventory,
          listPrice: r.listPrice,
          marketBenchmarkPrice: r.marketBenchmarkPrice,
          dailyHoldingCost: r.dailyHoldingCost,
        }))
      );
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="vectra-enter max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div>
            <div className="text-xs font-semibold text-[#1D4ED8]">
              {isEdit
                ? `Update Vehicle · ${vehicleToEdit?.id}`
                : userRole === 'EMPLOYEE'
                  ? 'Assigned Store Vehicle Registration'
                  : 'Fleet Inventory Onboarding'}
            </div>
            <h2 className="mt-0.5 text-lg font-bold text-[#0B1742]">
              {isEdit
                ? `Edit ${vehicleToEdit?.year} ${vehicleToEdit?.modelName}`
                : canImportCsv
                  ? 'Add Vehicle or Import CSV Batch'
                  : 'Add Vehicle to Assigned Store'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!isEdit && canImportCsv && (
          <div className="mt-4 flex w-fit items-center gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setTab('manual')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
                tab === 'manual' ? 'bg-[#0B1742] text-white' : 'text-slate-600'
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              Single Vehicle Form
            </button>
            <button
              type="button"
              onClick={() => setTab('csv')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
                tab === 'csv' ? 'bg-[#0B1742] text-white' : 'text-slate-600'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Batch CSV Import
            </button>
          </div>
        )}

        {(error || duplicateNotice) && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            {error ?? duplicateNotice}
          </div>
        )}

        {tab === 'manual' || !canImportCsv ? (
          <form onSubmit={handleManualSubmit} className="mt-4 space-y-4 text-xs">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block font-semibold text-slate-700">Vehicle ID *</label>
                <input
                  type="text"
                  required
                  disabled={isEdit}
                  value={id}
                  onChange={(e) => setId(e.target.value.toUpperCase())}
                  placeholder="EV-601"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">VIN *</label>
                <input
                  type="text"
                  required
                  disabled={isEdit}
                  value={vin}
                  onChange={(e) => setVin(e.target.value.toUpperCase())}
                  placeholder="VCTEV601IN900101"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Registration Number</label>
                <input
                  type="text"
                  value={registrationNumber}
                  onChange={(e) => setRegistrationNumber(e.target.value.toUpperCase())}
                  placeholder="DL-01-CV-6010"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <div>
                <label className="block font-semibold text-slate-700">Make</label>
                <input
                  type="text"
                  value={make}
                  onChange={(e) => setMake(e.target.value)}
                  placeholder="Tata"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700">Model Name *</label>
                <input
                  type="text"
                  required
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder="Curvv.ev Empowered+ 55"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Variant / Trim</label>
                <input
                  type="text"
                  value={variant || trim}
                  onChange={(e) => {
                    setVariant(e.target.value);
                    setTrim(e.target.value);
                  }}
                  placeholder="55kWh LR"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
              <div>
                <label className="block font-semibold text-slate-700">Year</label>
                <input
                  type="number"
                  min={2010}
                  max={2027}
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Powertrain</label>
                <select
                  disabled={isEdit}
                  value={powertrain}
                  onChange={(e) => setPowertrain(e.target.value as PowertrainType)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900 disabled:opacity-60"
                >
                  <option value="EV">EV</option>
                  <option value="Hybrid">Hybrid</option>
                  <option value="ICE">ICE</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Category</label>
                <select
                  value={vehicleCategory}
                  onChange={(e) => setVehicleCategory(e.target.value as VehicleCategory)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900"
                >
                  <option value="EV Crossover">EV Crossover</option>
                  <option value="SUV">SUV</option>
                  <option value="Sedan">Sedan</option>
                  <option value="Hatchback">Hatchback</option>
                  <option value="MPV">MPV</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Lot Status</label>
                <select
                  value={operationalStatus}
                  onChange={(e) =>
                    setOperationalStatus(e.target.value as VehicleOperationalStatus)
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900"
                >
                  <option value="Available">Available</option>
                  <option value="Reserved">Reserved</option>
                  <option value="Under Repair">Under Repair</option>
                  <option value="In Transit">In Transit</option>
                  <option value="Sold">Sold</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Assigned Store *</label>
                <select
                  value={storeId}
                  onChange={(e) => setStoreId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-900"
                >
                  {stores.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.id} — {st.city}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div>
                <label className="block font-semibold text-slate-700">Acquisition Date</label>
                <input
                  type="date"
                  value={acquisitionDate}
                  onChange={(e) => setAcquisitionDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Inventory Date</label>
                <input
                  type="date"
                  value={inventoryDate}
                  onChange={(e) => setInventoryDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Acquisition Cost (₹)</label>
                <input
                  type="number"
                  min={1000}
                  value={acquisitionCost}
                  onChange={(e) => setAcquisitionCost(e.target.value)}
                  placeholder="Optional"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Days Held</label>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={daysInInventory}
                  onChange={(e) => setDaysInInventory(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="block font-semibold text-slate-700">Asking Price (₹)</label>
                <input
                  type="number"
                  min={1000}
                  value={listPrice}
                  onChange={(e) => setListPrice(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Market Median (₹)</label>
                <input
                  type="number"
                  min={1000}
                  value={marketBenchmarkPrice}
                  onChange={(e) => setMarketBenchmarkPrice(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700">Daily Hold Cost (₹)</label>
                <input
                  type="number"
                  min={15}
                  max={500}
                  value={dailyHoldingCost}
                  onChange={(e) => setDailyHoldingCost(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700">
                Initial Yard Condition Notes
              </label>
              <input
                type="text"
                value={vehicleCondition}
                onChange={(e) => setVehicleCondition(e.target.value)}
                placeholder="Paint condition, tyre tread, battery readout, missing accessories..."
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900"
              />
            </div>

            {!isEdit && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#0B1742]">
                      Attach Initial Photo or Supporting Document (Optional)
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {attachment
                        ? `Selected: ${attachment.file.name} (${attachment.isImage ? 'Photo' : attachment.category})`
                        : 'Attach yard photo (JPG/PNG/WEBP) or inspection/registration PDF.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100">
                      <Camera className="h-3.5 w-3.5 text-[#1D4ED8]" />
                      Photo
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) setAttachment({ file, category: 'Other', isImage: true });
                        }}
                        className="sr-only"
                      />
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100">
                      <FileUp className="h-3.5 w-3.5 text-[#EA580C]" />
                      Document
                      <input
                        type="file"
                        accept=".pdf,.csv,.txt"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            setAttachment({ file, category: 'Inspection', isImage: false });
                          }
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              </div>
            )}

            {userRole === 'MANAGER' && (
              <div>
                <label className="block font-semibold text-slate-700">
                  Assign Specialist / Employee (optional)
                </label>
                <select
                  value={assignedEmployeeId}
                  onChange={(e) => setAssignedEmployeeId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900"
                >
                  <option value="">Unassigned (Store Pool)</option>
                  {employees
                    .filter((u) => u.status === 'Active')
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role})
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || Boolean(duplicateNotice)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-4 py-2 font-semibold text-white hover:bg-[#DC4E07] disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {saving
                  ? 'Saving...'
                  : isEdit
                    ? 'Save Vehicle Changes'
                    : 'Add Vehicle to Fleet'}
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-4 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <div className="font-bold text-[#0B1742]">
                  Upload or Paste Inventory CSV
                </div>
                <p className="mt-0.5 text-slate-600">
                  Columns: <span className="font-mono">id, vin, modelName, trim, year, powertrain, storeId, daysInInventory, listPrice, marketBenchmarkPrice, dailyHoldingCost</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={downloadSample}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Download className="h-3.5 w-3.5" />
                  Template CSV
                </button>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#0B1742] px-3 py-2 font-semibold text-white hover:bg-[#1D4ED8]">
                  <Upload className="h-3.5 w-3.5" />
                  Choose .CSV File
                  <input
                    type="file"
                    accept=".csv,.txt"
                    onChange={handleCsvFile}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            <textarea
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={SAMPLE_CSV}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
            />

            {csvPreview.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <div className="flex items-center justify-between bg-slate-50 px-4 py-2.5 font-semibold text-[#0B1742]">
                  <span>
                    Validation Preview: {validCsvRows.length} valid /{' '}
                    {csvPreview.length - validCsvRows.length} invalid
                  </span>
                </div>
                <div className="max-h-48 overflow-auto">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-200 bg-white text-slate-500">
                        <th className="px-3 py-2">#</th>
                        <th className="px-3 py-2">ID</th>
                        <th className="px-3 py-2">Model</th>
                        <th className="px-3 py-2">Store</th>
                        <th className="px-3 py-2">Validation Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {csvPreview.map((r) => (
                        <tr key={r.rowNumber} className={r.valid ? '' : 'bg-red-50/70'}>
                          <td className="px-3 py-2 font-mono">{r.rowNumber}</td>
                          <td className="px-3 py-2 font-mono font-bold">{r.id || '—'}</td>
                          <td className="px-3 py-2">{r.modelName || '—'}</td>
                          <td className="px-3 py-2 font-mono">{r.storeId || '—'}</td>
                          <td className="px-3 py-2">
                            {r.valid ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3" />
                                Ready
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                                <AlertTriangle className="h-3 w-3" />
                                {r.errors.join(', ')}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || validCsvRows.length === 0}
                onClick={handleConfirmImport}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#EA580C] px-4 py-2 font-semibold text-white hover:bg-[#DC4E07] disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {saving
                  ? 'Importing...'
                  : `Import ${validCsvRows.length} Valid ${
                      validCsvRows.length === 1 ? 'Vehicle' : 'Vehicles'
                    }`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
