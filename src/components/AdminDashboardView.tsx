import { useEffect, useState } from 'react';
import {
  ShieldCheck,
  RefreshCw,
  AlertTriangle,
  Eye,
  Trash2,
  UserCheck,
  UserX,
  LogOut,
  ArrowLeft,
  X,
  MessageSquare,
  Edit3,
  Settings,
  KeyRound,
  HeartHandshake,
  Sparkles,
  CheckCircle2,
  Activity,
} from 'lucide-react';
import { apiRequest, setMemoryAuthToken } from '../lib/api';
import { AdminStats, PaymentTransaction, UserAccount } from '../types/ttu';
import { Avatar } from './Avatar';
import { TtuHeartLogo } from './LaunchScreen';
import { PWAInstallButton } from './PWAInstallButton';

interface AdminDashboardViewProps {
  currentUser: UserAccount | null;
  isAuthenticatedAdmin: boolean;
  onAdminAuthenticated: (payload: any) => void;
  onSignOut: () => void;
  onBackToStudentApp: () => void;
}

type AdminTab =
  | 'overview'
  | 'students'
  | 'verifications'
  | 'social'
  | 'matches'
  | 'reports'
  | 'payments'
  | 'settings'
  | 'audit';

export function AdminDashboardView({
  currentUser,
  isAuthenticatedAdmin,
  onAdminAuthenticated,
  onSignOut,
  onBackToStudentApp,
}: AdminDashboardViewProps) {
  const [portalStatus, setPortalStatus] = useState<{
    hasAnyAdmin: boolean;
    requiresEnvPasscode: boolean;
  } | null>(null);

  // Separate Admin Auth State
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [email, setEmail] = useState('');
  const [setupFullName, setSetupFullName] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [tab, setTab] = useState<AdminTab>('overview');

  const [stats, setStats] = useState<AdminStats | null>(null);
  const [students, setStudents] = useState<any[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentStatusFilter, setStudentStatusFilter] = useState<
    'all' | 'active' | 'verified' | 'pending' | 'suspended'
  >('all');
  const [verifications, setVerifications] = useState<any[]>([]);
  const [verificationNoteById, setVerificationNoteById] = useState<Record<number, string>>({});
  const [reports, setReports] = useState<any[]>([]);
  const [payments, setPayments] = useState<{
    transactions: PaymentTransaction[];
    entitlements: any[];
    ipnEvents: any[];
  }>({ transactions: [], entitlements: [], ipnEvents: [] });
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [systemEvents, setSystemEvents] = useState<any[]>([]);
  const [auditSubTab, setAuditSubTab] = useState<'audit' | 'system'>('audit');

  // Social moderation & matches monitoring
  const [socialData, setSocialData] = useState<{ stories: any[]; posts: any[] }>({
    stories: [],
    posts: [],
  });
  const [socialReasonByKey, setSocialReasonByKey] = useState<Record<string, string>>({});
  const [matchesData, setMatchesData] = useState<{
    matches: any[];
    storedMediaCount: number;
  }>({ matches: [], storedMediaCount: 0 });

  // Platform settings
  const [platformSettings, setPlatformSettings] = useState({
    autoApproveCompleteRegistrations: true,
    discoveryEnabled: true,
    freeMessagesPerStudent: 5,
    unlockFeeKes: 20,
    maxProfilePhotos: 5,
    maintenanceBanner: '',
  });
  const [savingSettings, setSavingSettings] = useState(false);

  // Admin password change
  const [currentAdminPassword, setCurrentAdminPassword] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  // Student Detail Inspector Modal
  const [inspectedStudent, setInspectedStudent] = useState<{
    student: any;
    profile: any;
    photos: string[];
    verification: any;
    payments: any[];
    reports: any[];
  } | null>(null);
  const [moderationReason, setModerationReason] = useState('');
  const [confirmPermanentDeleteId, setConfirmPermanentDeleteId] = useState<number | null>(null);

  // Admin Inline Profile Editor inside Student Modal
  const [editingStudentProfile, setEditingStudentProfile] = useState(false);
  const [editProfileForm, setEditProfileForm] = useState({
    displayName: '',
    bio: '',
    course: '',
    location: '',
    yearOfStudy: '1',
    isDiscoverable: true,
    reason: '',
  });
  const [savingStudentEdit, setSavingStudentEdit] = useState(false);

  // Report Evidence Modal / State
  const [reportNoteById, setReportNoteById] = useState<Record<number, string>>({});

  async function loadPortalStatus() {
    try {
      const res = await apiRequest<{
        hasAnyAdmin: boolean;
        requiresEnvPasscode: boolean;
      }>('/api/admin/portal-status');
      setPortalStatus(res);
    } catch (err: any) {
      setError(err.message || 'Unable to inspect administrator portal status.');
    }
  }

  async function loadAdminData() {
    setError(null);
    try {
      const [s, v, u, r, p, a, sys, soc, mat, cfg] = await Promise.all([
        apiRequest<{ stats: AdminStats }>('/api/admin/stats'),
        apiRequest<{ verifications: any[] }>('/api/admin/verifications'),
        apiRequest<{ users: any[] }>('/api/admin/users'),
        apiRequest<{ reports: any[] }>('/api/admin/reports'),
        apiRequest<{
          transactions: PaymentTransaction[];
          entitlements: any[];
          ipnEvents: any[];
        }>('/api/admin/payments'),
        apiRequest<{ logs: any[] }>('/api/admin/audit-logs'),
        apiRequest<{ events: any[] }>('/api/admin/system-logs'),
        apiRequest<{ stories: any[]; posts: any[] }>('/api/admin/social'),
        apiRequest<{ matches: any[]; storedMediaCount: number }>('/api/admin/matches'),
        apiRequest<{ settings: any }>('/api/admin/settings'),
      ]);
      setStats(s.stats);
      setVerifications(v.verifications);
      setStudents(u.users);
      setReports(r.reports);
      setPayments(p);
      setAuditLogs(a.logs);
      setSystemEvents(sys.events);
      setSocialData(soc);
      setMatchesData(mat);
      if (cfg.settings) {
        setPlatformSettings({
          autoApproveCompleteRegistrations: Boolean(cfg.settings.autoApproveCompleteRegistrations),
          discoveryEnabled: Boolean(cfg.settings.discoveryEnabled),
          freeMessagesPerStudent: Number(cfg.settings.freeMessagesPerStudent ?? 5),
          unlockFeeKes: Number(cfg.settings.unlockFeeKes ?? 20),
          maxProfilePhotos: Number(cfg.settings.maxProfilePhotos ?? 5),
          maintenanceBanner: String(cfg.settings.maintenanceBanner || ''),
        });
      }
    } catch (err: any) {
      setError(err.message || 'Unable to load administrator data.');
    }
  }

  useEffect(() => {
    loadPortalStatus();
  }, []);

  useEffect(() => {
    if (isAuthenticatedAdmin) {
      loadAdminData();
    }
  }, [isAuthenticatedAdmin]);

  async function handleAdminLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setAuthLoading(true);
    try {
      const res = await apiRequest<any>('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
          ...(adminPasscode.trim() ? { adminPasscode: adminPasscode.trim() } : {}),
        }),
      });
      setMemoryAuthToken(res.token);
      setPassword('');
      onAdminAuthenticated(res);
    } catch (err: any) {
      setError(err.message || 'Administrator sign in failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleInitialAdminSetup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setAuthLoading(true);
    try {
      const res = await apiRequest<any>('/api/admin/setup-initial', {
        method: 'POST',
        body: JSON.stringify({
          fullName: setupFullName,
          email,
          password,
          adminPasscode,
        }),
      });
      setMemoryAuthToken(res.token);
      onAdminAuthenticated(res);
      await loadPortalStatus();
    } catch (err: any) {
      setError(err.message || 'Initial administrator setup failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function inspectStudent(userId: number) {
    setError(null);
    setModerationReason('');
    setConfirmPermanentDeleteId(null);
    setEditingStudentProfile(false);
    try {
      const res = await apiRequest<any>(`/api/admin/students/${userId}`);
      setInspectedStudent(res);
      if (res.profile) {
        setEditProfileForm({
          displayName: res.profile.displayName || '',
          bio: res.profile.bio || '',
          course: res.profile.course || '',
          location: res.profile.location || '',
          yearOfStudy: String(res.profile.yearOfStudy || 1),
          isDiscoverable: Boolean(res.profile.isDiscoverable),
          reason: '',
        });
      }
    } catch (err: any) {
      setError(err.message || 'Unable to load full student details.');
    }
  }

  async function saveStudentProfileEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!inspectedStudent) return;
    if (editProfileForm.reason.trim().length < 3) {
      setError('Please enter a moderation reason (min 3 characters) for editing this profile.');
      return;
    }
    setError(null);
    setSavingStudentEdit(true);
    try {
      await apiRequest(`/api/admin/users/${inspectedStudent.student.id}/profile`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: editProfileForm.displayName.trim(),
          bio: editProfileForm.bio.trim(),
          course: editProfileForm.course.trim(),
          location: editProfileForm.location.trim(),
          yearOfStudy: Number(editProfileForm.yearOfStudy),
          isDiscoverable: editProfileForm.isDiscoverable,
          reason: editProfileForm.reason.trim(),
        }),
      });
      setInfo('Student profile content updated and recorded in audit logs.');
      setEditingStudentProfile(false);
      await inspectStudent(inspectedStudent.student.id);
      await loadAdminData();
    } catch (err: any) {
      setError(err.message || 'Unable to save student profile edit.');
    } finally {
      setSavingStudentEdit(false);
    }
  }

  async function moderateUser(
    userId: number,
    action: 'suspend' | 'reinstate' | 'remove_profile',
    customReason?: string
  ) {
    const reasonToUse = (customReason ?? moderationReason).trim();
    if (reasonToUse.length < 3) {
      setError('Please enter a clear moderation reason (at least 3 characters) before taking action.');
      return;
    }
    setError(null);
    try {
      await apiRequest(`/api/admin/users/${userId}/status`, {
        method: 'POST',
        body: JSON.stringify({ action, reason: reasonToUse }),
      });
      setInfo(`Moderation action "${action}" recorded.`);
      setModerationReason('');
      await loadAdminData();
      if (inspectedStudent?.student.id === userId) {
        await inspectStudent(userId);
      }
    } catch (err: any) {
      setError(err.message || 'Moderation action failed.');
    }
  }

  async function permanentlyRemoveAccount(userId: number, customReason?: string) {
    const reasonToUse = (customReason ?? moderationReason).trim();
    if (reasonToUse.length < 3) {
      setError('Please record a mandatory reason (at least 3 characters) before removing an account.');
      return;
    }
    setError(null);
    try {
      await apiRequest(`/api/admin/users/${userId}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: reasonToUse }),
      });
      setInfo(`Account #${userId} permanently removed and recorded in audit trail.`);
      setInspectedStudent(null);
      setConfirmPermanentDeleteId(null);
      setModerationReason('');
      await loadAdminData();
    } catch (err: any) {
      setError(err.message || 'Unable to permanently delete account.');
    }
  }

  async function removeStudentPhoto(userId: number, photoIndex: number) {
    const reasonToUse = moderationReason.trim() || 'Inappropriate or policy-violating photograph';
    setError(null);
    try {
      await apiRequest(`/api/admin/users/${userId}/remove-photo`, {
        method: 'POST',
        body: JSON.stringify({ photoIndex, reason: reasonToUse }),
      });
      setInfo('Photograph removed and student notified.');
      await inspectStudent(userId);
      await loadAdminData();
    } catch (err: any) {
      setError(err.message || 'Unable to remove photograph.');
    }
  }

  async function reviewVerification(userId: number, decision: 'approved' | 'rejected') {
    const custom = (verificationNoteById[userId] || '').trim();
    const notes =
      custom.length >= 3
        ? custom
        : decision === 'rejected'
          ? 'Affiliation details could not be verified by moderation.'
          : 'Approved after administrator verification review.';
    setError(null);
    try {
      await apiRequest(`/api/admin/verifications/${userId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, notes }),
      });
      setInfo(`Student registration ${decision}.`);
      await loadAdminData();
      if (inspectedStudent?.student.id === userId) {
        await inspectStudent(userId);
      }
    } catch (err: any) {
      setError(err.message || 'Verification review failed.');
    }
  }

  async function removeSocialItem(kind: 'story' | 'post', id: number) {
    const key = `${kind}_${id}`;
    const reason = (socialReasonByKey[key] || '').trim() || 'Removed by TTU Connect moderation.';
    setError(null);
    try {
      await apiRequest(
        kind === 'story' ? `/api/admin/social/stories/${id}` : `/api/admin/social/posts/${id}`,
        {
          method: 'DELETE',
          body: JSON.stringify({ reason }),
        }
      );
      setInfo(`${kind === 'story' ? 'Story' : 'Post'} #${id} removed and author notified.`);
      await loadAdminData();
    } catch (err: any) {
      setError(err.message || `Unable to remove ${kind}.`);
    }
  }

  async function resolveReport(
    reportId: number,
    nextStatus: 'resolved_action_taken' | 'dismissed',
    options: { suspendReportedUser?: boolean; deleteReportedUser?: boolean }
  ) {
    const notes =
      (reportNoteById[reportId] || '').trim() ||
      (options.deleteReportedUser
        ? 'Account permanently removed after moderation evidence review.'
        : options.suspendReportedUser
          ? 'Account suspended after moderation evidence review.'
          : 'Report reviewed and dismissed.');
    setError(null);
    try {
      await apiRequest(`/api/admin/reports/${reportId}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          status: nextStatus,
          resolutionNotes: notes,
          suspendReportedUser: Boolean(options.suspendReportedUser),
          deleteReportedUser: Boolean(options.deleteReportedUser),
        }),
      });
      setInfo(`Report #${reportId} updated and logged in audit trail.`);
      await loadAdminData();
    } catch (err: any) {
      setError(err.message || 'Unable to resolve report.');
    }
  }

  async function processRefund(txId: number) {
    try {
      await apiRequest(`/api/admin/payments/${txId}/refund`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Administrator approved refund upon review.' }),
      });
      setInfo('Authorized refund recorded.');
      await loadAdminData();
    } catch (err: any) {
      setError(err.message || 'Unable to process refund.');
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSavingSettings(true);
    try {
      const res = await apiRequest<{ settings: any }>('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify(platformSettings),
      });
      if (res.settings) {
        setPlatformSettings({
          autoApproveCompleteRegistrations: Boolean(res.settings.autoApproveCompleteRegistrations),
          discoveryEnabled: Boolean(res.settings.discoveryEnabled),
          freeMessagesPerStudent: Number(res.settings.freeMessagesPerStudent),
          unlockFeeKes: Number(res.settings.unlockFeeKes),
          maxProfilePhotos: Number(res.settings.maxProfilePhotos),
          maintenanceBanner: String(res.settings.maintenanceBanner || ''),
        });
      }
      setInfo('Platform settings saved successfully.');
      await loadAdminData();
    } catch (err: any) {
      setError(err.message || 'Unable to save platform settings.');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleChangeAdminPassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (newAdminPassword !== confirmAdminPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (newAdminPassword.length < 8) {
      setError('New administrator password must be at least 8 characters.');
      return;
    }
    setSavingPassword(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/admin/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: currentAdminPassword,
          newPassword: newAdminPassword,
        }),
      });
      setCurrentAdminPassword('');
      setNewAdminPassword('');
      setConfirmAdminPassword('');
      setInfo(res.message || 'Administrator password updated successfully.');
      await loadAdminData();
    } catch (err: any) {
      setError(err.message || 'Unable to change administrator password.');
    } finally {
      setSavingPassword(false);
    }
  }

  // Separate Admin Login Screen (isolated from ordinary students)
  if (!isAuthenticatedAdmin) {
    return (
      <div className="min-h-screen bg-[#FFF7F9] text-[#1C1014] flex flex-col">
        <header className="border-b border-[#F2DCE3] bg-white">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <span className="font-display text-base sm:text-lg font-bold text-[#7A1230] inline-flex items-center gap-2">
              <TtuHeartLogo className="w-7 h-7 shrink-0" />
              <span>TTU Connect · Admin Portal</span>
            </span>
            <div className="flex items-center gap-2">
              <PWAInstallButton variant="header" />
              <button
                type="button"
                onClick={onBackToStudentApp}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E7C9D2] text-xs font-semibold text-[#5C474E] hover:text-[#7A1230] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Student App</span>
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-[#F2DCE3] rounded-3xl p-6 sm:p-8 space-y-5 shadow-sm">
            <div className="w-11 h-11 rounded-2xl bg-[#FCE7F3] text-[#7A1230] flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>

            {!portalStatus ? (
              <p className="text-sm text-[#5C474E]">Checking administrator configuration...</p>
            ) : !portalStatus.hasAnyAdmin ? (
              <>
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#1C1014]">
                    Initialize Designated Administrator
                  </h1>
                  <p className="text-xs text-[#5C474E] mt-1 leading-relaxed">
                    No active administrator exists yet. Create the designated administrator account now. This setup automatically locks after creation.
                  </p>
                </div>

                {error && (
                  <div className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]">
                    {error}
                  </div>
                )}

                <form onSubmit={handleInitialAdminSetup} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Administrator Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={setupFullName}
                      onChange={(e) => setSetupFullName(e.target.value)}
                      placeholder="Administrator full name"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E7C9D2] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Administrator Email
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@ttu.ac.ke"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E7C9D2] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Account Password (8+ chars)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E7C9D2] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      {portalStatus.requiresEnvPasscode
                        ? 'Server ADMIN_PASSCODE'
                        : 'Set Administrator Passcode (6+ chars)'}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E7C9D2] text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full min-h-[44px] rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-sm font-semibold"
                  >
                    {authLoading ? 'Creating Administrator...' : 'Create Administrator Account'}
                  </button>
                </form>
              </>
            ) : (
              <>
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#1C1014]">
                    Administrator Sign In
                  </h1>
                  <p className="text-xs text-[#5C474E] mt-1 leading-relaxed">
                    Restricted to designated TTU Connect administrators. Student accounts cannot access this portal.
                  </p>
                </div>

                {currentUser && (
                  <div className="rounded-xl border border-[#D97706]/30 bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E]">
                    Signed in as student ({currentUser.email}). Enter administrator credentials below to open the SUPER_ADMIN Dashboard.
                  </div>
                )}

                {error && (
                  <div className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]">
                    {error}
                  </div>
                )}

                <form onSubmit={handleAdminLogin} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Administrator Username or Email
                    </label>
                    <input
                      type="text"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="Enter administrator name or email"
                      autoComplete="username"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E7C9D2] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#E7C9D2] text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full min-h-[44px] rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-sm font-semibold"
                  >
                    {authLoading ? 'Verifying...' : 'Sign In to Admin Dashboard'}
                  </button>
                </form>
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  const filteredStudents = students.filter((u) => {
    const matchStatus =
      studentStatusFilter === 'all'
        ? true
        : studentStatusFilter === 'pending'
          ? u.verificationStatus === 'pending'
          : studentStatusFilter === 'verified'
            ? u.verificationStatus === 'verified' && u.status === 'active'
            : u.status === studentStatusFilter;
    if (!matchStatus) return false;
    if (!studentSearch.trim()) return true;
    const q = studentSearch.trim().toLowerCase();
    return (
      String(u.fullName || '').toLowerCase().includes(q) ||
      String(u.displayName || '').toLowerCase().includes(q) ||
      String(u.email || '').toLowerCase().includes(q) ||
      String(u.registrationNumber || '').toLowerCase().includes(q)
    );
  });

  const adminTabs: Array<[AdminTab, string]> = [
    ['overview', 'Overview'],
    ['students', `Students (${students.length})`],
    ['verifications', `Approvals (${stats?.pendingVerifications ?? 0})`],
    ['social', `Stories & Posts (${socialData.stories.length + socialData.posts.length})`],
    ['matches', `Matches (${matchesData.matches.length})`],
    ['reports', `Reports (${stats?.openReports ?? 0})`],
    ['payments', 'Payments'],
    ['settings', 'Settings & Security'],
    ['audit', 'Audit & System Logs'],
  ];

  return (
    <div className="min-h-screen bg-white text-[#1C1014] flex flex-col">
      <header className="sticky top-0 z-30 border-b border-[#F2DCE3] bg-white/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <TtuHeartLogo className="w-7 h-7 shrink-0" />
            <div className="min-w-0">
              <span className="font-display text-base sm:text-lg font-bold text-[#7A1230] block truncate">
                TTU Connect · SUPER_ADMIN
              </span>
              <p className="text-[11px] text-[#5C474E] hidden sm:block truncate">
                {currentUser?.fullName || currentUser?.email} · Server-Verified Moderation Console
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton variant="header" />
            <button
              type="button"
              onClick={loadAdminData}
              className="min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-[#E7C9D2] text-xs font-semibold text-[#5C474E] inline-flex items-center gap-1.5"
              title="Refresh Dashboard"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onBackToStudentApp}
              className="min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-[#E7C9D2] text-xs font-semibold text-[#5C474E] whitespace-nowrap"
            >
              Student App
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#7A1230] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
        {info && (
          <div className="rounded-xl border border-[#F3C6D6] bg-[#FCE7F3]/60 px-4 py-2.5 text-xs font-medium text-[#6B102E] flex items-center justify-between gap-2">
            <span>{info}</span>
            <button type="button" onClick={() => setInfo(null)} className="font-bold underline shrink-0">
              Dismiss
            </button>
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#991B1B] flex items-center justify-between gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="font-bold underline shrink-0">
              Dismiss
            </button>
          </div>
        )}

        {/* Mobile-friendly Horizontally Scrollable Navigation Tabs */}
        <div className="flex overflow-x-auto gap-1.5 p-1.5 bg-[#FFF9FA] border border-[#F1DCE2] rounded-2xl">
          {adminTabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                tab === key
                  ? 'bg-[#7A1230] text-white'
                  : 'text-[#5C474E] hover:text-[#1C1014] hover:bg-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* 1. Platform Overview Stats */}
        {tab === 'overview' && stats && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {[
                ['Registered Students', stats.totalUsers],
                ['Approved / Verified', stats.verifiedUsers],
                ['Pending Registrations', stats.pendingVerifications],
                ['Suspended Accounts', stats.suspendedUsers],
                ['Active Matches', stats.activeMatches],
                ['Unlocked Conversations', stats.unlockedConversations],
                ['Open Reports', stats.openReports],
                ['Successful Payments', stats.successfulPaymentsCount],
                ['Gross Revenue (KES)', `KSh ${stats.grossRevenueKes}`],
                ['Stored Media Assets', matchesData.storedMediaCount],
                ['Unmatched KCB IPN', stats.unmatchedIpnCount ?? 0],
                ['Refunded Payments', stats.refundedCount],
              ].map(([label, val]) => (
                <div key={String(label)} className="bg-white border border-[#F1DCE2] rounded-2xl p-4">
                  <p className="text-xs text-[#5C474E]">{label}</p>
                  <p className="font-display text-2xl font-bold text-[#1C1014] tabular-nums mt-1">
                    {val}
                  </p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() => setTab('students')}
                className="text-left rounded-2xl border border-[#F1DCE2] bg-[#FFF9FA] p-4 hover:border-[#7A1230] transition-colors"
              >
                <p className="text-sm font-bold text-[#7A1230]">Manage Student Accounts</p>
                <p className="text-xs text-[#5C474E] mt-1">
                  Search by name or admission number, inspect photos, edit inappropriate content, suspend or reinstate.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setTab('social')}
                className="text-left rounded-2xl border border-[#F1DCE2] bg-[#FFF9FA] p-4 hover:border-[#7A1230] transition-colors"
              >
                <p className="text-sm font-bold text-[#7A1230]">Moderate Stories &amp; Posts</p>
                <p className="text-xs text-[#5C474E] mt-1">
                  Review campus stories and posts and remove policy-violating uploads cleanly.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setTab('settings')}
                className="text-left rounded-2xl border border-[#F1DCE2] bg-[#FFF9FA] p-4 hover:border-[#7A1230] transition-colors"
              >
                <p className="text-sm font-bold text-[#7A1230]">Platform Settings &amp; Security</p>
                <p className="text-xs text-[#5C474E] mt-1">
                  Toggle auto-approval, discovery visibility, maintenance banner, and update your SUPER_ADMIN password.
                </p>
              </button>
            </div>
          </div>
        )}

        {/* 2. All Registered Students, Profiles, Photos & Moderation Actions */}
        {tab === 'students' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-3 justify-between">
              <input
                type="search"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Search by full name, display name, email, or admission number..."
                className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-[#E7C9D2] text-xs"
              />
              <div className="flex flex-wrap gap-1.5">
                {(['all', 'verified', 'pending', 'active', 'suspended'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setStudentStatusFilter(f)}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold capitalize border ${
                      studentStatusFilter === f
                        ? 'bg-[#7A1230] text-white border-[#7A1230]'
                        : 'bg-white text-[#5C474E] border-[#E7C9D2]'
                    }`}
                  >
                    {f === 'verified' ? 'approved' : f}
                  </button>
                ))}
              </div>
            </div>

            {/* Mobile Card List (< md) */}
            <div className="md:hidden space-y-3">
              {filteredStudents.map((u) => (
                <div key={u.id} className="bg-white border border-[#F1DCE2] rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar src={u.avatarUrl || ''} name={u.displayName || u.email} sizeClass="w-10 h-10 text-xs" />
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-[#1C1014] truncate">
                          {u.fullName || u.displayName || 'Unnamed'} ({u.age})
                        </div>
                        <div className="text-[11px] text-[#8A737B] truncate">{u.email}</div>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-lg bg-[#FFF7F9] border border-[#F1DCE2] text-[10px] font-semibold capitalize shrink-0">
                      {u.status === 'suspended' ? 'Suspended' : u.verificationStatus}
                    </span>
                  </div>
                  <div className="text-xs text-[#5C474E] flex flex-wrap gap-x-3 gap-y-1">
                    <span className="font-mono">{u.registrationNumber || 'No Reg#'}</span>
                    <span>{u.course || '—'}</span>
                    <span>Photos: {(u.photos || []).length}/5</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => inspectStudent(u.id)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#FCE7F3] text-[#7A1230] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Inspect &amp; Moderate Student</span>
                  </button>
                </div>
              ))}
            </div>

            {/* Desktop Table (>= md) */}
            <div className="hidden md:block bg-white border border-[#F1DCE2] rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#F1DCE2] bg-[#FFF9FA] text-[#5C474E]">
                  <tr>
                    <th className="p-3">Student</th>
                    <th className="p-3">Admission &amp; Course</th>
                    <th className="p-3">Gender / Area</th>
                    <th className="p-3">Photos</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1DCE2]">
                  {filteredStudents.map((u) => (
                    <tr key={u.id}>
                      <td className="p-3">
                        <div className="flex items-center gap-2.5">
                          <Avatar src={u.avatarUrl || ''} name={u.displayName || u.email} sizeClass="w-9 h-9 text-xs" />
                          <div>
                            <div className="font-semibold text-[#1C1014]">
                              {u.fullName || u.displayName || 'Unnamed'} ({u.age})
                            </div>
                            <div className="text-[#8A737B]">{u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="font-mono text-[11px]">{u.registrationNumber || '—'}</div>
                        <div className="text-[#5C474E]">
                          {u.course || '—'} · Yr {u.yearOfStudy || '—'}
                        </div>
                      </td>
                      <td className="p-3">
                        <div>{u.gender || '—'}</div>
                        <div className="text-[#8A737B]">{u.location || '—'}</div>
                      </td>
                      <td className="p-3 tabular-nums font-semibold">
                        {(u.photos || []).length}/5
                      </td>
                      <td className="p-3">
                        <div className="capitalize font-semibold">{u.status}</div>
                        <div className="text-[11px] capitalize text-[#8A737B]">
                          {u.verificationStatus}
                        </div>
                      </td>
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => inspectStudent(u.id)}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg bg-[#FCE7F3] text-[#7A1230] font-semibold inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Full Profile</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 3. Registrations & Verification Approvals */}
        {tab === 'verifications' && (
          <div className="space-y-3">
            {verifications.map((row) => (
              <div
                key={row.verification.id}
                className="bg-white border border-[#F1DCE2] rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm text-[#1C1014]">
                      {row.user.fullName || row.profile?.displayName || 'Unnamed'}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-[#FFF7F9] border border-[#F1DCE2] text-[10px] font-semibold capitalize">
                      {row.verification.status}
                    </span>
                  </div>
                  <p className="text-xs text-[#8A737B]">{row.user.email}</p>
                  <p className="text-xs text-[#5C474E]">
                    <span className="font-mono">{row.verification.registrationNumber}</span> ·{' '}
                    {row.verification.course} (Yr {row.verification.yearOfStudy})
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                  <input
                    type="text"
                    value={verificationNoteById[row.user.id] || ''}
                    onChange={(e) =>
                      setVerificationNoteById((prev) => ({
                        ...prev,
                        [row.user.id]: e.target.value,
                      }))
                    }
                    placeholder="Optional approval/rejection note..."
                    className="min-h-[38px] px-3 rounded-xl border border-[#E7C9D2] text-xs sm:w-56"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => inspectStudent(row.user.id)}
                      className="min-h-[38px] px-3 rounded-xl border border-[#E7C9D2] text-xs font-semibold text-[#5C474E]"
                    >
                      Inspect
                    </button>
                    <button
                      type="button"
                      onClick={() => reviewVerification(row.user.id, 'approved')}
                      className="min-h-[38px] px-3 rounded-xl bg-[#16A34A] text-white text-xs font-semibold"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => reviewVerification(row.user.id, 'rejected')}
                      className="min-h-[38px] px-3 rounded-xl border border-[#DC2626] text-[#DC2626] text-xs font-semibold"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 4. Moderate Stories & Posts */}
        {tab === 'social' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="space-y-3">
              <h3 className="font-display text-base font-bold text-[#1C1014] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#7A1230]" />
                <span>Campus Stories ({socialData.stories.length})</span>
              </h3>
              {socialData.stories.length === 0 ? (
                <div className="bg-white border border-[#F1DCE2] rounded-2xl p-5 text-xs text-[#5C474E]">
                  No campus stories posted yet.
                </div>
              ) : (
                socialData.stories.map((st) => (
                  <div
                    key={st.id}
                    className="bg-white border border-[#F1DCE2] rounded-2xl p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-[#1C1014]">
                          {st.authorName || st.authorEmail || `Student #${st.userId}`}
                        </p>
                        <p className="text-[11px] text-[#8A737B]">
                          Story #{st.id} · {st.mediaType} ·{' '}
                          {new Date(st.createdAt).toLocaleString()}
                        </p>
                      </div>
                    </div>
                    {st.caption && <p className="text-xs text-[#1C1014]">{st.caption}</p>}
                    {st.mediaUrl && st.mediaType === 'image' && (
                      <img
                        src={st.mediaUrl}
                        alt="Story"
                        className="w-full max-h-52 object-cover rounded-xl border border-[#F1DCE2]"
                      />
                    )}
                    {st.mediaUrl && st.mediaType === 'video' && (
                      <video
                        src={st.mediaUrl}
                        controls
                        className="w-full max-h-52 rounded-xl border border-[#F1DCE2]"
                      />
                    )}
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={socialReasonByKey[`story_${st.id}`] || ''}
                        onChange={(e) =>
                          setSocialReasonByKey((p) => ({
                            ...p,
                            [`story_${st.id}`]: e.target.value,
                          }))
                        }
                        placeholder="Moderation reason..."
                        className="flex-1 min-h-[38px] px-3 rounded-xl border border-[#E7C9D2] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => removeSocialItem('story', st.id)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-[#DC2626] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Story</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>

            <section className="space-y-3">
              <h3 className="font-display text-base font-bold text-[#1C1014] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#7A1230]" />
                <span>Campus Feed Posts ({socialData.posts.length})</span>
              </h3>
              {socialData.posts.length === 0 ? (
                <div className="bg-white border border-[#F1DCE2] rounded-2xl p-5 text-xs text-[#5C474E]">
                  No campus posts published yet.
                </div>
              ) : (
                socialData.posts.map((post) => (
                  <div
                    key={post.id}
                    className="bg-white border border-[#F1DCE2] rounded-2xl p-4 space-y-3"
                  >
                    <div>
                      <p className="text-xs font-bold text-[#1C1014]">
                        {post.authorName || post.authorEmail || `Student #${post.userId}`}
                      </p>
                      <p className="text-[11px] text-[#8A737B]">
                        Post #{post.id} · {post.mediaType} ·{' '}
                        {new Date(post.createdAt).toLocaleString()}
                      </p>
                    </div>
                    {post.caption && <p className="text-xs text-[#1C1014]">{post.caption}</p>}
                    {post.mediaUrl && post.mediaType === 'image' && (
                      <img
                        src={post.mediaUrl}
                        alt="Post media"
                        className="w-full max-h-52 object-cover rounded-xl border border-[#F1DCE2]"
                      />
                    )}
                    {post.mediaUrl && post.mediaType === 'video' && (
                      <video
                        src={post.mediaUrl}
                        controls
                        className="w-full max-h-52 rounded-xl border border-[#F1DCE2]"
                      />
                    )}
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={socialReasonByKey[`post_${post.id}`] || ''}
                        onChange={(e) =>
                          setSocialReasonByKey((p) => ({
                            ...p,
                            [`post_${post.id}`]: e.target.value,
                          }))
                        }
                        placeholder="Moderation reason..."
                        className="flex-1 min-h-[38px] px-3 rounded-xl border border-[#E7C9D2] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => removeSocialItem('post', post.id)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-[#DC2626] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Post</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>
          </div>
        )}

        {/* 5. Monitor Matches & Messaging Activity */}
        {tab === 'matches' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#F1DCE2] bg-[#FFF9FA] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#5C474E]">
              <div className="flex items-center gap-2 font-semibold text-[#1C1014]">
                <HeartHandshake className="w-4 h-4 text-[#7A1230]" />
                <span>Matches &amp; Messaging Activity Overview</span>
              </div>
              <span>
                Private student voice/video calls remain private &amp; unrecorded ·{' '}
                <strong>{matchesData.storedMediaCount}</strong> permanent media assets stored
              </span>
            </div>

            <div className="bg-white border border-[#F1DCE2] rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#F1DCE2] bg-[#FFF9FA] text-[#5C474E]">
                  <tr>
                    <th className="p-3">Match #</th>
                    <th className="p-3">Student A</th>
                    <th className="p-3">Student B</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Messages</th>
                    <th className="p-3">Unlock</th>
                    <th className="p-3">Last Activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1DCE2]">
                  {matchesData.matches.map((m) => (
                    <tr key={m.matchId}>
                      <td className="p-3 font-mono">#{m.matchId}</td>
                      <td className="p-3">
                        <div className="font-semibold">{m.studentLow.displayName}</div>
                        <div className="text-[11px] text-[#8A737B]">{m.studentLow.course}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold">{m.studentHigh.displayName}</div>
                        <div className="text-[11px] text-[#8A737B]">{m.studentHigh.course}</div>
                      </td>
                      <td className="p-3 capitalize font-semibold">{m.matchStatus}</td>
                      <td className="p-3 tabular-nums font-semibold">{m.messageCount}</td>
                      <td className="p-3">
                        {m.isPermanentlyUnlocked ? 'Unlocked' : '5 Free Quota'}
                      </td>
                      <td className="p-3 text-[#8A737B] tabular-nums">
                        {m.lastMessageAt
                          ? new Date(m.lastMessageAt).toLocaleString()
                          : new Date(m.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 6. Reported Accounts, Complaints & Reported Conversations */}
        {tab === 'reports' && (
          <div className="space-y-4">
            {reports.length === 0 ? (
              <div className="bg-white border border-[#F1DCE2] rounded-2xl p-6 text-sm text-[#5C474E]">
                No reports or user complaints submitted yet.
              </div>
            ) : (
              reports.map((rep) => (
                <div
                  key={rep.id}
                  className="bg-white border border-[#F1DCE2] rounded-2xl p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-[#1C1014] flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-[#D97706]" />
                        <span>
                          Report #{rep.id} · {rep.reason}
                        </span>
                      </p>
                      <p className="text-xs text-[#5C474E] mt-0.5">
                        Reporter: <strong>{rep.reporter?.displayName || `#${rep.reporterId}`}</strong> &rarr; Reported:{' '}
                        <strong>
                          {rep.reportedAccount?.profile?.displayName ||
                            rep.reportedAccount?.email ||
                            `#${rep.reportedUserId}`}
                        </strong>{' '}
                        · Status: <strong className="capitalize">{rep.status}</strong>
                      </p>
                    </div>
                    {rep.reportedAccount && (
                      <button
                        type="button"
                        onClick={() => inspectStudent(rep.reportedAccount.id)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E7C9D2] text-xs font-semibold text-[#7A1230] self-start"
                      >
                        Inspect Reported Profile &amp; Photos
                      </button>
                    )}
                  </div>

                  {rep.details && (
                    <div className="rounded-xl bg-[#FFF9FA] border border-[#F1DCE2] p-3 text-xs text-[#1C1014]">
                      <strong>Complaint details:</strong> {rep.details}
                    </div>
                  )}

                  {rep.reportedAccount?.photos?.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold text-[#5C474E]">
                        Reported Student Photographs:
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {rep.reportedAccount.photos.map((photo: string, i: number) => (
                          <img
                            key={i}
                            src={photo}
                            alt={`Evidence ${i + 1}`}
                            className="w-16 h-16 rounded-xl object-cover border border-[#E7C9D2]"
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {rep.evidenceMessages && rep.evidenceMessages.length > 0 && (
                    <div className="rounded-xl border border-[#F1DCE2] bg-[#FFF9FA] p-3 space-y-2">
                      <p className="text-xs font-semibold text-[#7A1230] flex items-center gap-1.5">
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>Reported Conversation Evidence (Conv #{rep.conversationId})</span>
                      </p>
                      <div className="max-h-48 overflow-y-auto space-y-1.5 text-xs">
                        {rep.evidenceMessages.map((m: any) => (
                          <div
                            key={m.id}
                            className={`p-2 rounded-lg border ${
                              m.id === rep.messageId
                                ? 'border-[#DC2626] bg-[#FEF2F2]'
                                : 'border-[#F1DCE2] bg-white'
                            }`}
                          >
                            <span className="font-mono text-[10px] text-[#8A737B]">
                              User #{m.senderId} · {new Date(m.createdAt).toLocaleString()}
                              {m.id === rep.messageId ? ' · FLAGGED MESSAGE' : ''}
                            </span>
                            {m.messageType === 'audio' && m.audioDataUrl ? (
                              <div className="mt-1 space-y-1">
                                <p className="text-[#1C1014] font-medium">{m.body}</p>
                                <audio controls preload="metadata" src={m.audioDataUrl} className="w-full max-w-xs h-8" />
                              </div>
                            ) : (
                              <p className="text-[#1C1014] mt-0.5">{m.body}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#F1DCE2]">
                    <input
                      type="text"
                      value={reportNoteById[rep.id] || ''}
                      onChange={(e) =>
                        setReportNoteById((prev) => ({ ...prev, [rep.id]: e.target.value }))
                      }
                      placeholder="Record moderation decision reason (saved to audit log)..."
                      className="flex-1 min-h-[38px] px-3 rounded-lg border border-[#E7C9D2] text-xs"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          resolveReport(rep.id, 'resolved_action_taken', {
                            suspendReportedUser: true,
                          })
                        }
                        className="min-h-[38px] px-3 rounded-lg bg-[#D97706] text-white text-xs font-semibold"
                      >
                        Suspend Account
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          resolveReport(rep.id, 'resolved_action_taken', {
                            deleteReportedUser: true,
                          })
                        }
                        className="min-h-[38px] px-3 rounded-lg bg-[#DC2626] text-white text-xs font-semibold"
                      >
                        Permanently Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => resolveReport(rep.id, 'dismissed', {})}
                        className="min-h-[38px] px-3 rounded-lg border border-[#E7C9D2] text-xs font-semibold text-[#5C474E]"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* 7. Payments & KCB BUNI IPN Reconciliation */}
        {tab === 'payments' && (
          <div className="space-y-6">
            <div className="bg-white border border-[#F1DCE2] rounded-2xl overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#F1DCE2] bg-[#FFF9FA]">
                <h3 className="font-display text-sm font-bold text-[#1C1014]">
                  M-Pesa Unlock Transactions (KCB Paybill 522522 · Account 1356332528)
                </h3>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#F1DCE2] text-[#5C474E]">
                  <tr>
                    <th className="p-3">Reference</th>
                    <th className="p-3">Payer</th>
                    <th className="p-3">Amount</th>
                    <th className="p-3">Receipt</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1DCE2]">
                  {payments.transactions.map((tx) => (
                    <tr key={tx.id}>
                      <td className="p-3 font-mono">{tx.reference}</td>
                      <td className="p-3">
                        <div>{tx.payerName || `User #${tx.userId}`}</div>
                        <div className="text-[#8A737B]">{tx.payerEmail}</div>
                      </td>
                      <td className="p-3 tabular-nums font-semibold">KSh {tx.amountKes}</td>
                      <td className="p-3 font-mono">
                        {tx.mpesaReceiptNumber || tx.submittedReceiptCode || '—'}
                      </td>
                      <td className="p-3 capitalize font-semibold">{tx.status}</td>
                      <td className="p-3">
                        {tx.status === 'completed' && (
                          <button
                            type="button"
                            onClick={() => processRefund(tx.id)}
                            className="px-2.5 py-1 rounded-lg border border-[#DC2626] text-[#DC2626] font-semibold"
                          >
                            Authorize Refund
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white border border-[#F1DCE2] rounded-2xl overflow-x-auto">
              <div className="px-4 py-3 border-b border-[#F1DCE2] bg-[#FFF9FA]">
                <h3 className="font-display text-sm font-bold text-[#1C1014]">
                  KCB BUNI IPN Notification Ledger
                </h3>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#F1DCE2] text-[#5C474E]">
                  <tr>
                    <th className="p-3">KCB Receipt</th>
                    <th className="p-3">Amount</th>
                    <th className="p-3">Customer Ref</th>
                    <th className="p-3">Signature</th>
                    <th className="p-3">Reconciliation</th>
                    <th className="p-3">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1DCE2]">
                  {payments.ipnEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="p-3 font-mono">{ev.transactionReference}</td>
                      <td className="p-3 tabular-nums">
                        {ev.currency} {ev.amountKes}
                      </td>
                      <td className="p-3 font-mono">{ev.customerReference || '—'}</td>
                      <td className="p-3">
                        {ev.signatureVerified ? 'RSA Verified' : 'Sandbox / Unsigned'}
                      </td>
                      <td className="p-3 capitalize font-semibold">{ev.reconciliationStatus}</td>
                      <td className="p-3 tabular-nums text-[#8A737B]">
                        {new Date(ev.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 8. Platform Settings & SUPER_ADMIN Password Security */}
        {tab === 'settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleSaveSettings}
              className="bg-white border border-[#F1DCE2] rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Settings className="w-5 h-5 text-[#7A1230]" />
                <h3 className="font-display text-lg font-bold text-[#1C1014]">
                  Platform Governance Settings
                </h3>
              </div>

              <label className="flex items-start gap-3 p-3 rounded-xl border border-[#F1DCE2] bg-[#FFF9FA] text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={platformSettings.autoApproveCompleteRegistrations}
                  onChange={(e) =>
                    setPlatformSettings((s) => ({
                      ...s,
                      autoApproveCompleteRegistrations: e.target.checked,
                    }))
                  }
                  className="mt-0.5 accent-[#7A1230]"
                />
                <span>
                  <strong className="block text-[#1C1014]">
                    Auto-approve complete student registrations
                  </strong>
                  When disabled, every new registration stays in pending verification until reviewed by you.
                </span>
              </label>

              <label className="flex items-start gap-3 p-3 rounded-xl border border-[#F1DCE2] bg-[#FFF9FA] text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={platformSettings.discoveryEnabled}
                  onChange={(e) =>
                    setPlatformSettings((s) => ({ ...s, discoveryEnabled: e.target.checked }))
                  }
                  className="mt-0.5 accent-[#7A1230]"
                />
                <span>
                  <strong className="block text-[#1C1014]">Enable Student Discovery Feed</strong>
                  Uncheck to temporarily pause new student browsing during maintenance.
                </span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                    Free Texts / Student
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={platformSettings.freeMessagesPerStudent}
                    onChange={(e) =>
                      setPlatformSettings((s) => ({
                        ...s,
                        freeMessagesPerStudent: Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                    Unlock Fee (KSh)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={500}
                    value={platformSettings.unlockFeeKes}
                    onChange={(e) =>
                      setPlatformSettings((s) => ({ ...s, unlockFeeKes: Number(e.target.value) }))
                    }
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                    Max Profile Photos
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={platformSettings.maxProfilePhotos}
                    onChange={(e) =>
                      setPlatformSettings((s) => ({
                        ...s,
                        maxProfilePhotos: Number(e.target.value),
                      }))
                    }
                    className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                  Campus Notice / Maintenance Banner (optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={platformSettings.maintenanceBanner}
                  onChange={(e) =>
                    setPlatformSettings((s) => ({ ...s, maintenanceBanner: e.target.value }))
                  }
                  placeholder="Displayed to logged-in students when non-empty..."
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="min-h-[44px] px-5 rounded-xl bg-[#7A1230] hover:bg-[#5B0C23] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{savingSettings ? 'Saving Settings...' : 'Save Platform Settings'}</span>
              </button>
            </form>

            <form
              onSubmit={handleChangeAdminPassword}
              className="bg-white border border-[#F1DCE2] rounded-2xl p-5 sm:p-6 space-y-4 self-start"
            >
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-[#7A1230]" />
                <h3 className="font-display text-lg font-bold text-[#1C1014]">
                  Change SUPER_ADMIN Password
                </h3>
              </div>
              <p className="text-xs text-[#5C474E] leading-relaxed">
                Your administrator password is stored exclusively as a server-side scrypt hash. Verify your current password below to rotate it immediately.
              </p>

              <div>
                <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentAdminPassword}
                  onChange={(e) => setCurrentAdminPassword(e.target.value)}
                  autoComplete="current-password"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                  New Password (minimum 8 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newAdminPassword}
                  onChange={(e) => setNewAdminPassword(e.target.value)}
                  autoComplete="new-password"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmAdminPassword}
                  onChange={(e) => setConfirmAdminPassword(e.target.value)}
                  autoComplete="new-password"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={savingPassword}
                className="min-h-[44px] px-5 rounded-xl bg-[#7A1230] hover:bg-[#5B0C23] text-white text-xs font-semibold disabled:opacity-50"
              >
                {savingPassword ? 'Updating Password...' : 'Update Administrator Password'}
              </button>
            </form>
          </div>
        )}

        {/* 9. Admin Audit Logs & Application System Events */}
        {tab === 'audit' && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAuditSubTab('audit')}
                className={`min-h-[38px] px-4 rounded-xl text-xs font-semibold border ${
                  auditSubTab === 'audit'
                    ? 'bg-[#7A1230] text-white border-[#7A1230]'
                    : 'bg-white text-[#5C474E] border-[#E7C9D2]'
                }`}
              >
                Admin Audit Trail ({auditLogs.length})
              </button>
              <button
                type="button"
                onClick={() => setAuditSubTab('system')}
                className={`min-h-[38px] px-4 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 ${
                  auditSubTab === 'system'
                    ? 'bg-[#7A1230] text-white border-[#7A1230]'
                    : 'bg-white text-[#5C474E] border-[#E7C9D2]'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>System Activity &amp; Errors ({systemEvents.length})</span>
              </button>
            </div>

            {auditSubTab === 'audit' ? (
              <div className="bg-white border border-[#F1DCE2] rounded-2xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#F1DCE2] bg-[#FFF9FA] text-[#5C474E]">
                    <tr>
                      <th className="p-3">Time</th>
                      <th className="p-3">Actor</th>
                      <th className="p-3">Action</th>
                      <th className="p-3">Target</th>
                      <th className="p-3">Reason / Metadata</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1DCE2]">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="p-3 tabular-nums text-[#8A737B]">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="p-3">
                          {log.actorEmail || (log.actorUserId ? `User #${log.actorUserId}` : 'System')}
                        </td>
                        <td className="p-3 font-mono">{log.action}</td>
                        <td className="p-3 font-mono">
                          {log.targetType} {log.targetId ? `#${log.targetId}` : ''}
                        </td>
                        <td className="p-3 text-[#5C474E]">
                          {log.metadata?.reason
                            ? String(log.metadata.reason)
                            : log.metadata
                              ? JSON.stringify(log.metadata)
                              : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="bg-white border border-[#F1DCE2] rounded-2xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#F1DCE2] bg-[#FFF9FA] text-[#5C474E]">
                    <tr>
                      <th className="p-3">Time</th>
                      <th className="p-3">Level</th>
                      <th className="p-3">Source</th>
                      <th className="p-3">Message</th>
                      <th className="p-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1DCE2]">
                    {systemEvents.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-5 text-center text-[#8A737B]">
                          No system error or application activity events logged yet.
                        </td>
                      </tr>
                    ) : (
                      systemEvents.map((ev) => (
                        <tr key={ev.id}>
                          <td className="p-3 tabular-nums text-[#8A737B]">
                            {new Date(ev.createdAt).toLocaleString()}
                          </td>
                          <td className="p-3">
                            <span
                              className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-bold uppercase ${
                                ev.level === 'error'
                                  ? 'bg-[#FEE2E2] text-[#991B1B]'
                                  : ev.level === 'warn'
                                    ? 'bg-[#FEF3C7] text-[#92400E]'
                                    : 'bg-[#ECFDF5] text-[#065F46]'
                              }`}
                            >
                              {ev.level}
                            </span>
                          </td>
                          <td className="p-3 font-mono">{ev.source}</td>
                          <td className="p-3 text-[#1C1014]">{ev.message}</td>
                          <td className="p-3 text-[#5C474E] font-mono text-[11px]">
                            {ev.details ? JSON.stringify(ev.details) : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Full Student Profile & Photographs Moderation Modal */}
      {inspectedStudent && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-[#F1DCE2] rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-bold text-[#1C1014]">
                  {inspectedStudent.student.fullName ||
                    inspectedStudent.profile?.displayName ||
                    inspectedStudent.student.email}
                </h2>
                <p className="text-xs text-[#5C474E]">
                  Student #{inspectedStudent.student.id} · {inspectedStudent.student.email} · Status:{' '}
                  <strong className="capitalize">{inspectedStudent.student.status}</strong> ·{' '}
                  <span className="capitalize">{inspectedStudent.student.verificationStatus}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedStudent(null)}
                className="w-9 h-9 rounded-lg border border-[#E7C9D2] flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-[#FFF9FA] border border-[#F1DCE2] rounded-xl p-4">
              <div>
                <span className="text-[#8A737B] block">University</span>
                <strong>{inspectedStudent.verification?.university || '—'}</strong>
              </div>
              <div>
                <span className="text-[#8A737B] block">Admission No.</span>
                <strong className="font-mono">
                  {inspectedStudent.verification?.registrationNumber || '—'}
                </strong>
              </div>
              <div>
                <span className="text-[#8A737B] block">Age / DOB</span>
                <strong>
                  {inspectedStudent.student.age} ({inspectedStudent.student.dateOfBirth})
                </strong>
              </div>
              <div>
                <span className="text-[#8A737B] block">Gender</span>
                <strong>{inspectedStudent.profile?.gender || '—'}</strong>
              </div>
              <div>
                <span className="text-[#8A737B] block">Course &amp; Year</span>
                <strong>
                  {inspectedStudent.profile?.course || '—'} (Yr{' '}
                  {inspectedStudent.profile?.yearOfStudy || '—'})
                </strong>
              </div>
              <div>
                <span className="text-[#8A737B] block">Location</span>
                <strong>{inspectedStudent.profile?.location || '—'}</strong>
              </div>
            </div>

            {/* Profile Description + Inline Moderation Edit Toggle */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#5C474E]">Profile Content</p>
                <button
                  type="button"
                  onClick={() => setEditingStudentProfile((v) => !v)}
                  className="text-xs font-semibold text-[#7A1230] inline-flex items-center gap-1 hover:underline"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>{editingStudentProfile ? 'Close Editor' : 'Edit Inappropriate Content'}</span>
                </button>
              </div>

              {!editingStudentProfile ? (
                <p className="p-3 rounded-xl border border-[#F1DCE2] bg-white text-xs">
                  {inspectedStudent.profile?.bio || 'No description provided.'}
                </p>
              ) : (
                <form
                  onSubmit={saveStudentProfileEdit}
                  className="rounded-xl border border-[#F2DCE3] bg-[#FFF7F9] p-4 space-y-3 text-xs"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-[#5C474E] mb-1">Display Name</label>
                      <input
                        type="text"
                        required
                        value={editProfileForm.displayName}
                        onChange={(e) =>
                          setEditProfileForm((f) => ({ ...f, displayName: e.target.value }))
                        }
                        className="w-full min-h-[38px] px-3 rounded-lg border border-[#E7C9D2] bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#5C474E] mb-1">Course</label>
                      <input
                        type="text"
                        required
                        value={editProfileForm.course}
                        onChange={(e) =>
                          setEditProfileForm((f) => ({ ...f, course: e.target.value }))
                        }
                        className="w-full min-h-[38px] px-3 rounded-lg border border-[#E7C9D2] bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#5C474E] mb-1">Location</label>
                      <input
                        type="text"
                        required
                        value={editProfileForm.location}
                        onChange={(e) =>
                          setEditProfileForm((f) => ({ ...f, location: e.target.value }))
                        }
                        className="w-full min-h-[38px] px-3 rounded-lg border border-[#E7C9D2] bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#5C474E] mb-1">Year of Study</label>
                      <select
                        value={editProfileForm.yearOfStudy}
                        onChange={(e) =>
                          setEditProfileForm((f) => ({ ...f, yearOfStudy: e.target.value }))
                        }
                        className="w-full min-h-[38px] px-3 rounded-lg border border-[#E7C9D2] bg-white"
                      >
                        {[1, 2, 3, 4, 5, 6].map((y) => (
                          <option key={y} value={y}>
                            Year {y}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#5C474E] mb-1">Bio</label>
                    <textarea
                      rows={3}
                      required
                      value={editProfileForm.bio}
                      onChange={(e) => setEditProfileForm((f) => ({ ...f, bio: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border border-[#E7C9D2] bg-white"
                    />
                  </div>
                  <label className="flex items-center gap-2 font-semibold text-[#5C474E]">
                    <input
                      type="checkbox"
                      checked={editProfileForm.isDiscoverable}
                      onChange={(e) =>
                        setEditProfileForm((f) => ({ ...f, isDiscoverable: e.target.checked }))
                      }
                      className="accent-[#7A1230]"
                    />
                    <span>Show student in Discovery</span>
                  </label>
                  <div>
                    <label className="block font-semibold text-[#1C1014] mb-1">
                      Reason for Content Edit (audit log)
                    </label>
                    <input
                      type="text"
                      required
                      value={editProfileForm.reason}
                      onChange={(e) =>
                        setEditProfileForm((f) => ({ ...f, reason: e.target.value }))
                      }
                      placeholder="e.g. Removed inappropriate bio language..."
                      className="w-full min-h-[38px] px-3 rounded-lg border border-[#E7C9D2] bg-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingStudentEdit}
                    className="min-h-[40px] px-4 rounded-xl bg-[#7A1230] text-white font-semibold"
                  >
                    {savingStudentEdit ? 'Saving...' : 'Save Moderated Profile'}
                  </button>
                </form>
              )}
            </div>

            {/* Student Photographs with Moderation Removal */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#5C474E]">
                Uploaded Photographs ({inspectedStudent.photos.length}/5)
              </p>
              {inspectedStudent.photos.length === 0 ? (
                <p className="text-xs text-[#8A737B]">No photographs uploaded.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {inspectedStudent.photos.map((photo, idx) => (
                    <div
                      key={idx}
                      className="relative aspect-square rounded-xl overflow-hidden border border-[#E7C9D2]"
                    >
                      <img src={photo} alt={`Student ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeStudentPhoto(inspectedStudent.student.id, idx)}
                        className="absolute bottom-1 left-1 right-1 py-1 rounded bg-[#DC2626]/90 text-white text-[10px] font-semibold"
                      >
                        Remove Photo
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Moderation Actions with Recorded Reason */}
            <div className="border-t border-[#F1DCE2] pt-4 space-y-3">
              <label className="block text-xs font-semibold text-[#1C1014]">
                Mandatory Moderation Reason (recorded in Admin Audit Logs)
              </label>
              <input
                type="text"
                value={moderationReason}
                onChange={(e) => setModerationReason(e.target.value)}
                placeholder="e.g. Policy violation, inappropriate image, verified appeal..."
                className="w-full min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-xs"
              />
              <div className="flex flex-wrap gap-2">
                {inspectedStudent.student.verificationStatus !== 'verified' && (
                  <button
                    type="button"
                    onClick={() => reviewVerification(inspectedStudent.student.id, 'approved')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#16A34A] text-white text-xs font-semibold"
                  >
                    Approve Registration
                  </button>
                )}
                {inspectedStudent.student.verificationStatus !== 'rejected' && (
                  <button
                    type="button"
                    onClick={() => reviewVerification(inspectedStudent.student.id, 'rejected')}
                    className="min-h-[40px] px-3.5 rounded-xl border border-[#D97706] text-[#B45309] text-xs font-semibold"
                  >
                    Reject Registration
                  </button>
                )}
                {inspectedStudent.student.status === 'active' ? (
                  <button
                    type="button"
                    onClick={() => moderateUser(inspectedStudent.student.id, 'suspend')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#D97706] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <UserX className="w-4 h-4" />
                    <span>Suspend Account</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => moderateUser(inspectedStudent.student.id, 'reinstate')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#16A34A] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <UserCheck className="w-4 h-4" />
                    <span>Reinstate Account</span>
                  </button>
                )}

                {confirmPermanentDeleteId !== inspectedStudent.student.id ? (
                  <button
                    type="button"
                    onClick={() => setConfirmPermanentDeleteId(inspectedStudent.student.id)}
                    className="min-h-[40px] px-3.5 rounded-xl border border-[#DC2626] text-[#DC2626] text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Permanently Remove</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => permanentlyRemoveAccount(inspectedStudent.student.id)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[#DC2626] text-white text-xs font-semibold"
                  >
                    Confirm Permanent Removal
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
