import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  Camera,
  CheckCircle2,
  ClipboardList,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import type {
  AttendanceWorkspaceState,
  UserSessionProfile,
} from '../types/attendance';
import type { RabBill } from '../types/rab';
import type { NavTab } from '../types/reports';

export interface RoleChecklistItem {
  id: string;
  label: string;
  count: number;
  tone: 'amber' | 'red' | 'blue' | 'emerald';
  actionLabel: string;
  targetTab: NavTab;
  hint?: string;
}

interface RoleChecklistPanelProps {
  session: UserSessionProfile;
  state: AttendanceWorkspaceState;
  rabBills: RabBill[];
  selectedDate: string;
  conflictCount: number;
  onNavigateTab: (tab: NavTab) => void;
  onOpenConflicts?: () => void;
}

export function buildRoleChecklistItems(params: {
  session: UserSessionProfile;
  state: AttendanceWorkspaceState;
  rabBills: RabBill[];
  selectedDate: string;
  conflictCount: number;
}): RoleChecklistItem[] {
  const { session, state, rabBills, selectedDate, conflictCount } = params;
  const todaysDlrs = state.dlrSubmissions.filter((d) => d.attendanceDate === selectedDate);
  const items: RoleChecklistItem[] = [];

  if (conflictCount > 0) {
    items.push({
      id: 'offline_conflicts',
      label: 'Offline sync conflict(s) need review',
      count: conflictCount,
      tone: 'red',
      actionLabel: 'Resolve Now',
      targetTab: 'dlr',
      hint: 'Duplicate grid or server mismatch paused sync',
    });
  }

  if (session.role === 'Subcontractor') {
    const myId = session.contractorId ?? '';
    const mine = todaysDlrs.filter((d) => !myId || d.contractorId === myId);
    const hasMorning = mine.some((d) => d.session === 'Morning');
    const hasEvening = mine.some((d) => d.session === 'Evening');
    const returned = mine.filter((d) => d.status === 'Returned').length;

    if (!hasMorning) {
      items.push({
        id: 'sub_morning',
        label: 'Morning group photo not submitted yet',
        count: 1,
        tone: 'amber',
        actionLabel: 'Mark Morning',
        targetTab: 'dlr',
      });
    }
    if (hasMorning && !hasEvening) {
      items.push({
        id: 'sub_evening',
        label: 'Evening out-time photo pending',
        count: 1,
        tone: 'blue',
        actionLabel: 'Mark Evening',
        targetTab: 'dlr',
      });
    }
    if (returned > 0) {
      items.push({
        id: 'sub_returned',
        label: 'Returned attendance needs correction',
        count: returned,
        tone: 'red',
        actionLabel: 'Fix Now',
        targetTab: 'dlr',
      });
    }
    return items;
  }

  if (session.role === 'Site Engineer' || session.role === 'Foreman') {
    const awaitingVerify = todaysDlrs.filter(
      (d) => d.status === 'Submitted' || d.status === 'Returned'
    ).length;
    const missingWork = todaysDlrs.filter(
      (d) => d.session === 'Evening' && !d.workSummary && !d.workActivity
    ).length;
    const morningNoEvening = (() => {
      const mSet = new Set(
        todaysDlrs.filter((d) => d.session === 'Morning').map((d) => `${d.building}::${d.contractorId}`)
      );
      const eSet = new Set(
        todaysDlrs.filter((d) => d.session === 'Evening').map((d) => `${d.building}::${d.contractorId}`)
      );
      let c = 0;
      for (const key of mSet) {
        if (!eSet.has(key)) c++;
      }
      return c;
    })();

    if (awaitingVerify > 0) {
      items.push({
        id: 'eng_verify',
        label: 'Submissions awaiting your verification',
        count: awaitingVerify,
        tone: 'amber',
        actionLabel: 'Verify DLR',
        targetTab: 'dlr',
      });
    }
    if (missingWork > 0) {
      items.push({
        id: 'eng_work',
        label: 'Evening out-time photos missing work log',
        count: missingWork,
        tone: 'blue',
        actionLabel: 'Add Work',
        targetTab: 'dlr',
      });
    }
    if (morningNoEvening > 0) {
      items.push({
        id: 'eng_evening_gap',
        label: 'Morning crews missing evening out-time photo',
        count: morningNoEvening,
        tone: 'amber',
        actionLabel: 'Check Crews',
        targetTab: 'dlr',
      });
    }
    return items;
  }

  if (session.role === 'HR') {
    const pendingHr = state.dlrSubmissions.filter((d) => d.status === 'Verified').length;
    const pendingExits = state.earlyExits.filter((e) => e.approvalStatus === 'Pending').length;
    if (pendingHr > 0) {
      items.push({
        id: 'hr_approve',
        label: 'Verified DLRs awaiting HR approval',
        count: pendingHr,
        tone: 'amber',
        actionLabel: 'Review',
        targetTab: 'hr-nmr',
      });
    }
    if (pendingExits > 0) {
      items.push({
        id: 'hr_exits',
        label: 'Early exit logs pending review',
        count: pendingExits,
        tone: 'blue',
        actionLabel: 'Check Exits',
        targetTab: 'dlr',
      });
    }
    return items;
  }

  if (session.role === 'Billing Engineer' || session.role === 'QS') {
    const billedDlrIds = new Set(
      rabBills.flatMap((b) => b.lineItems.flatMap((it) => it.linkedDlrIds ?? []))
    );
    const unbilledApproved = state.dlrSubmissions.filter(
      (d) => d.status === 'HR Approved' && !billedDlrIds.has(d.id)
    ).length;
    const draftBills = rabBills.filter((b) => b.status === 'Draft').length;
    if (unbilledApproved > 0) {
      items.push({
        id: 'bill_ready',
        label: 'HR-approved DLRs ready for one-click billing',
        count: unbilledApproved,
        tone: 'emerald',
        actionLabel: 'Generate Bill',
        targetTab: 'rab',
      });
    }
    if (draftBills > 0) {
      items.push({
        id: 'bill_drafts',
        label: 'Draft subcontractor bills pending sign-off',
        count: draftBills,
        tone: 'amber',
        actionLabel: 'Open Bills',
        targetTab: 'rab',
      });
    }
    return items;
  }

  // Super Admin / PM / Management / Planning
  const awaitingVerify = todaysDlrs.filter(
    (d) => d.status === 'Submitted' || d.status === 'Returned'
  ).length;
  const awaitingHr = state.dlrSubmissions.filter((d) => d.status === 'Verified').length;
  const billedDlrIds = new Set(
    rabBills.flatMap((b) => b.lineItems.flatMap((it) => it.linkedDlrIds ?? []))
  );
  const unbilledApproved = state.dlrSubmissions.filter(
    (d) => d.status === 'HR Approved' && !billedDlrIds.has(d.id)
  ).length;

  if (awaitingVerify > 0) {
    items.push({
      id: 'adm_verify',
      label: 'Today’s DLRs awaiting site verification',
      count: awaitingVerify,
      tone: 'amber',
      actionLabel: 'Open DLR',
      targetTab: 'dlr',
    });
  }
  if (awaitingHr > 0) {
    items.push({
      id: 'adm_hr',
      label: 'Verified DLRs awaiting HR approval',
      count: awaitingHr,
      tone: 'blue',
      actionLabel: 'Approve',
      targetTab: 'hr-nmr',
    });
  }
  if (unbilledApproved > 0) {
    items.push({
      id: 'adm_bill',
      label: 'HR-approved DLRs ready to bill',
      count: unbilledApproved,
      tone: 'emerald',
      actionLabel: 'Bill Now',
      targetTab: 'rab',
    });
  }
  return items;
}

const TONE_CLASSES: Record<RoleChecklistItem['tone'], string> = {
  amber: 'border-amber-200 bg-amber-50/70 text-amber-950',
  red: 'border-red-200 bg-red-50/80 text-red-950',
  blue: 'border-sky-200 bg-sky-50/70 text-sky-950',
  emerald: 'border-emerald-200 bg-emerald-50/70 text-emerald-950',
};

const TONE_BADGE: Record<RoleChecklistItem['tone'], string> = {
  amber: 'bg-amber-600 text-white',
  red: 'bg-[#c81e1e] text-white',
  blue: 'bg-sky-700 text-white',
  emerald: 'bg-emerald-700 text-white',
};

function getItemIcon(id: string) {
  if (id.includes('conflict') || id.includes('returned')) return AlertTriangle;
  if (id.includes('photo') || id.includes('morning') || id.includes('evening')) return Camera;
  if (id.includes('bill')) return Calculator;
  if (id.includes('hr')) return ShieldCheck;
  return UserCheck;
}

export function RoleChecklistPanel({
  session,
  state,
  rabBills,
  selectedDate,
  conflictCount,
  onNavigateTab,
  onOpenConflicts,
}: RoleChecklistPanelProps) {
  const items = buildRoleChecklistItems({
    session,
    state,
    rabBills,
    selectedDate,
    conflictCount,
  });

  if (items.length === 0) {
    return (
      <div className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-xs text-emerald-900">
        <div className="flex items-center gap-2 font-semibold">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>All caught up for {selectedDate} ({session.role}) — no pending items.</span>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Today's Pending Checklist"
      className="mb-5 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3 print:hidden"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
          <ClipboardList className="w-4 h-4 text-[#c81e1e]" />
          <span>Today&apos;s Focus Checklist · {session.role}</span>
        </div>
        <span className="text-[11px] font-mono-tabular font-semibold text-slate-500">
          {items.length} pending task(s)
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {items.map((item) => {
          const Icon = getItemIcon(item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'offline_conflicts' && onOpenConflicts) {
                  onOpenConflicts();
                } else {
                  onNavigateTab(item.targetTab);
                }
              }}
              className={`group text-left rounded-lg border px-3.5 py-3 flex items-center justify-between gap-3 transition-colors hover:brightness-[0.98] ${TONE_CLASSES[item.tone]}`}
            >
              <div className="min-w-0 flex items-start gap-2.5">
                <span
                  className={`inline-flex items-center justify-center min-w-[24px] h-6 px-1.5 rounded-md text-xs font-mono-tabular font-bold shrink-0 ${TONE_BADGE[item.tone]}`}
                >
                  {item.count}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold leading-snug">{item.label}</div>
                  {item.hint && (
                    <div className="text-[10px] opacity-80 truncate mt-0.5">{item.hint}</div>
                  )}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold whitespace-nowrap shrink-0 opacity-90 group-hover:translate-x-0.5 transition-transform">
                <Icon className="w-3.5 h-3.5 hidden sm:inline" />
                {item.actionLabel}
                <ArrowRight className="w-3 h-3" />
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
