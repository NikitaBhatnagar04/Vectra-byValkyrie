import React, { useState } from 'react';
import { ArrowRight, Compass, KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import type { OrganizationInfo } from '../types/vectra';
import { VehicleImage } from './ui/VectraUI';

interface AuthGateProps {
  needsManagerSetup: boolean;
  envPasscodeConfigured: boolean;
  organization: OrganizationInfo;
  onAuthenticated: (payload: Record<string, unknown>) => void;
}

export function AuthGate({
  needsManagerSetup,
  envPasscodeConfigured,
  organization,
  onAuthenticated,
}: AuthGateProps) {
  const [mode, setMode] = useState<'login' | 'setup' | 'invite'>(
    needsManagerSetup ? 'setup' : 'login'
  );
  const [name, setName] = useState('');
  const [orgName, setOrgName] = useState(organization.name);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  React.useEffect(() => {
    if (needsManagerSetup) {
      setMode('setup');
    }
  }, [needsManagerSetup]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint =
        mode === 'setup'
          ? '/api/auth/setup-manager'
          : mode === 'invite'
            ? '/api/auth/accept-invite'
            : '/api/auth/login';
      const body =
        mode === 'setup'
          ? { name, email, password, organizationName: orgName }
          : mode === 'invite'
            ? { email, inviteCode, password }
            : { email, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Authentication failed.');
      }
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF9F5] lg:grid lg:grid-cols-12">
      {/* Left Brand Showcase */}
      <div className="relative flex flex-col justify-between overflow-hidden bg-[#0B1742] p-8 text-white lg:col-span-6 lg:p-12">
        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#EA580C]">
            <Compass className="h-5 w-5 text-white" />
          </div>
          <div>
            <div className="font-display text-xl font-extrabold tracking-tight">VECTRA</div>
            <div className="text-xs text-sky-200/80">Automotive Fleet Intelligence</div>
          </div>
        </div>

        <div className="relative z-10 my-8 max-w-lg">
          <p className="text-xs font-semibold text-amber-300">
            Organisation Dealership Command
          </p>
          <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight sm:text-4xl text-balance">
            Move inventory. Unlock value.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-sky-100/85">
            Role-scoped fleet operations for General Managers and Branch Teams. Diagnose slow-turning vehicles, coordinate cross-store transfers, and maintain a complete audit trail.
          </p>

          <div className="mt-6 overflow-hidden rounded-2xl border border-white/15">
            <VehicleImage
              vehicleId="EV-204"
              modelName="Nexon EV Max"
              priority
              className="aspect-[16/9] w-full"
            />
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-4 text-xs text-sky-200/75">
          <span>{organization.name}</span>
          <span aria-hidden="true">·</span>
          <span>Server-Enforced Role &amp; Store Access</span>
        </div>
      </div>

      {/* Right Authentication Form */}
      <div className="flex flex-1 items-center justify-center p-6 sm:p-10 lg:col-span-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 sm:p-8">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
            {needsManagerSetup && (
              <button
                type="button"
                onClick={() => {
                  setMode('setup');
                  setError(null);
                }}
                className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === 'setup'
                    ? 'bg-[#0B1742] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Create Manager
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-[#0B1742] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('invite');
                setError(null);
              }}
              className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'invite'
                  ? 'bg-[#0B1742] text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Activate Invite
            </button>
          </div>

          <div className="mt-6">
            {mode === 'setup' ? (
              <>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#EA580C]">
                  <ShieldCheck className="h-4 w-4" />
                  First-Time Organisation Setup
                </div>
                <h2 className="mt-1 text-xl font-bold text-[#0B1742]">
                  Create your Manager login
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  No accounts exist yet. Enter your name, email, and a password (8+ characters) to create the primary Manager account and enter {organization.name}.
                </p>
              </>
            ) : mode === 'invite' ? (
              <>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1D4ED8]">
                  <UserPlus className="h-4 w-4" />
                  Employee Onboarding
                </div>
                <h2 className="mt-1 text-xl font-bold text-[#0B1742]">
                  Activate your account
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Enter the work email and one-time invite code provided by your Manager to set your personal password.
                </p>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1D4ED8]">
                  <KeyRound className="h-4 w-4" />
                  Secure Workspace Sign-In
                </div>
                <h2 className="mt-1 text-xl font-bold text-[#0B1742]">
                  Sign in to VECTRA
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  {needsManagerSetup
                    ? 'No Manager account has been created yet. Use Create Manager to set up your first login, or sign in with an existing account.'
                    : envPasscodeConfigured
                      ? 'Sign in with your account email & password, or enter the configured Manager passcode.'
                      : 'Enter your Manager or Employee email and password. Your dashboard opens automatically based on your role.'}
                </p>
                {needsManagerSetup && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('setup');
                      setError(null);
                    }}
                    className="mt-2.5 text-xs font-semibold text-[#EA580C] hover:underline"
                  >
                    Create first Manager account now →
                  </button>
                )}
              </>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {mode === 'setup' && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Organisation Name
                  </label>
                  <input
                    type="text"
                    required
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="Valkyrie Automotive Group"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Your Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Vikram Garg"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Work Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>

            {mode === 'invite' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  One-Time Invite Code
                </label>
                <input
                  type="text"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder="VCT-XXXXXXXX"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                {mode === 'setup' || mode === 'invite'
                  ? 'Create Password (min 8 characters)'
                  : 'Password'}
              </label>
              <input
                type="password"
                required
                minLength={mode === 'login' ? 1 : 8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#EA580C] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#DC4E07] disabled:opacity-60"
            >
              {loading
                ? 'Authenticating...'
                : mode === 'setup'
                  ? 'Create Manager Account & Enter'
                  : mode === 'invite'
                    ? 'Activate Account & Sign In'
                    : 'Sign In to Workspace'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
