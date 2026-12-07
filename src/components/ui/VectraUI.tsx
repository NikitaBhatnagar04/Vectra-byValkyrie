import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Car,
  CheckCircle2,
  Clock,
  HelpCircle,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import type { ApprovalStatus, RiskTier } from '../../types/vectra';

const VEHICLE_IMAGE_ASSETS: Record<
  string,
  { src: string; alt: string; accentBg: string }
> = {
  'EV-204': {
    src: '/src/assets/images/vectra_ev_204_nexon_1796475587045.jpg',
    alt: '2023 Nexon EV Max',
    accentBg: 'from-[#0B1742] to-[#1D4ED8]',
  },
  'SUV-118': {
    src: '/src/assets/images/vectra_suv_118_creta_1796475587511.jpg',
    alt: '2022 Creta SX(O)',
    accentBg: 'from-[#0F1F5C] to-[#334155]',
  },
  'HYB-309': {
    src: '/src/assets/images/vectra_hyb_309_city_1796475587500.jpg',
    alt: '2023 City e:HEV Hybrid',
    accentBg: 'from-[#0B1742] to-[#0F766E]',
  },
  'EV-412': {
    src: '/src/assets/images/vectra_ev_412_zsev_1796475589966.jpg',
    alt: '2023 ZS EV Exclusive',
    accentBg: 'from-[#0B1742] to-[#1E40AF]',
  },
  'ICE-507': {
    src: '/src/assets/images/vectra_ice_507_i20_1796475589196.jpg',
    alt: '2022 i20 Asta Manual',
    accentBg: 'from-[#1E293B] to-[#C2410C]',
  },
  'SUV-225': {
    src: '/src/assets/images/vectra_suv_225_seltos_1796475589712.jpg',
    alt: '2023 Seltos GTX+ Diesel',
    accentBg: 'from-[#0F172A] to-[#1E3A8A]',
  },
};

interface VehicleImageProps {
  vehicleId: string;
  modelName: string;
  imageUrl?: string;
  authToken?: string | null;
  className?: string;
  priority?: boolean;
}

export function VehicleImage({
  vehicleId,
  modelName,
  imageUrl,
  authToken,
  className = '',
  priority = false,
}: VehicleImageProps) {
  const [failed, setFailed] = useState(false);
  const [blobSrc, setBlobSrc] = useState<string | null>(null);
  const asset = VEHICLE_IMAGE_ASSETS[vehicleId];

  useEffect(() => {
    setFailed(false);
  }, [vehicleId, imageUrl]);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    if (!imageUrl || !imageUrl.startsWith('/api/files/') || !authToken) {
      setBlobSrc(null);
      return;
    }

    fetch(imageUrl, {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error('Image fetch failed'))))
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobSrc(objectUrl);
      })
      .catch(() => {
        if (active) setBlobSrc(null);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageUrl, authToken]);

  const resolvedSrc = blobSrc ?? (!imageUrl?.startsWith('/api/files/') ? imageUrl : undefined) ?? asset?.src;

  if (!resolvedSrc || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br ${
          asset?.accentBg ?? 'from-[#0B1742] to-[#1D4ED8]'
        } text-white/90 ${className}`}
        role="img"
        aria-label={asset?.alt ?? modelName}
      >
        <Car className="h-9 w-9 text-amber-300/90" />
        <span className="mt-2 font-display text-xs font-semibold tracking-wide text-white">
          {vehicleId} · {modelName}
        </span>
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={asset?.alt ?? `${vehicleId} ${modelName}`}
      loading={priority ? 'eager' : 'lazy'}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}

export function RiskStatus({ tier }: { tier: RiskTier }) {
  if (tier === 'Critical') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 whitespace-nowrap">
        <AlertOctagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Urgent Attention
      </span>
    );
  }
  if (tier === 'At Risk') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C2410C] whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Needs Action
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      On Track
    </span>
  );
}

export function ApprovalStatusLabel({ status }: { status: ApprovalStatus }) {
  if (status === 'Approved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Approved &amp; Active
      </span>
    );
  }
  if (status === 'Rejected') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 whitespace-nowrap">
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Returned / Rejected
      </span>
    );
  }
  if (status === 'Reassessment Required') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C2410C] whitespace-nowrap">
        <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Needs Re-Review
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] whitespace-nowrap">
      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Awaiting Manager Approval
    </span>
  );
}

export function HelpHint({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);

  return (
    <span className="relative inline-flex items-center align-middle">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
        aria-label={`Explain ${label}`}
        aria-expanded={open}
        className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-[#0F1F5C] focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 z-40 mb-2 w-64 -translate-x-1/2 rounded-lg border border-slate-200 bg-[#0B1742] p-3 text-left text-xs font-normal leading-relaxed text-slate-100 shadow-lg"
        >
          <span className="block font-semibold text-amber-300">{label}</span>
          <span className="mt-1 block text-slate-200">{text}</span>
        </span>
      )}
    </span>
  );
}

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'primary' | 'danger' | 'success';
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  tone = 'primary',
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  if (!open) return null;

  const confirmClasses =
    tone === 'danger'
      ? 'bg-red-700 text-white hover:bg-red-800'
      : tone === 'success'
        ? 'bg-emerald-700 text-white hover:bg-emerald-800'
        : 'bg-[#0F1F5C] text-white hover:bg-[#1D4ED8]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="vectra-enter w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <h2 id="confirm-modal-title" className="text-base font-bold text-slate-900">
            {title}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${confirmClasses}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: { type: 'success' | 'error'; message: string } | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;

  const isSuccess = toast.type === 'success';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`vectra-enter mb-5 flex items-center justify-between gap-4 rounded-xl border px-4 py-3 text-xs font-medium ${
        isSuccess
          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
          : 'border-red-200 bg-red-50 text-red-900'
      }`}
    >
      <div className="flex items-center gap-2.5">
        {isSuccess ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
        ) : (
          <XCircle className="h-4 w-4 shrink-0 text-red-700" />
        )}
        <span>{toast.message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="rounded p-1 hover:bg-black/5"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
