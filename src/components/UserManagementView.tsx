import { useEffect, useState } from 'react';
import {
  Cloud,
  KeyRound,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { ALLOWED_BUILDINGS, type AllowedBuilding } from '../constants/buildings';
import {
  createUserAccountWithLinks,
  deleteUserAccount,
  listManagedUsers,
  saveRolePermissions,
  updateUserAccount,
  type AuthAccount,
} from '../lib/authClient';
import {
  ALL_USER_ROLES,
  HR_MANAGED_ROLES,
  type ContractorMaster,
  type EmployeeMaster,
  type RoleTabMatrix,
  type UserRole,
  type UserSessionProfile,
} from '../types/attendance';
import { ALL_CONFIGURABLE_TABS } from '../utils/attendance';

interface UserManagementViewProps {
  session: UserSessionProfile;
  rolePermissions: RoleTabMatrix;
  onUpdatePermissions: (next: RoleTabMatrix) => void;
  contractors: ContractorMaster[];
  employees: EmployeeMaster[];
  onContractorCreated?: (contractor: ContractorMaster) => void;
  onAudit: (action: string, targetId: string, reason: string) => void;
  isFirebaseConnected?: boolean;
  usersSyncVersion?: number;
  cloudError?: string;
  onConnectCloudBackup?: () => Promise<void>;
  onUserSavedToDb?: (userId: string) => void;
  onUserDeletedFromDb?: (userId: string) => void;
}

export function UserManagementView({
  session,
  rolePermissions,
  onUpdatePermissions,
  contractors,
  employees,
  onContractorCreated,
  onAudit,
  isFirebaseConnected = false,
  usersSyncVersion = 0,
  cloudError = '',
  onConnectCloudBackup,
  onUserSavedToDb,
  onUserDeletedFromDb,
}: UserManagementViewProps) {
  const allowedCreateRoles: UserRole[] = session.isSuperAdmin
    ? ALL_USER_ROLES
    : HR_MANAGED_ROLES;

  const [users, setUsers] = useState<AuthAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [savingMatrix, setSavingMatrix] = useState(false);

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [loginId, setLoginId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>(
    session.isSuperAdmin ? 'Site Engineer' : 'Subcontractor'
  );
  const [contractorId, setContractorId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [selectedBuildings, setSelectedBuildings] = useState<AllowedBuilding[]>([]);
  const [saving, setSaving] = useState(false);

  // Password reset modal
  const [resetTarget, setResetTarget] = useState<AuthAccount | null>(null);
  const [newPassword, setNewPassword] = useState('');

  // Edit account modal
  const [editTarget, setEditTarget] = useState<AuthAccount | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('Site Engineer');
  const [editContractorId, setEditContractorId] = useState('');
  const [editEmployeeId, setEditEmployeeId] = useState('');
  const [editBuildings, setEditBuildings] = useState<AllowedBuilding[]>([]);
  const [editActive, setEditActive] = useState(true);
  const [editPassword, setEditPassword] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const loadUsers = async () => {
    setLoading(true);
    setError('');
    try {
      const list = await listManagedUsers();
      setUsers(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load users.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, [usersSyncVersion]);

  const flashSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 3500);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const { user: created, contractor: createdContractor } = await createUserAccountWithLinks({
        loginId: loginId.trim(),
        displayName: displayName.trim(),
        password,
        role,
        contractorId: role === 'Subcontractor' ? contractorId : undefined,
        employeeId: role === 'Employee' ? employeeId : undefined,
        assignedBuildings: role === 'Site Engineer' || role === 'Foreman' ? selectedBuildings : [],
      });
      setUsers((prev) => [...prev, created]);
      onUserSavedToDb?.(created.id);
      if (createdContractor) {
        onContractorCreated?.(createdContractor);
      }
      onAudit(
        'User Account Created',
        created.loginId,
        createdContractor
          ? `Issued ${created.role} login ID & auto-linked Contractor ${createdContractor.name}`
          : `Issued ${created.role} login ID`
      );
      setLoginId('');
      setDisplayName('');
      setPassword('');
      setContractorId('');
      setEmployeeId('');
      setSelectedBuildings([]);
      setShowCreate(false);
      flashSuccess(
        createdContractor
          ? `Account "${created.loginId}" created and linked to Contractor "${createdContractor.name}".`
          : `Account "${created.loginId}" created (${created.role}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create user.');
    } finally {
      setSaving(false);
    }
  };

  const openEditModal = (acc: AuthAccount) => {
    setError('');
    setEditTarget(acc);
    setEditName(acc.displayName);
    setEditRole(acc.role);
    setEditContractorId(acc.contractorId ?? '');
    setEditEmployeeId(acc.employeeId ?? '');
    setEditBuildings(acc.assignedBuildings ?? []);
    setEditActive(acc.active);
    setEditPassword('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    if (!editName.trim()) {
      setError('Full Name is required.');
      return;
    }
    if (editPassword && editPassword.length < 8) {
      setError('New password must be at least 8 characters (or leave blank to keep current).');
      return;
    }
    setEditSaving(true);
    setError('');
    try {
      const updated = await updateUserAccount(editTarget.id, {
        displayName: editName.trim(),
        role: editRole,
        active: editActive,
        contractorId: editRole === 'Subcontractor' ? editContractorId : '',
        employeeId: editRole === 'Employee' ? editEmployeeId : '',
        assignedBuildings:
          editRole === 'Site Engineer' || editRole === 'Foreman' ? editBuildings : [],
        ...(editPassword ? { newPassword: editPassword } : {}),
      });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      onUserSavedToDb?.(updated.id);
      onAudit(
        'User Account Updated',
        updated.loginId,
        `Updated details (${updated.role}, ${updated.active ? 'Active' : 'Inactive'}${editPassword ? ', password changed' : ''})`
      );
      flashSuccess(`Account "${updated.loginId}" updated.`);
      setEditTarget(null);
      setEditPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleToggleActive = async (acc: AuthAccount) => {
    try {
      const updated = await updateUserAccount(acc.id, { active: !acc.active });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      onUserSavedToDb?.(updated.id);
      onAudit(
        updated.active ? 'User Activated' : 'User Deactivated',
        updated.loginId,
        `Account status changed to ${updated.active ? 'Active' : 'Inactive'}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    try {
      const updated = await updateUserAccount(resetTarget.id, { newPassword });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      onUserSavedToDb?.(updated.id);
      onAudit('Password Reset', resetTarget.loginId, 'Super Admin reset account password');
      flashSuccess(`Password updated for "${resetTarget.loginId}".`);
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    }
  };

  const handleDelete = async (acc: AuthAccount) => {
    try {
      await deleteUserAccount(acc.id);
      setUsers((prev) => prev.filter((u) => u.id !== acc.id));
      onUserDeletedFromDb?.(acc.id);
      onAudit('User Deleted', acc.loginId, 'Super Admin removed user account');
      flashSuccess(`Account "${acc.loginId}" removed.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete user.');
    }
  };

  const toggleBuilding = (b: AllowedBuilding) => {
    setSelectedBuildings((prev) =>
      prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]
    );
  };

  const toggleEditBuilding = (b: AllowedBuilding) => {
    setEditBuildings((prev) =>
      prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]
    );
  };

  const contractorNameMap = new Map(contractors.map((c) => [c.id, `${c.contractorCode} · ${c.name}`]));
  const employeeNameMap = new Map(employees.map((e) => [e.id, `${e.employeeCode} · ${e.name}`]));

  const handleTogglePermission = async (targetRole: UserRole, tabId: string) => {
    if (!session.isSuperAdmin) return;
    const currentTabs = rolePermissions[targetRole] ?? [];
    const nextTabs = currentTabs.includes(tabId)
      ? currentTabs.filter((t) => t !== tabId)
      : [...currentTabs, tabId];
    const nextMatrix: RoleTabMatrix = {
      ...rolePermissions,
      [targetRole]: nextTabs,
    };
    onUpdatePermissions(nextMatrix);
    setSavingMatrix(true);
    setError('');
    try {
      const saved = await saveRolePermissions(nextMatrix);
      onUpdatePermissions(saved);
      onAudit(
        'Role Permissions Updated',
        targetRole,
        `${nextTabs.includes(tabId) ? 'Granted' : 'Revoked'} "${tabId}" access for ${targetRole}`
      );
      flashSuccess(`Updated module access for ${targetRole}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save permissions.');
    } finally {
      setSavingMatrix(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            User Accounts &amp; Access Control
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {session.isSuperAdmin
              ? 'Super Admin controls all user credentials, building scopes, and module authorization matrix.'
              : 'HR can create and manage Labours, Subcontractors, Site Engineers, Employees, Planning, Billing, QC, QS, HR, and IT Employee accounts.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#c81e1e] hover:bg-red-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Create User Login
        </button>
      </div>

      {(error || cloudError) && (
        <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
          {error || cloudError}
        </div>
      )}
      {successMsg && (
        <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">
          {successMsg}
        </div>
      )}

      {session.isSuperAdmin && !isFirebaseConnected && onConnectCloudBackup && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-amber-900">
            <Cloud className="w-4 h-4 shrink-0" />
            <span>Sign in with Google once to enable instant cloud backup across restarts.</span>
          </div>
          <button
            type="button"
            onClick={() => void onConnectCloudBackup()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 bg-[#0c1424] hover:bg-slate-800 text-white font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Cloud className="w-3.5 h-3.5" />
            Connect Google
          </button>
        </div>
      )}

      {/* Create User Panel */}
      {showCreate && (
        <form
          onSubmit={handleCreate}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Issue New Account Credentials</h3>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="p-1 text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Login ID</span>
              <input
                required
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="e.g., eng.a01"
                className="w-full px-3 py-2.5 font-mono-tabular border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Full Name</span>
              <input
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g., Karthik S"
                className="w-full px-3 py-2.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Temporary Password (8+)</span>
              <input
                required
                minLength={8}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 8 characters"
                className="w-full px-3 py-2.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Role</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg"
              >
                {allowedCreateRoles.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>
          </div>

          {role === 'Subcontractor' && (
            <div className="space-y-1 max-w-md text-xs">
              <span className="font-semibold text-slate-700">Linked Subcontractor</span>
              <select
                aria-label="Linked Subcontractor"
                value={contractorId}
                onChange={(e) => setContractorId(e.target.value)}
                className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="">Auto-create &amp; link new contractor from Full Name</option>
                {contractors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.contractorCode} · {c.name}
                    {c.linkedLoginId ? ` (${c.linkedLoginId})` : ''}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500">
                Leave default to automatically add this Subcontractor to the Labour Master &amp; DLR dropdown.
              </p>
            </div>
          )}

          {role === 'Employee' && (
            <label className="block space-y-1 max-w-sm text-xs">
              <span className="font-semibold text-slate-700">Linked Employee Record</span>
              <select
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="">Select employee (optional)</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.employeeCode} · {emp.name}</option>
                ))}
              </select>
            </label>
          )}

          {(role === 'Site Engineer' || role === 'Foreman') && (
            <div className="space-y-1.5 text-xs">
              <span className="font-semibold text-slate-700">Assigned Buildings / Corridors</span>
              <div className="flex flex-wrap gap-1.5">
                {ALLOWED_BUILDINGS.map((b) => {
                  const active = selectedBuildings.includes(b);
                  return (
                    <button
                      key={b}
                      type="button"
                      onClick={() => toggleBuilding(b)}
                      className={`px-2.5 py-1.5 font-mono-tabular font-semibold rounded-lg border transition-colors ${
                        active
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {b}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 bg-[#0c1424] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg"
            >
              {saving ? 'Creating...' : 'Create Account'}
            </button>
          </div>
        </form>
      )}

      {/* User Directory */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-[#c81e1e]" />
            Active Account Directory
          </div>
          <span className="text-xs font-mono-tabular text-slate-500">{users.length} account(s)</span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading accounts...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Login ID</th>
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Scope</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono-tabular font-semibold text-slate-900">
                      {acc.loginId}
                    </td>
                    <td className="py-3 px-3 text-slate-800">
                      <span className="font-medium">{acc.displayName}</span>
                      {acc.isSuperAdmin && (
                        <span className="block text-[10px] font-bold text-[#c81e1e] uppercase tracking-wider">
                          Super Admin
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-slate-700">{acc.role}</td>
                    <td className="py-3 px-3 text-slate-500 font-mono-tabular">
                      {acc.isSuperAdmin
                        ? 'Full Access'
                        : acc.assignedBuildings.length > 0
                        ? acc.assignedBuildings.join(', ')
                        : acc.contractorId
                        ? contractorNameMap.get(acc.contractorId) || acc.contractorId
                        : acc.employeeId
                        ? employeeNameMap.get(acc.employeeId) || acc.employeeId
                        : 'Standard'}
                    </td>
                    <td className="py-3 px-3">
                      <span className={`font-semibold ${acc.active ? 'text-emerald-700' : 'text-slate-400'}`}>
                        {acc.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {!acc.isSuperAdmin && (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="Edit account"
                            onClick={() => openEditModal(acc)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Reset password"
                            onClick={() => {
                              setResetTarget(acc);
                              setNewPassword('');
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title={acc.active ? 'Deactivate' : 'Activate'}
                            onClick={() => handleToggleActive(acc)}
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md"
                          >
                            {acc.active ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            title="Delete account"
                            onClick={() => handleDelete(acc)}
                            className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Super-Admin Role Authorization Matrix */}
      {session.isSuperAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Role Authorization Matrix (Super Admin Control)
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Control which workspace modules each role can access (e.g., Drawings disabled for HR by default).
              </p>
            </div>
            {savingMatrix && (
              <span className="text-[11px] font-semibold text-amber-700">Saving...</span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                  <th className="py-2.5 px-4 whitespace-nowrap">Role</th>
                  {ALL_CONFIGURABLE_TABS.filter((t) => t.id !== 'users').map((tabItem) => (
                    <th key={tabItem.id} className="py-2.5 px-2 text-center whitespace-nowrap">
                      {tabItem.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ALL_USER_ROLES.filter((r) => r !== 'System Administrator').map((targetRole) => {
                  const granted = rolePermissions[targetRole] ?? [];
                  return (
                    <tr key={targetRole} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-semibold text-slate-900 whitespace-nowrap">
                        {targetRole}
                      </td>
                      {ALL_CONFIGURABLE_TABS.filter((t) => t.id !== 'users').map((tabItem) => {
                        const checked = granted.includes(tabItem.id);
                        return (
                          <td key={tabItem.id} className="py-2 px-2 text-center">
                            <input
                              type="checkbox"
                              aria-label={`${targetRole} ${tabItem.label} permission`}
                              checked={checked}
                              onChange={() => void handleTogglePermission(targetRole, tabItem.id)}
                              className="h-3.5 w-3.5 accent-[#c81e1e] cursor-pointer"
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Account Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Edit Account · <span className="font-mono-tabular">{editTarget.loginId}</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Full Name</span>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Role</span>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg"
                >
                  {allowedCreateRoles.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">Status</span>
                <select
                  value={editActive ? 'active' : 'inactive'}
                  onChange={(e) => setEditActive(e.target.value === 'active')}
                  className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-slate-700">New Password (optional)</span>
                <input
                  type="password"
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="Leave blank to keep current"
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-lg"
                />
              </label>
            </div>

            {editRole === 'Subcontractor' && (
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-slate-700">Linked Subcontractor</span>
                <select
                  value={editContractorId}
                  onChange={(e) => setEditContractorId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">Select contractor</option>
                  {contractors.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.contractorCode} · {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {editRole === 'Employee' && (
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-slate-700">Linked Employee Record</span>
                <select
                  value={editEmployeeId}
                  onChange={(e) => setEditEmployeeId(e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">Select employee (optional)</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.employeeCode} · {emp.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {(editRole === 'Site Engineer' || editRole === 'Foreman') && (
              <div className="space-y-1.5 text-xs">
                <span className="font-semibold text-slate-700">Assigned Buildings / Corridors</span>
                <div className="flex flex-wrap gap-1.5">
                  {ALLOWED_BUILDINGS.map((b) => {
                    const active = editBuildings.includes(b);
                    return (
                      <button
                        key={b}
                        type="button"
                        onClick={() => toggleEditBuilding(b)}
                        className={`px-2.5 py-1.5 font-mono-tabular font-semibold rounded-lg border transition-colors ${
                          active
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {b}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editSaving}
                className="px-4 py-2 bg-[#0c1424] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg"
              >
                {editSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Password Reset Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleResetPassword}
            className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4 shadow-xl"
          >
            <h3 className="text-sm font-bold text-slate-900">
              Reset Password · <span className="font-mono-tabular">{resetTarget.loginId}</span>
            </h3>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 8 chars)"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-[#0c1424] text-white text-xs font-semibold rounded-lg"
              >
                Update Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

