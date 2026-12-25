import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  PenLine,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { ALLOWED_BUILDINGS } from '../constants/buildings';
import type {
  SnagCategory,
  SnagItem,
  SnagSeverity,
  SnagStatus,
} from '../types/reports';

interface SnagHandoverViewProps {
  snags: SnagItem[];
  ownerId: string;
  isFirebaseConnected: boolean;
  onSaveSnag: (item: SnagItem) => Promise<void>;
  onDeleteSnag: (id: string) => Promise<void>;
}

const CORRIDORS = ['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C09'] as const;
const CATEGORIES: SnagCategory[] = ['Finishes', 'MEP', 'Doors', 'Grano', 'Facade', 'Civil'];
const SEVERITIES: SnagSeverity[] = ['Critical', 'Major', 'Minor'];
const STATUSES: SnagStatus[] = ['Open', 'Rectified', 'Contractor Signed', 'Client Closed'];

function statusTextClass(status: SnagStatus): string {
  switch (status) {
    case 'Client Closed':
      return 'text-emerald-700 font-semibold';
    case 'Contractor Signed':
      return 'text-blue-700 font-semibold';
    case 'Rectified':
      return 'text-amber-700 font-semibold';
    default:
      return 'text-red-700 font-semibold';
  }
}

function severityTextClass(severity: SnagSeverity): string {
  switch (severity) {
    case 'Critical':
      return 'text-red-700 font-semibold';
    case 'Major':
      return 'text-amber-700 font-medium';
    default:
      return 'text-slate-600 font-medium';
  }
}

export function SnagHandoverView({
  snags,
  ownerId,
  isFirebaseConnected,
  onSaveSnag,
  onDeleteSnag,
}: SnagHandoverViewProps) {
  const [zoneScope, setZoneScope] = useState<'CORRIDORS' | 'ALL'>('CORRIDORS');
  const [buildingFilter, setBuildingFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');

  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [signOffTarget, setSignOffTarget] = useState<SnagItem | null>(null);
  const [signerName, setSignerName] = useState<string>('');
  const [resolutionNotes, setResolutionNotes] = useState<string>('');
  const [nextStatus, setNextStatus] = useState<SnagStatus>('Contractor Signed');
  const [modalError, setModalError] = useState<string>('');

  // New snag form state
  const [newBuilding, setNewBuilding] = useState<string>('C02');
  const [newFloor, setNewFloor] = useState<string>('Level 2');
  const [newLocation, setNewLocation] = useState<string>('');
  const [newCategory, setNewCategory] = useState<SnagCategory>('Finishes');
  const [newSeverity, setNewSeverity] = useState<SnagSeverity>('Major');
  const [newTitle, setNewTitle] = useState<string>('');
  const [newDesc, setNewDesc] = useState<string>('');
  const [newSub, setNewSub] = useState<string>('');
  const [newTargetDate, setNewTargetDate] = useState<string>(
    new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)
  );
  const [newDprDate, setNewDprDate] = useState<string>(new Date().toISOString().slice(0, 10));

  const visibleZoneCodes = zoneScope === 'CORRIDORS' ? CORRIDORS : ALLOWED_BUILDINGS;

  const corridorStats = useMemo(() => {
    return visibleZoneCodes.map((code) => {
      const items = snags.filter((s) => s.building === code);
      const total = items.length;
      const signedOrClosed = items.filter(
        (s) => s.status === 'Contractor Signed' || s.status === 'Client Closed'
      ).length;
      const openCount = items.filter((s) => s.status === 'Open').length;
      const criticalOpen = items.filter(
        (s) => s.status !== 'Client Closed' && s.severity === 'Critical'
      ).length;
      const readinessPct = total > 0 ? Math.round((signedOrClosed / total) * 100) : 100;
      return { code, total, signedOrClosed, openCount, criticalOpen, readinessPct };
    });
  }, [snags, visibleZoneCodes]);

  const summaryStats = useMemo(() => {
    const open = snags.filter((s) => s.status === 'Open').length;
    const rectified = snags.filter((s) => s.status === 'Rectified').length;
    const signed = snags.filter((s) => s.status === 'Contractor Signed').length;
    const closed = snags.filter((s) => s.status === 'Client Closed').length;
    const pctSigned = snags.length > 0 ? Math.round(((signed + closed) / snags.length) * 100) : 100;
    return { total: snags.length, open, rectified, signed, closed, pctSigned };
  }, [snags]);

  const filteredSnags = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...snags]
      .filter((s) => {
        if (buildingFilter !== 'ALL' && s.building !== buildingFilter) return false;
        if (categoryFilter !== 'ALL' && s.category !== categoryFilter) return false;
        if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
        if (!q) return true;
        return (
          s.snagCode.toLowerCase().includes(q) ||
          s.title.toLowerCase().includes(q) ||
          s.location.toLowerCase().includes(q) ||
          s.subcontractor.toLowerCase().includes(q) ||
          s.building.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const order: Record<SnagStatus, number> = {
          Open: 0,
          Rectified: 1,
          'Contractor Signed': 2,
          'Client Closed': 3,
        };
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        return a.building.localeCompare(b.building);
      });
  }, [snags, buildingFilter, categoryFilter, statusFilter, search]);

  const openSignOffModal = (item: SnagItem) => {
    setSignOffTarget(item);
    setSignerName(item.signedOffBy || '');
    setResolutionNotes(item.resolutionNotes || '');
    setNextStatus(
      item.status === 'Open'
        ? 'Rectified'
        : item.status === 'Rectified'
        ? 'Contractor Signed'
        : 'Client Closed'
    );
    setModalError('');
  };

  const handleConfirmSignOff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signOffTarget) return;
    if (
      (nextStatus === 'Contractor Signed' || nextStatus === 'Client Closed') &&
      !signerName.trim()
    ) {
      setModalError('Enter the contractor or QA engineer name to record sign-off.');
      return;
    }

    const updated: SnagItem = {
      ...signOffTarget,
      status: nextStatus,
      signedOffBy:
        nextStatus === 'Open'
          ? ''
          : signerName.trim() || signOffTarget.signedOffBy,
      signedOffAt:
        nextStatus === 'Contractor Signed' || nextStatus === 'Client Closed'
          ? new Date().toISOString().slice(0, 10)
          : '',
      resolutionNotes: resolutionNotes.trim(),
      updatedAt: new Date().toISOString(),
    };
    await onSaveSnag(updated);
    setSignOffTarget(null);
  };

  const handleAddSnag = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError('');
    if (!newTitle.trim() || !newLocation.trim() || !newSub.trim()) {
      setModalError('Location, title, and assigned contractor are required.');
      return;
    }

    const countInBuilding = snags.filter((s) => s.building === newBuilding).length + 1;
    const nowIso = new Date().toISOString();
    const item: SnagItem = {
      id: `snag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      snagCode: `SN-${newBuilding}-${String(countInBuilding).padStart(2, '0')}`,
      building: newBuilding,
      floorLevel: newFloor.trim() || 'Level 1',
      location: newLocation.trim(),
      category: newCategory,
      severity: newSeverity,
      status: 'Open',
      title: newTitle.trim(),
      description: newDesc.trim(),
      subcontractor: newSub.trim(),
      targetDate: newTargetDate,
      linkedDprDate: newDprDate,
      signedOffBy: '',
      signedOffAt: '',
      resolutionNotes: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await onSaveSnag(item);
    setShowAddModal(false);
    setNewTitle('');
    setNewDesc('');
    setNewLocation('');
    setNewSub('');
  };

  const handleExportSnagsExcel = () => {
    const rows = filteredSnags.map((s) => ({
      'Snag ID': s.snagCode,
      'Building / Corridor': s.building,
      Floor: s.floorLevel,
      Location: s.location,
      Category: s.category,
      Severity: s.severity,
      Status: s.status,
      Issue: s.title,
      Description: s.description,
      'Contractor (PRW)': s.subcontractor,
      'Target Date': s.targetDate,
      'Linked DPR Date': s.linkedDprDate,
      'Signed Off By': s.signedOffBy,
      'Sign-Off Date': s.signedOffAt,
      'Resolution Notes': s.resolutionNotes,
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Message: 'No snags matched filters' }]);
    XLSX.utils.book_append_sheet(wb, ws, 'Snag_Handover');
    XLSX.writeFile(wb, `SiteLedger_Snag_Handover_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-6" data-testid="snag-handover-view">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h2
            className="text-xl font-semibold text-slate-900 tracking-tight"
            style={{ textWrap: 'balance' }}
          >
            Snag Handover &amp; Punch List
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            Room and corridor handover register (C01–C09 finishes, MEP, doors, grano) with contractor sign-off tracking.
            {isFirebaseConnected && ' Synced live with Firestore.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportSnagsExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            Export Snags
          </button>
          <button
            type="button"
            onClick={() => {
              setModalError('');
              setShowAddModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Log Snag
          </button>
        </div>
      </div>

      {/* 4-Column Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Handover Sign-Off Rate</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono-tabular text-slate-900">
              {summaryStats.pctSigned}%
            </span>
            <span className="text-xs font-mono-tabular text-slate-500">
              {summaryStats.signed + summaryStats.closed}/{summaryStats.total}
            </span>
          </div>
          <div className="mt-2.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 rounded-full transition-all duration-200"
              style={{ width: `${summaryStats.pctSigned}%` }}
            />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Open Punch Items</div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-red-700">
            {summaryStats.open}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Awaiting site rectification</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Rectified · Pending Sign</div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-amber-700">
            {summaryStats.rectified}
          </div>
          <div className="mt-1.5 text-xs text-slate-500">Ready for contractor check</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Signed / Client Closed</div>
          <div className="mt-2 text-2xl font-bold font-mono-tabular text-emerald-700">
            {summaryStats.signed + summaryStats.closed}
          </div>
          <div className="mt-1.5 text-xs font-mono-tabular text-slate-500">
            {summaryStats.signed} contractor · {summaryStats.closed} closed
          </div>
        </div>
      </div>

      {/* Corridor C01–C09 Handover Readiness Matrix */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {zoneScope === 'CORRIDORS'
                ? 'Corridor C01–C09 Handover Readiness'
                : 'All Buildings & Corridors Readiness'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Select any corridor or building tile to filter the punch list below.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setZoneScope('CORRIDORS')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                zoneScope === 'CORRIDORS'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Corridors C01–C09
            </button>
            <button
              type="button"
              onClick={() => setZoneScope('ALL')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                zoneScope === 'ALL'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Zones (14)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2">
          {corridorStats.map((stat) => {
            const active = buildingFilter === stat.code;
            const ready = stat.openCount === 0 && stat.total > 0 && stat.readinessPct === 100;
            return (
              <button
                key={stat.code}
                type="button"
                onClick={() => setBuildingFilter(active ? 'ALL' : stat.code)}
                className={`p-2.5 rounded-lg border text-left transition-colors ${
                  active
                    ? 'border-blue-700 bg-blue-50'
                    : 'border-slate-200 hover:border-slate-300 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-mono-tabular font-bold text-slate-900">
                    {stat.code}
                  </span>
                  <span
                    className={`text-[11px] font-mono-tabular font-semibold ${
                      ready
                        ? 'text-emerald-700'
                        : stat.criticalOpen > 0
                        ? 'text-red-700'
                        : 'text-slate-600'
                    }`}
                  >
                    {stat.total > 0 ? `${stat.readinessPct}%` : '—'}
                  </span>
                </div>
                <div className="mt-1.5 h-1 w-full bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      ready
                        ? 'bg-emerald-600'
                        : stat.criticalOpen > 0
                        ? 'bg-red-600'
                        : 'bg-blue-700'
                    }`}
                    style={{ width: `${stat.total > 0 ? stat.readinessPct : 0}%` }}
                  />
                </div>
                <div className="mt-1.5 text-[10px] font-mono-tabular text-slate-500 truncate">
                  {stat.total === 0
                    ? 'No snags'
                    : `${stat.openCount} open · ${stat.signedOrClosed}/${stat.total}`}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setCategoryFilter('ALL')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                categoryFilter === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Trades
            </button>
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  categoryFilter === cat ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter snags by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="ALL">All Statuses</option>
            {STATUSES.map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>

          {buildingFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setBuildingFilter('ALL')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 whitespace-nowrap"
            >
              Zone: {buildingFilter}
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search snag ID, door, PRW..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      {/* Punch List Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                <th className="py-2.5 px-3 whitespace-nowrap">Snag ID</th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">Zone &amp; Location</th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">Trade</th>
                <th className="py-2.5 px-2.5 min-w-[160px] max-w-[240px]">Issue &amp; Resolution</th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">Severity</th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">Contractor</th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">Due</th>
                <th className="py-2.5 px-2.5 whitespace-nowrap">Status</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredSnags.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    <ClipboardCheck className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                    No handover snags match your current filters.
                  </td>
                </tr>
              ) : (
                filteredSnags.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70 transition-colors align-top">
                    <td className="py-3 px-3 font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                      {item.snagCode}
                    </td>
                    <td className="py-3 px-2.5 whitespace-nowrap">
                      <div className="font-mono-tabular font-semibold text-slate-900">
                        {item.building} · {item.floorLevel}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 max-w-[140px] truncate" title={item.location}>
                        {item.location}
                      </div>
                    </td>
                    <td className="py-3 px-2.5 text-slate-700 whitespace-nowrap">{item.category}</td>
                    <td className="py-3 px-2.5 max-w-[230px]">
                      <div className="font-medium text-slate-900 leading-snug">{item.title}</div>
                      {item.resolutionNotes ? (
                        <div className="text-[11px] text-emerald-700 mt-0.5 line-clamp-1">
                          Resolved: {item.resolutionNotes}
                        </div>
                      ) : item.description ? (
                        <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
                          {item.description}
                        </div>
                      ) : null}
                    </td>
                    <td className={`py-3 px-2.5 whitespace-nowrap ${severityTextClass(item.severity)}`}>
                      {item.severity}
                    </td>
                    <td className="py-3 px-2.5 text-slate-700 max-w-[140px] truncate" title={item.subcontractor}>
                      {item.subcontractor}
                    </td>
                    <td className="py-3 px-2.5 font-mono-tabular text-[11px] text-slate-600 whitespace-nowrap">
                      {item.targetDate.slice(5)}
                    </td>
                    <td className="py-3 px-2.5 whitespace-nowrap">
                      <div className={statusTextClass(item.status)}>{item.status}</div>
                      {item.signedOffBy && (
                        <div className="text-[10px] text-slate-500 mt-0.5 max-w-[125px] truncate" title={`${item.signedOffBy} · ${item.signedOffAt}`}>
                          {item.signedOffBy}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openSignOffModal(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-[11px] font-medium rounded-md transition-colors"
                        >
                          {item.status === 'Client Closed' ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <PenLine className="w-3 h-3 text-slate-500" />
                          )}
                          {item.status === 'Client Closed' ? 'View' : 'Update'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete snag ${item.snagCode}`}
                          onClick={() => void onDeleteSnag(item.id)}
                          className="p-1 text-slate-400 hover:text-red-700 rounded-md transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Sign-Off / Status Modal */}
      {signOffTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Update snag status and contractor sign-off"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <div className="text-xs font-mono-tabular text-slate-500">
                  {signOffTarget.snagCode} · {signOffTarget.building} · {signOffTarget.location}
                </div>
                <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                  {signOffTarget.title}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close sign-off dialog"
                onClick={() => setSignOffTarget(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmSignOff} className="p-5 space-y-4">
              {modalError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {modalError}
                </div>
              )}

              <p className="text-xs text-slate-600 leading-relaxed">
                {signOffTarget.description || 'No additional inspection notes recorded.'}
              </p>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Handover Stage
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setNextStatus(st)}
                      className={`px-2 py-2 text-[11px] font-medium rounded-lg border transition-colors ${
                        nextStatus === st
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Sign-Off Name (Contractor / QA Engineer)
                </label>
                <input
                  type="text"
                  value={signerName}
                  onChange={(e) => setSignerName(e.target.value)}
                  placeholder="e.g., S. Rao (Deccan Grano) or K. Nair (QA/QC)"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Rectification / Sign-Off Notes
                </label>
                <textarea
                  rows={3}
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  placeholder="Record corrective action taken, materials used, or walkthrough approval..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSignOffTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Save Sign-Off Status
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Snag Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Log new handover snag"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white z-10">
              <h3 className="text-base font-semibold text-slate-900">Log Handover Snag</h3>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddSnag} className="p-5 space-y-4">
              {modalError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Zone</label>
                  <select
                    value={newBuilding}
                    onChange={(e) => setNewBuilding(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                  >
                    {ALLOWED_BUILDINGS.map((b) => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Floor Level</label>
                  <input
                    type="text"
                    value={newFloor}
                    onChange={(e) => setNewFloor(e.target.value)}
                    placeholder="Level 2"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as SnagCategory)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Room / Door / Bay Location
                  </label>
                  <input
                    type="text"
                    required
                    value={newLocation}
                    onChange={(e) => setNewLocation(e.target.value)}
                    placeholder="e.g., Corridor C02 · Door FD-04"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Severity</label>
                  <select
                    value={newSeverity}
                    onChange={(e) => setNewSeverity(e.target.value as SnagSeverity)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  >
                    {SEVERITIES.map((sv) => (
                      <option key={sv} value={sv}>{sv}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Snag Summary</label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g., Fire door frame sealant gap at top hinge"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Inspection Details</label>
                <textarea
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Exact defect observation and rectification spec..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Contractor (PRW)
                  </label>
                  <input
                    type="text"
                    required
                    value={newSub}
                    onChange={(e) => setNewSub(e.target.value)}
                    placeholder="Horizon MEP Systems"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Target Date</label>
                  <input
                    type="date"
                    value={newTargetDate}
                    onChange={(e) => setNewTargetDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Linked DPR Date</label>
                  <input
                    type="date"
                    value={newDprDate}
                    onChange={(e) => setNewDprDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Add to Punch List
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
