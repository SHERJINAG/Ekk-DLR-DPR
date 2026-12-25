import { useEffect, useState } from 'react';
import {
  Building2,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  UserCog,
} from 'lucide-react';
import {
  claimSuperAdmin,
  fetchAuthStatus,
  loginWithCredentials,
  type AuthAccount,
} from '../lib/authClient';
import type { UserSessionProfile } from '../types/attendance';

interface LoginViewProps {
  onAuthenticated: (profile: UserSessionProfile) => void;
}

function accountToSession(acc: AuthAccount): UserSessionProfile {
  return {
    uid: acc.id,
    loginId: acc.loginId,
    email: acc.loginId.includes('@') ? acc.loginId : `${acc.loginId}@ekk.co.in`,
    displayName: acc.displayName,
    role: acc.role,
    isSuperAdmin: acc.isSuperAdmin,
    isDemoMode: false,
    contractorId: acc.contractorId,
    employeeId: acc.employeeId,
    assignedBuildings: acc.assignedBuildings,
    delegatedBuildings: acc.delegatedBuildings,
    loggedInAt: new Date().toISOString(),
  };
}

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [statusLoading, setStatusLoading] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [envManaged, setEnvManaged] = useState(false);

  // Login form
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // First-run Super Admin setup form
  const [displayName, setDisplayName] = useState('Super Administrator');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetchAuthStatus()
      .then((res) => {
        if (!active) return;
        setInitialized(res.initialized);
        setEnvManaged(res.envManaged);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to reach server.');
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!loginId.trim() || !password) {
      setError('Enter your Login ID and Password.');
      return;
    }
    setSubmitting(true);
    try {
      const { user } = await loginWithCredentials(loginId.trim(), password);
      onAuthenticated(accountToSession(user));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid Login ID or Password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (loginId.trim().length < 3) {
      setError('Super Admin Login ID must be at least 3 characters.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const { user } = await claimSuperAdmin({
        loginId: loginId.trim(),
        password,
        displayName: displayName.trim() || 'EKK Super Administrator',
      });
      setInitialized(true);
      onAuthenticated(accountToSession(user));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create Super Admin account.');
    } finally {
      setSubmitting(false);
    }
  };

  const isSetupMode = !statusLoading && !initialized && !envManaged;

  return (
    <div className="min-h-screen bg-[#f4f6f9] flex flex-col">
      <div className="h-1 w-full bg-gradient-to-r from-[#c81e1e] via-[#f59e0b] to-[#0c1424]" />
      <div className="flex-1 flex flex-col lg:flex-row">
      {/* Corporate Left Brand Column (EKK Infrastructure Ltd — EPC Heritage) */}
      <div
        className="lg:w-[46%] bg-[#0c1424] text-white px-6 py-8 sm:px-10 sm:py-12 lg:p-14 flex flex-col justify-between relative overflow-hidden"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.035) 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }}
      >
        <div className="absolute top-0 right-0 w-96 h-96 bg-red-600/12 rounded-full blur-3xl -translate-y-1/2 translate-x-1/3 pointer-events-none" />
        <div className="absolute bottom-0 left-0 w-80 h-80 bg-amber-500/12 rounded-full blur-3xl translate-y-1/2 -translate-x-1/3 pointer-events-none" />

        <div className="relative z-10 space-y-6 lg:space-y-10">
          {/* Official EKK Infrastructure Limited Logo Lockup */}
          <div className="inline-flex items-center gap-3.5 bg-white rounded-xl px-4 py-2.5 shadow-sm">
            <img
              src="/assets/ekk-logo.png"
              alt="EKK Infrastructure Limited"
              className="h-9 sm:h-10 w-auto object-contain"
            />
            <div className="border-l border-slate-200 pl-3 hidden sm:block">
              <div className="text-[11px] font-bold tracking-wider text-slate-900 uppercase leading-tight">
                EKK Infrastructure Ltd
              </div>
              <div className="text-[10px] font-medium text-slate-500 leading-tight mt-0.5">
                EPC Infrastructure · Est. 1972
              </div>
            </div>
          </div>

          <div className="space-y-3 max-w-md pt-2 lg:pt-8">
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-400">
              Highways · Factories · Industrial Civil EPC
            </div>
            <h1 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight leading-[1.16] text-white">
              Workforce, Subcontractors Bills &amp; Civil Site Controls
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Centralised EKK project portal for live geofence DLR check-ins, Subcontractors Bills (NMR &amp; Rate Sheets), work-wise grid marking, DPR/DLR OCR extraction, grid &amp; floor photos, and snag handovers.
            </p>
          </div>
        </div>

        <div className="relative z-10 hidden sm:grid grid-cols-2 gap-5 pt-8 mt-8 border-t border-slate-800/90 text-xs">
          <div className="flex items-start gap-2.5">
            <Building2 className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">Approved Zones</div>
              <div className="text-slate-400 font-mono-tabular text-[11px] mt-0.5">
                A01 · A02 · A04 · A11 · A13 · C01–C09
              </div>
            </div>
          </div>
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">Controlled Access</div>
              <div className="text-slate-400 text-[11px] mt-0.5">
                Single Super Admin issues &amp; manages all user credentials.
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Login ID & Password Panel */}
      <div className="flex-1 flex items-center justify-center p-5 sm:p-10 lg:p-14">
        <div className="w-full max-w-[440px] bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              isSetupMode ? 'bg-amber-50 text-amber-700' : 'bg-slate-900 text-white'
            }`}>
              {isSetupMode ? <UserCog className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 leading-tight">
                {statusLoading
                  ? 'Checking Portal Access...'
                  : isSetupMode
                  ? 'Create Super Admin Account'
                  : 'Authorized Sign In'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isSetupMode
                  ? 'One-time setup · Only this account can create other users.'
                  : 'Use the Login ID and Password assigned by your Super Admin.'}
              </p>
            </div>
          </div>

          {error && (
            <div className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
              {error}
            </div>
          )}

          {statusLoading ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Verifying authentication service...
            </div>
          ) : isSetupMode ? (
            <form onSubmit={handleSetup} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Super Admin Name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g., Project Director"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Super Admin Login ID
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  placeholder="e.g., ekk-superadmin"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Password (min 8 characters)
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create strong password"
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600"
                  />
                  <button
                    type="button"
                    aria-label="Toggle password visibility"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Confirm Password
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-[#c81e1e] hover:bg-red-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                {submitting ? 'Initializing...' : 'Claim Super Admin & Enter'}
              </button>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                This setup locks permanently once submitted. Credentials are stored using salted cryptographic hashing on the server.
              </p>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="ekk-login-id" className="block text-xs font-semibold text-slate-700">
                  Login ID
                </label>
                <input
                  id="ekk-login-id"
                  type="text"
                  required
                  autoComplete="username"
                  value={loginId}
                  onChange={(e) => setLoginId(e.target.value)}
                  placeholder="Enter assigned Login ID"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-slate-900"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ekk-password" className="block text-xs font-semibold text-slate-700">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="ekk-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-slate-900"
                  />
                  <button
                    type="button"
                    aria-label="Toggle password visibility"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-[#0c1424] hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>

              <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-500 flex items-start gap-2">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>
                  Public registration is disabled. Contact the EKK Super Administrator for account creation or password reset.
                </span>
              </div>
            </form>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
