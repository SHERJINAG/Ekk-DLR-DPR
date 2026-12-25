import { useEffect, useMemo, useState } from 'react';
import {
  LocateFixed,
  Building2,
  Plus,
  Search,
  Shield,
  Users,
} from 'lucide-react';
import { ALLOWED_BUILDINGS, type AllowedBuilding } from '../constants/buildings';
import type {
  AttendanceWorkspaceState,
  ContractorMaster,
  DesignationMasterItem,
  EmployeeMaster,
  GeofenceConfig,
  LabourCategory,
  LabourMaster,
  UserSessionProfile,
} from '../types/attendance';
import {
  getRolePermissions,
  isValidAadhaarDigits,
  maskAadhaar,
  normalizeAadhaarDigits,
} from '../utils/attendance';
import { parseCoordinatesInput } from '../utils/billingExport';

interface MastersViewProps {
  session: UserSessionProfile;
  state: AttendanceWorkspaceState;
  initialSubTab?: MasterSubTab;
  onAddLabour: (item: LabourMaster) => void;
  onToggleLabourStatus: (id: string) => void;
  onAddContractor: (
    item: ContractorMaster,
    loginOpts?: { loginId?: string; tempPassword?: string }
  ) => Promise<{ ok: boolean; error?: string; createdLoginId?: string }> | void;
  onAddDesignation: (item: DesignationMasterItem) => void;
  onUpdateEngineerDelegation: (engineerId: string, building: AllowedBuilding, add: boolean) => void;
  onUpdateGeofence: (cfg: GeofenceConfig) => void;
  onAddEmployee: (emp: EmployeeMaster) => void;
}

type MasterSubTab = 'labourers' | 'contractors' | 'designations' | 'engineers' | 'employees' | 'policy';

export function MastersView({
  session,
  state,
  initialSubTab,
  onAddLabour,
  onToggleLabourStatus,
  onAddContractor,
  onAddDesignation,
  onUpdateEngineerDelegation,
  onUpdateGeofence,
  onAddEmployee,
}: MastersViewProps) {
  const perms = getRolePermissions(session.role);
  const [subTab, setSubTab] = useState<MasterSubTab>(initialSubTab ?? 'labourers');
  const [search, setSearch] = useState('');
  const [contractorFilter, setContractorFilter] = useState<string>(
    session.role === 'Subcontractor' && session.contractorId ? session.contractorId : 'ALL'
  );

  // Add Labour form state
  const [showAddLabour, setShowAddLabour] = useState(false);
  const [lbCode, setLbCode] = useState('');
  const [lbName, setLbName] = useState('');
  const [lbContractor, setLbContractor] = useState(
    session.role === 'Subcontractor' && session.contractorId
      ? session.contractorId
      : state.contractors[0]?.id ?? ''
  );
  const [lbCategory, setLbCategory] = useState<LabourCategory>('Skilled');
  const [lbDesignation, setLbDesignation] = useState('Carpenter');
  const [lbBillingType, setLbBillingType] = useState<'NMR' | 'RATE'>('NMR');
  const [lbMobile, setLbMobile] = useState('');
  const [lbAadhar, setLbAadhar] = useState('');
  const [lbError, setLbError] = useState('');

  // Add Contractor state
  const [showAddContractor, setShowAddContractor] = useState(false);
  const [cntName, setCntName] = useState('');
  const [cntContact, setCntContact] = useState('');
  const [cntPhone, setCntPhone] = useState('');
  const [cntRef, setCntRef] = useState('');
  const [cntLoginId, setCntLoginId] = useState('');
  const [cntTempPass, setCntTempPass] = useState('');
  const [cntError, setCntError] = useState('');
  const [cntSuccess, setCntSuccess] = useState('');
  const [cntSaving, setCntSaving] = useState(false);

  // Add Designation state
  const [newDesigName, setNewDesigName] = useState('');
  const [newDesigCat, setNewDesigCat] = useState<LabourCategory>('Skilled');

  // Add Employee state
  const [empName, setEmpName] = useState('');
  const [empDept, setEmpDept] = useState('Site Execution');
  const [empDesig, setEmpDesig] = useState('Site Engineer');
  const [empMobile, setEmpMobile] = useState('');

  // Policy draft
  const [geoDraft, setGeoDraft] = useState<GeofenceConfig>(state.geofence);
  const [policySavedMsg, setPolicySavedMsg] = useState('');
  const [geoLocateMsg, setGeoLocateMsg] = useState('');
  const [coordsPaste, setCoordsPaste] = useState('');

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    if (session.role === 'Subcontractor' && session.contractorId) {
      if (lbContractor !== session.contractorId) {
        setLbContractor(session.contractorId);
      }
      return;
    }
    if (!lbContractor && state.contractors.length > 0) {
      setLbContractor(state.contractors[0].id);
    }
  }, [session.role, session.contractorId, state.contractors, lbContractor]);

  useEffect(() => {
    setGeoDraft(state.geofence);
  }, [state.geofence]);

  const contractorMap = useMemo(
    () => new Map(state.contractors.map((c) => [c.id, c])),
    [state.contractors]
  );

  const visibleContractors =
    session.role === 'Subcontractor' && session.contractorId
      ? state.contractors.filter((c) => c.id === session.contractorId)
      : state.contractors;

  const visibleLabourers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.labourers.filter((l) => {
      if (session.role === 'Subcontractor' && session.contractorId && l.contractorId !== session.contractorId) {
        return false;
      }
      if (contractorFilter !== 'ALL' && l.contractorId !== contractorFilter) return false;
      if (!q) return true;
      const cName = contractorMap.get(l.contractorId)?.name ?? '';
      return (
        l.labourCode.toLowerCase().includes(q) ||
        l.name.toLowerCase().includes(q) ||
        l.designation.toLowerCase().includes(q) ||
        cName.toLowerCase().includes(q)
      );
    });
  }, [state.labourers, search, contractorFilter, session, contractorMap]);

  const handleCreateLabour = () => {
    setLbError('');
    if (!lbName.trim() || !lbContractor) {
      setLbError('Labour name and contractor are required.');
      return;
    }
    const cleanAadhaar = normalizeAadhaarDigits(lbAadhar);
    if (!isValidAadhaarDigits(cleanAadhaar)) {
      setLbError('Enter a valid 12-digit Aadhaar Card number (stored encrypted & masked).');
      return;
    }
    const nextNum = String(state.labourers.length + 1).padStart(3, '0');
    const finalCode = lbCode.trim().toUpperCase() || `FXN-L${nextNum}`;
    if (state.labourers.some((l) => l.labourCode.toUpperCase() === finalCode)) {
      setLbError(`Labour ID "${finalCode}" already exists. Enter a unique Labour ID.`);
      return;
    }
    onAddLabour({
      id: `lb_${Date.now()}`,
      labourCode: finalCode,
      name: lbName.trim(),
      contractorId: lbContractor,
      category: lbCategory,
      designation: lbDesignation,
      billingType: lbBillingType,
      mobile: lbMobile.trim() || undefined,
      aadharNumber: cleanAadhaar,
      joiningDate: new Date().toISOString().slice(0, 10),
      hasReferencePhoto: true,
      active: true,
    });
    setLbCode('');
    setLbName('');
    setLbMobile('');
    setLbAadhar('');
    setLbBillingType('NMR');
    setShowAddLabour(false);
  };

  const handleCreateContractor = async () => {
    setCntError('');
    setCntSuccess('');
    if (!cntName.trim()) {
      setCntError('Contractor name is required.');
      return;
    }
    const cleanLogin = cntLoginId.trim().toLowerCase();
    const cleanPass = cntTempPass;
    if ((cleanLogin && !cleanPass) || (!cleanLogin && cleanPass)) {
      setCntError('Provide both Login ID and Temporary Password (8+ chars), or leave both blank.');
      return;
    }
    if (cleanLogin && cleanPass.length < 8) {
      setCntError('Temporary password must be at least 8 characters.');
      return;
    }
    const nextNum = String(state.contractors.length + 1).padStart(3, '0');
    setCntSaving(true);
    try {
      const result = await onAddContractor(
        {
          id: `cnt_${Date.now()}`,
          contractorCode: `CNT-${nextNum}`,
          name: cntName.trim(),
          contactPerson: cntContact.trim() || 'Site Supervisor',
          phone: cntPhone.trim(),
          contractRef: cntRef.trim() || `EKK/FXN/${nextNum}`,
          active: true,
          portalEnabled: true,
          ...(cleanLogin ? { linkedLoginId: cleanLogin } : {}),
        },
        cleanLogin ? { loginId: cleanLogin, tempPassword: cleanPass } : undefined
      );
      if (result && !result.ok) {
        setCntError(result.error || 'Unable to save contractor.');
        return;
      }
      setCntSuccess(
        result?.createdLoginId
          ? `Contractor saved and Login ID "${result.createdLoginId}" created.`
          : `Contractor "${cntName.trim()}" saved.`
      );
      setCntName('');
      setCntContact('');
      setCntPhone('');
      setCntRef('');
      setCntLoginId('');
      setCntTempPass('');
      setShowAddContractor(false);
    } finally {
      setCntSaving(false);
    }
  };

  const handleCreateEmployee = () => {
    if (!empName.trim()) return;
    const nextNum = 1001 + state.employees.length;
    onAddEmployee({
      id: `emp_${Date.now()}`,
      employeeCode: `EKK-${nextNum}`,
      name: empName.trim(),
      mobile: empMobile.trim(),
      department: empDept.trim(),
      designation: empDesig.trim(),
      project: 'EKK Foxconn',
      shiftId: state.shifts[0]?.id ?? 'shift_day_gen',
      active: true,
      hasRegisteredPhoto: false,
    });
    setEmpName('');
    setEmpMobile('');
  };

  const isSuperAdmin = session.isSuperAdmin || session.role === 'System Administrator';
  const canManageMasters = isSuperAdmin || perms.canApproveHr;
  const canAddOwnLabour = canManageMasters;

  const tabs: Array<{ id: MasterSubTab; label: string; show: boolean }> = [
    { id: 'labourers', label: `Labour Master (${visibleLabourers.length})`, show: true },
    { id: 'contractors', label: `Contractors (${visibleContractors.length})`, show: true },
    { id: 'designations', label: `Trades & Categories (${state.designations.length})`, show: session.role !== 'Employee' },
    { id: 'engineers', label: 'Engineer Buildings', show: canManageMasters || session.role === 'Site Engineer' || session.role === 'Foreman' },
    { id: 'employees', label: 'Employee Master', show: perms.canViewEmployeePrivate },
    { id: 'policy', label: 'Shifts & Geofence', show: canManageMasters },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-slate-900">
            Labour, Contractor &amp; Site Masters
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Permanent Labour IDs persist across buildings &amp; dates. Designed to scale to ~1,500 labourers and 80 subcontractors.
          </p>
        </div>
        {subTab === 'labourers' && canAddOwnLabour && (
          <button
            type="button"
            onClick={() => setShowAddLabour((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0b1220] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            Register Labourer
          </button>
        )}
        {subTab === 'contractors' && canManageMasters && (
          <button
            type="button"
            onClick={() => setShowAddContractor((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0b1220] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Contractor
          </button>
        )}
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-[#0b1220] text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
      </div>

      {/* LABOUR MASTER */}
      {subTab === 'labourers' && (
        <div className="space-y-4">
          {!canAddOwnLabour && (
            <div className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
              Labour registration and Aadhaar onboarding are managed strictly by <strong>HR</strong> or <strong>System Administrator</strong>. Subcontractors, Foremen, and Site Engineers mark attendance in DLR using HR-registered workers.
            </div>
          )}
          {showAddLabour && canAddOwnLabour && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  aria-label="Labour ID"
                  placeholder={`Labour ID (auto: FXN-L${String(state.labourers.length + 1).padStart(3, '0')})`}
                  value={lbCode}
                  onChange={(e) => {
                    setLbCode(e.target.value.toUpperCase());
                    setLbError('');
                  }}
                  className="px-3 py-2 text-xs font-mono-tabular uppercase border border-slate-300 rounded-lg"
                />
                <input
                  aria-label="Labour full name"
                  placeholder="Full registered name"
                  value={lbName}
                  onChange={(e) => setLbName(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <select
                  aria-label="Labour subcontractor"
                  value={lbContractor}
                  disabled={session.role === 'Subcontractor'}
                  onChange={(e) => setLbContractor(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
                >
                  {visibleContractors.length === 0 ? (
                    <option value="">Create a Subcontractor in User Accounts first</option>
                  ) : (
                    visibleContractors.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.linkedLoginId ? ` (${c.linkedLoginId})` : ''}
                      </option>
                    ))
                  )}
                </select>
                <select
                  aria-label="Labour category"
                  value={lbCategory}
                  onChange={(e) => setLbCategory(e.target.value as LabourCategory)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Skilled">Skilled</option>
                  <option value="Semi-skilled">Semi-skilled</option>
                  <option value="Unskilled">Unskilled</option>
                </select>
                <select
                  aria-label="Labour trade designation"
                  value={lbDesignation}
                  onChange={(e) => setLbDesignation(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {state.designations.map((d) => (
                    <option key={d.id} value={d.name}>{d.name}</option>
                  ))}
                </select>
                <select
                  aria-label="Labour billing type"
                  value={lbBillingType}
                  onChange={(e) => setLbBillingType(e.target.value as 'NMR' | 'RATE')}
                  className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                >
                  <option value="NMR">NMR (Time-Basis)</option>
                  <option value="RATE">RATE (Measurement Contract)</option>
                </select>
                <input
                  aria-label="12-digit Aadhaar Card Number"
                  placeholder="12-digit Aadhaar Card No."
                  maxLength={14}
                  value={lbAadhar}
                  onChange={(e) => {
                    setLbAadhar(e.target.value);
                    setLbError('');
                  }}
                  className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                />
                <input
                  aria-label="Labour mobile number"
                  placeholder="Mobile (opt)"
                  value={lbMobile}
                  onChange={(e) => setLbMobile(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={handleCreateLabour}
                  className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg"
                >
                  Save Labourer
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Subcontractors created in <strong>User Accounts</strong> automatically appear in the dropdown above — no duplicate contractor entry required.
              </p>
              {lbError && (
                <p className="text-xs text-red-700 font-medium">{lbError}</p>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Labour ID, name, trade..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
            {session.role !== 'Subcontractor' && (
              <select
                value={contractorFilter}
                onChange={(e) => setContractorFilter(e.target.value)}
                className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Subcontractors</option>
                {state.contractors.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            )}
          </div>

          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Labour ID</th>
                    <th className="py-2.5 px-3">Name</th>
                    <th className="py-2.5 px-3">Aadhaar</th>
                    <th className="py-2.5 px-3">Subcontractor</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Designation</th>
                    <th className="py-2.5 px-3">Billing</th>
                    <th className="py-2.5 px-3">Joined</th>
                    <th className="py-2.5 px-3">Status</th>
                    {canAddOwnLabour && <th className="py-2.5 px-4 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {visibleLabourers.map((lb) => (
                    <tr key={lb.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono-tabular font-semibold text-slate-900">
                        {lb.labourCode}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">
                        {lb.name}
                        {lb.mobile && (
                          <span className="block text-[11px] text-slate-400 font-mono-tabular">
                            {lb.mobile}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular text-slate-600">
                        {lb.aadharNumber ? maskAadhaar(lb.aadharNumber) : 'Not on file'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">
                        {contractorMap.get(lb.contractorId)?.name ?? '—'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{lb.category}</td>
                      <td className="py-2.5 px-3 text-slate-800">{lb.designation}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${
                            lb.billingType === 'RATE'
                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                              : 'bg-purple-50 text-purple-800 border-purple-200'
                          }`}
                        >
                          {lb.billingType === 'RATE' ? 'RATE' : 'NMR'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular text-slate-500">{lb.joiningDate}</td>
                      <td className="py-2.5 px-3">
                        <span className={lb.active ? 'text-emerald-700 font-semibold' : 'text-slate-400'}>
                          {lb.active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      {canAddOwnLabour && (
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => onToggleLabourStatus(lb.id)}
                            className="text-xs font-medium text-blue-700 hover:underline"
                          >
                            {lb.active ? 'Deactivate' : 'Activate'}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CONTRACTORS MASTER */}
      {subTab === 'contractors' && (
        <div className="space-y-4">
          {cntSuccess && (
            <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
              {cntSuccess}
            </div>
          )}
          {showAddContractor && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <input placeholder="Contractor company / name" value={cntName} onChange={(e) => setCntName(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input placeholder="Contact person" value={cntContact} onChange={(e) => setCntContact(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input placeholder="Phone number" value={cntPhone} onChange={(e) => setCntPhone(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input placeholder="Contract ref (opt)" value={cntRef} onChange={(e) => setCntRef(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input aria-label="Subcontractor Login ID (optional)" placeholder="Portal Login ID (optional)" value={cntLoginId} onChange={(e) => setCntLoginId(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono-tabular" />
                <div className="flex gap-2">
                  <input aria-label="Subcontractor Temp Password (optional)" type="password" placeholder="Temp Password 8+ (opt)" value={cntTempPass} onChange={(e) => setCntTempPass(e.target.value)} className="flex-1 min-w-0 px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  <button
                    type="button"
                    disabled={cntSaving}
                    onClick={() => void handleCreateContractor()}
                    className="px-3.5 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                  >
                    {cntSaving ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Optional: fill Login ID + Password to create the subcontractor&apos;s portal account at the same time (or create Subcontractors in <strong>User Accounts</strong> to auto-populate here).
              </p>
              {cntError && <p className="text-xs text-red-700 font-medium">{cntError}</p>}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleContractors.map((c) => {
              const count = state.labourers.filter((l) => l.contractorId === c.id && l.active).length;
              return (
                <div key={c.id} className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] font-semibold text-slate-500">{c.contractorCode}</span>
                    <span className="text-[11px] font-semibold text-emerald-700">{c.active ? 'Active' : 'Inactive'}</span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{c.name}</h3>
                  <div className="text-xs text-slate-600 space-y-1">
                    <div>Contact: {c.contactPerson}</div>
                    <div className="font-mono-tabular">{c.phone || '—'}</div>
                    <div className="text-slate-500">Contract: {c.contractRef}</div>
                    {c.linkedLoginId ? (
                      <div className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-[11px] font-mono-tabular font-semibold text-blue-800">
                        Login ID: {c.linkedLoginId}
                      </div>
                    ) : (
                      <div className="text-[11px] text-amber-700">No login ID linked yet</div>
                    )}
                  </div>
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                      {count} active labourers
                    </span>
                    <span className="text-blue-700 font-medium">Portal {c.portalEnabled ? 'Enabled' : 'Off'}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* DESIGNATIONS / TRADES MASTER */}
      {subTab === 'designations' && (
        <div className="space-y-4">
          {canManageMasters && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-3 items-center">
              <input
                placeholder="New trade / designation name"
                value={newDesigName}
                onChange={(e) => setNewDesigName(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <select
                value={newDesigCat}
                onChange={(e) => setNewDesigCat(e.target.value as LabourCategory)}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="Skilled">Skilled</option>
                <option value="Semi-skilled">Semi-skilled</option>
                <option value="Unskilled">Unskilled</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  if (!newDesigName.trim()) return;
                  onAddDesignation({
                    id: `des_${Date.now()}`,
                    name: newDesigName.trim(),
                    category: newDesigCat,
                    active: true,
                  });
                  setNewDesigName('');
                }}
                className="px-4 py-2 bg-[#0b1220] text-white text-xs font-semibold rounded-lg"
              >
                Add Designation
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(['Skilled', 'Semi-skilled', 'Unskilled'] as LabourCategory[]).map((cat) => (
              <div key={cat} className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">{cat}</h3>
                <ul className="space-y-1.5 text-xs text-slate-700">
                  {state.designations
                    .filter((d) => d.category === cat)
                    .map((d) => (
                      <li key={d.id} className="flex items-center justify-between py-1 border-b border-slate-100 last:border-0">
                        <span>{d.name}</span>
                        <span className="text-[11px] font-mono-tabular text-slate-400">
                          {state.labourers.filter((l) => l.designation === d.name && l.active).length}
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ENGINEER-TO-BUILDING ASSIGNMENTS & DELEGATION */}
      {subTab === 'engineers' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {state.engineers.map((eng) => (
            <div key={eng.id} className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{eng.engineerName}</h3>
                  <p className="text-xs text-slate-500">{eng.engineerEmail}</p>
                </div>
                <Building2 className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-xs space-y-1.5">
                <div>
                  <span className="font-semibold text-slate-700">Assigned Buildings: </span>
                  <span className="font-mono-tabular text-slate-900">{eng.buildings.join(', ')}</span>
                </div>
                <div>
                  <span className="font-semibold text-amber-700">Temporary Delegation: </span>
                  <span className="font-mono-tabular text-slate-700">
                    {eng.delegatedBuildings.length ? eng.delegatedBuildings.join(', ') : 'None'}
                  </span>
                </div>
              </div>
              {canManageMasters && (
                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-500">Toggle temporary delegation:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLOWED_BUILDINGS.filter((b) => !eng.buildings.includes(b)).map((b) => {
                      const delegated = eng.delegatedBuildings.includes(b);
                      return (
                        <button
                          key={b}
                          type="button"
                          onClick={() => onUpdateEngineerDelegation(eng.id, b, !delegated)}
                          className={`px-2 py-1 text-[11px] font-mono-tabular font-semibold rounded border transition-colors ${
                            delegated
                              ? 'bg-amber-600 border-amber-600 text-white'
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
            </div>
          ))}
        </div>
      )}

      {/* EMPLOYEE MASTER (CONFIDENTIAL — HR / ADMIN ONLY) */}
      {subTab === 'employees' && perms.canViewEmployeePrivate && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input placeholder="Employee full name" value={empName} onChange={(e) => setEmpName(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            <input placeholder="Department" value={empDept} onChange={(e) => setEmpDept(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            <input placeholder="Designation" value={empDesig} onChange={(e) => setEmpDesig(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            <div className="flex gap-2">
              <input placeholder="Mobile" value={empMobile} onChange={(e) => setEmpMobile(e.target.value)} className="flex-1 min-w-0 px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <button type="button" onClick={handleCreateEmployee} className="px-3 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg">Add</button>
            </div>
          </div>

          <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3 bg-amber-50/70 border-b border-amber-200/70 flex items-center gap-2 text-xs text-amber-900">
              <Shield className="w-4 h-4 text-amber-700 shrink-0" />
              Confidential employee records &amp; compensation visible strictly to HR and System Administrators.
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">ID</th>
                    <th className="py-2.5 px-3">Name</th>
                    <th className="py-2.5 px-3">Department</th>
                    <th className="py-2.5 px-3">Designation</th>
                    <th className="py-2.5 px-3">Mobile</th>
                    <th className="py-2.5 px-3">Monthly Salary</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {state.employees.map((emp) => (
                    <tr key={emp.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono-tabular font-semibold text-slate-900">{emp.employeeCode}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">{emp.name}</td>
                      <td className="py-2.5 px-3 text-slate-600">{emp.department}</td>
                      <td className="py-2.5 px-3 text-slate-700">{emp.designation}</td>
                      <td className="py-2.5 px-3 font-mono-tabular text-slate-500">{emp.mobile}</td>
                      <td className="py-2.5 px-3 font-mono-tabular text-slate-800">
                        {emp.monthlySalaryConfidential ? `INR ${emp.monthlySalaryConfidential.toLocaleString()}` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-emerald-700 font-semibold">{emp.active ? 'Active' : 'Inactive'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SHIFTS & GEOFENCE POLICY */}
      {subTab === 'policy' && canManageMasters && (
        <div className="space-y-4">
          <div className="bg-sky-50 border border-sky-200 rounded-xl p-4 text-xs text-sky-950 space-y-1.5">
            <div className="font-bold text-sky-900">How to Change Site Geo-Location (Super Admin Only)</div>
            <ol className="list-decimal pl-5 space-y-0.5 text-[11px] text-sky-900/90">
              <li>
                Open Google Maps, right-click your exact project site gate, copy the coordinates (or the URL), and paste them into the box below — <strong>OR</strong> click <strong>Use Current GPS as Site Center</strong> while standing on site.
              </li>
              <li>
                Pick your allowed attendance radius (e.g., <span className="font-mono-tabular">300m</span> or <span className="font-mono-tabular">500m</span>) and GPS accuracy tolerance.
              </li>
              <li>
                Click <strong>Save Geofence Policy</strong>. Subcontractors are immediately verified against the new boundary when marking DLR attendance.
              </li>
            </ol>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Super Admin Geofence Boundary &amp; Deadlines
              </h3>
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    if (!navigator.geolocation) {
                      setGeoLocateMsg('Browser geolocation unavailable. Paste coordinates or a Google Maps link below instead.');
                      return;
                    }
                    setGeoLocateMsg('Reading current GPS...');
                    navigator.geolocation.getCurrentPosition(
                      (pos) => {
                        setGeoDraft((prev) => ({
                          ...prev,
                          centerLat: Number(pos.coords.latitude.toFixed(6)),
                          centerLng: Number(pos.coords.longitude.toFixed(6)),
                        }));
                        setGeoLocateMsg(
                          `Updated center from current GPS (${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}). Click "Save Geofence Policy" to apply.`
                        );
                      },
                      (err) =>
                        setGeoLocateMsg(
                          `GPS blocked or unavailable (${err.message}). Open the app in a full browser tab or paste a Google Maps link / "lat, lng" below.`
                        ),
                      { enableHighAccuracy: true, timeout: 10000 }
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold rounded-lg"
                >
                  <LocateFixed className="w-3.5 h-3.5" />
                  Use Current GPS as Site Center
                </button>
              )}
            </div>
            {!isSuperAdmin && (
              <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                View-only mode — only the Super Admin can modify site geofence coordinates, radius range, or GPS tolerance.
              </div>
            )}
            {isSuperAdmin && (
              <div className="space-y-1.5 bg-slate-50 border border-slate-200 rounded-lg p-3">
                <label htmlFor="geofence-paste-input" className="block text-[11px] font-semibold text-slate-700">
                  Paste Google Maps Link or Latitude, Longitude
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="geofence-paste-input"
                    type="text"
                    value={coordsPaste}
                    onChange={(e) => setCoordsPaste(e.target.value)}
                    placeholder="e.g. 12.971599, 79.961234 or https://maps.google.com/..."
                    className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg font-mono-tabular focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const parsed = parseCoordinatesInput(coordsPaste);
                      if (!parsed) {
                        setGeoLocateMsg(
                          'Could not find valid coordinates. Paste "lat, lng" (e.g. 12.9716, 79.9612) or a full Google Maps URL.'
                        );
                        return;
                      }
                      setGeoDraft((prev) => ({
                        ...prev,
                        centerLat: parsed.lat,
                        centerLng: parsed.lng,
                      }));
                      setCoordsPaste('');
                      setGeoLocateMsg(
                        `Applied coordinates (${parsed.lat}, ${parsed.lng}). Click "Save Geofence Policy" to activate.`
                      );
                    }}
                    className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                  >
                    Apply Coordinates
                  </button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Site Center Latitude</span>
                <input
                  type="number"
                  step="0.000001"
                  disabled={!isSuperAdmin}
                  value={geoDraft.centerLat}
                  onChange={(e) => setGeoDraft({ ...geoDraft, centerLat: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular disabled:bg-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Site Center Longitude</span>
                <input
                  type="number"
                  step="0.000001"
                  disabled={!isSuperAdmin}
                  value={geoDraft.centerLng}
                  onChange={(e) => setGeoDraft({ ...geoDraft, centerLng: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular disabled:bg-slate-100"
                />
              </label>
              <div className="space-y-1 col-span-2 sm:col-span-1">
                <label className="block text-slate-600 font-medium">Geofence Radius (m)</label>
                <input
                  type="number"
                  disabled={!isSuperAdmin}
                  value={geoDraft.radiusMeters}
                  onChange={(e) => setGeoDraft({ ...geoDraft, radiusMeters: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular disabled:bg-slate-100"
                />
                {isSuperAdmin && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {[150, 300, 500, 1000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setGeoDraft({ ...geoDraft, radiusMeters: preset })}
                        className={`px-2 py-0.5 rounded border text-[10px] font-mono-tabular font-semibold ${
                          geoDraft.radiusMeters === preset
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {preset}m
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <label className="space-y-1 col-span-2 sm:col-span-1">
                <span className="text-slate-600 font-medium">GPS Accuracy Tolerance (m)</span>
                <input
                  type="number"
                  disabled={!isSuperAdmin}
                  value={geoDraft.accuracyToleranceMeters}
                  onChange={(e) => setGeoDraft({ ...geoDraft, accuracyToleranceMeters: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular disabled:bg-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Morning Target Deadline</span>
                <input
                  type="time"
                  disabled={!isSuperAdmin}
                  value={geoDraft.morningDeadline}
                  onChange={(e) => setGeoDraft({ ...geoDraft, morningDeadline: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular disabled:bg-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Final Registration Deadline</span>
                <input
                  type="time"
                  disabled={!isSuperAdmin}
                  value={geoDraft.finalRegistrationDeadline}
                  onChange={(e) => setGeoDraft({ ...geoDraft, finalRegistrationDeadline: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular disabled:bg-slate-100"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Evening Roll-Call Target</span>
                <input
                  type="time"
                  disabled={!isSuperAdmin}
                  value={geoDraft.eveningDeadline}
                  onChange={(e) => setGeoDraft({ ...geoDraft, eveningDeadline: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-tabular disabled:bg-slate-100"
                />
              </label>
            </div>
            {geoLocateMsg && <p className="text-xs text-slate-600">{geoLocateMsg}</p>}
            <textarea
              rows={3}
              disabled={!isSuperAdmin}
              value={geoDraft.policyNotes}
              onChange={(e) => setGeoDraft({ ...geoDraft, policyNotes: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg disabled:bg-slate-100"
            />
            {isSuperAdmin && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateGeofence(geoDraft);
                    setPolicySavedMsg('Geofence boundary and policy saved.');
                    setTimeout(() => setPolicySavedMsg(''), 3000);
                  }}
                  className="px-4 py-2 bg-[#0b1220] text-white text-xs font-semibold rounded-lg"
                >
                  Save Geofence Policy
                </button>
                {policySavedMsg && <span className="text-xs text-emerald-700 font-medium">{policySavedMsg}</span>}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Configured Shift Schedules</h3>
            <div className="divide-y divide-slate-100">
              {state.shifts.map((s) => (
                <div key={s.id} className="py-3 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">{s.name}</div>
                    <div className="text-slate-500 mt-0.5 font-mono-tabular">
                      {s.startTime}–{s.endTime} · Break {s.breakMinutes}m · Grace {s.graceMinutes}m
                    </div>
                  </div>
                  <div className="text-right font-mono-tabular text-[11px]">
                    <div className="font-semibold text-slate-800">Max {s.maxHours}h</div>
                    {s.crossesMidnight && <div className="text-indigo-700">Midnight</div>}
                    {s.isRestDayRule && <div className="text-amber-700">Rest Day</div>}
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">
              Sunday policy, break deductions, overtime eligibility &amp; NMR rounding rules must be confirmed by EKK before payroll lock.
            </p>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}
