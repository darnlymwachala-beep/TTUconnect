import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Home,
  Compass,
  Heart,
  MessageCircle,
  Bell,
  User,
  LogOut,
} from 'lucide-react';
import { ApiError, apiRequest, getMemoryAuthToken, setMemoryAuthToken } from './lib/api';
import {
  CallSignalPacket,
  IncomingLikeItem,
  MatchSummary,
  NotificationItem,
  StudentProfile,
  StudentVerificationRecord,
  UserAccount,
} from './types/ttu';
import { LandingAuthView } from './components/LandingAuthView';
import { HomeView } from './components/HomeView';
import { DiscoverView } from './components/DiscoverView';
import { LikesView } from './components/LikesView';
import { MatchesMessagesView } from './components/MatchesMessagesView';
import { NotificationsView } from './components/NotificationsView';
import { ProfileSafetyView } from './components/ProfileSafetyView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { VideoCallOverlay } from './components/VideoCallOverlay';
import { LaunchScreen, TtuHeartLogo } from './components/LaunchScreen';
import { useWebRTC } from './hooks/useWebRTC';

type AppTab = 'home' | 'discover' | 'likes' | 'matches' | 'profile' | 'notifications';

function isAdminRouteActive(): boolean {
  return (
    window.location.pathname.startsWith('/admin') ||
    window.location.hash === '#admin'
  );
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [maintenanceBanner, setMaintenanceBanner] = useState('');
  const [portalMode, setPortalMode] = useState<'student' | 'admin'>(() =>
    isAdminRouteActive() ? 'admin' : 'student'
  );
  const [user, setUser] = useState<UserAccount | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [verification, setVerification] = useState<StudentVerificationRecord | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [tab, setTab] = useState<AppTab>('home');
  const [selectedConversationId, setSelectedConversationId] = useState<number | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [incomingLikesCount, setIncomingLikesCount] = useState(0);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [wsTick, setWsTick] = useState(0);
  const [callRefreshTick, setCallRefreshTick] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const callListenersRef = useRef<Set<(pkt: CallSignalPacket) => void>>(new Set());

  const sendWsSignal = useCallback(
    (msg: {
      event: string;
      conversationId: number;
      callLogId?: number | null;
      callType?: 'audio' | 'video';
      reason?: string;
      payload?: unknown;
    }): boolean => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify(msg));
        return true;
      }
      return false;
    },
    []
  );

  const subscribeCallEvents = useCallback((cb: (pkt: CallSignalPacket) => void) => {
    callListenersRef.current.add(cb);
    return () => {
      callListenersRef.current.delete(cb);
    };
  }, []);

  const webrtc = useWebRTC({
    isAuthenticated: Boolean(user && portalMode === 'student'),
    sendWsSignal,
    subscribeCallEvents,
    onCallLogged: () => setCallRefreshTick((c) => c + 1),
  });

  async function refreshSession(isInitialBoot = false) {
    if (isInitialBoot) {
      setBooting(true);
      setBootError(null);
    }
    const startMs = Date.now();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);
    try {
      const health = await apiRequest<{
        status: string;
        maintenanceBanner?: string;
      }>('/api/health', { signal: controller.signal });
      setMaintenanceBanner(health.maintenanceBanner || '');

      try {
        const res = await apiRequest<{
          user: UserAccount;
          profile: StudentProfile | null;
          verification: StudentVerificationRecord | null;
          isAdmin: boolean;
        }>('/api/auth/me', { signal: controller.signal });
        setUser(res.user);
        setProfile(res.profile);
        setVerification(res.verification);
        setIsAdmin(res.isAdmin);
        if (res.isAdmin && isAdminRouteActive()) {
          setPortalMode('admin');
        }
      } catch (authErr) {
        if (authErr instanceof ApiError && authErr.status === 401) {
          setUser(null);
          setProfile(null);
          setVerification(null);
          setIsAdmin(false);
        } else {
          throw authErr;
        }
      }
    } catch (err: any) {
      if (isInitialBoot) {
        const isAbort = err?.name === 'AbortError';
        setBootError(
          isAbort
            ? 'Connection timed out while starting TTU Connect. Check your network and tap Retry.'
            : err?.message || 'Unable to connect to TTU Connect servers. Please check your internet connection.'
        );
      }
      setUser(null);
      setProfile(null);
      setVerification(null);
      setIsAdmin(false);
    } finally {
      window.clearTimeout(timer);
      if (isInitialBoot) {
        const elapsed = Date.now() - startMs;
        const remaining = Math.max(0, 550 - elapsed);
        if (remaining > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, remaining));
        }
        setBooting(false);
      }
    }
  }

  async function loadAlertsAndBadges() {
    if (!user) return;
    try {
      const [notifRes, likesRes, matchesRes] = await Promise.all([
        apiRequest<{ notifications: NotificationItem[] }>('/api/safety/notifications'),
        apiRequest<{ likes: IncomingLikeItem[] }>('/api/discovery/incoming-likes').catch(
          () => ({ likes: [] })
        ),
        apiRequest<{ matches: MatchSummary[] }>('/api/matches').catch(() => ({ matches: [] })),
      ]);
      setNotifications(notifRes.notifications);
      setIncomingLikesCount(likesRes.likes.length);
      setUnreadMessagesCount(
        matchesRes.matches.reduce((sum, m) => sum + (m.unreadCount || 0), 0)
      );
    } catch {
      // ignore transient notification errors
    }
  }

  useEffect(() => {
    refreshSession(true);

    const onHashOrPop = () => {
      if (isAdminRouteActive()) {
        setPortalMode('admin');
      }
    };
    window.addEventListener('hashchange', onHashOrPop);
    window.addEventListener('popstate', onHashOrPop);
    return () => {
      window.removeEventListener('hashchange', onHashOrPop);
      window.removeEventListener('popstate', onHashOrPop);
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    loadAlertsAndBadges();
  }, [user, wsTick]);

  // Real-time WebSocket connection for messages, matches, social, payments, notifications & WebRTC signaling
  useEffect(() => {
    if (!user) return;
    const token = getMemoryAuthToken();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = token
      ? `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`
      : `${proto}//${window.location.host}/ws`;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closedByCleanup = false;

    const connect = () => {
      socket = new WebSocket(wsUrl);
      wsRef.current = socket;
      socket.onmessage = (ev) => {
        try {
          const pkt = JSON.parse(String(ev.data)) as CallSignalPacket;
          if (pkt && typeof pkt.event === 'string' && pkt.event.startsWith('call:')) {
            for (const listener of callListenersRef.current) {
              listener(pkt);
            }
            return;
          }
        } catch {
          // fall through to refresh tick
        }
        setWsTick((t) => t + 1);
      };
      socket.onclose = () => {
        if (wsRef.current === socket) {
          wsRef.current = null;
        }
        if (!closedByCleanup) {
          reconnectTimer = window.setTimeout(connect, 3000);
        }
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      socket?.close();
      wsRef.current = null;
    };
  }, [user?.id]);

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear local session regardless
    }
    setMemoryAuthToken(null);
    setUser(null);
    setProfile(null);
    setVerification(null);
    setIsAdmin(false);
    setSelectedConversationId(null);
    setTab('home');
  }

  function openAdminPortal() {
    window.location.hash = '#admin';
    setPortalMode('admin');
  }

  function exitAdminPortal() {
    if (window.location.pathname.startsWith('/admin')) {
      window.history.replaceState({}, '', '/');
    } else {
      window.location.hash = '';
    }
    setPortalMode('student');
  }

  if (booting || bootError) {
    return (
      <LaunchScreen
        error={bootError}
        onRetry={() => refreshSession(true)}
      />
    );
  }

  // Separate secure Administrator Portal (never exposed in ordinary student navigation)
  if (portalMode === 'admin') {
    return (
      <>
        <AdminDashboardView
          currentUser={user}
          isAuthenticatedAdmin={Boolean(user && isAdmin)}
          onAdminAuthenticated={(payload) => {
            setUser(payload.user);
            setProfile(payload.profile);
            setVerification(payload.verification);
            setIsAdmin(payload.isAdmin);
          }}
          onSignOut={handleLogout}
          onBackToStudentApp={exitAdminPortal}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!user) {
    return (
      <>
        <LandingAuthView
          onAuthenticated={(payload) => {
            setUser(payload.user);
            setProfile(payload.profile);
            setVerification(payload.verification);
            setIsAdmin(payload.isAdmin);
            setTab('home');
          }}
          onOpenAdminPortal={openAdminPortal}
        />
        <OfflineIndicator />
      </>
    );
  }

  const unreadNotifications = notifications.filter((n) => !n.isRead).length;

  const navItems: Array<{
    id: AppTab;
    label: string;
    Icon: typeof Home;
    badge?: number;
  }> = [
    { id: 'home', label: 'Home', Icon: Home },
    { id: 'discover', label: 'Discover', Icon: Compass },
    { id: 'likes', label: 'Likes', Icon: Heart, badge: incomingLikesCount },
    { id: 'matches', label: 'Messages', Icon: MessageCircle, badge: unreadMessagesCount },
    { id: 'profile', label: 'Profile', Icon: User },
  ];

  return (
    <div className="min-h-screen bg-white text-[#1C1014] flex flex-col">
      {/* Top Header Bar: 3 clean zones (Brand · 5 Student Nav Links · Alerts + Install + Sign Out) */}
      <header className="sticky top-0 z-30 border-b border-[#F2DCE3] bg-white/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-[54px] md:h-16 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={() => setTab('home')}
            className="font-display text-lg md:text-xl font-bold tracking-tight text-[#7A1230] whitespace-nowrap shrink-0 inline-flex items-center gap-2"
          >
            <TtuHeartLogo className="w-7 h-7 shrink-0" />
            <span>TTU Connect</span>
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#5C474E]">
            {navItems.map(({ id, label, badge }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`whitespace-nowrap shrink-0 transition-colors inline-flex items-center gap-1.5 ${
                    active ? 'text-[#7A1230] font-semibold' : 'hover:text-[#1C1014]'
                  }`}
                >
                  <span>{label}</span>
                  {badge && badge > 0 ? (
                    <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#FCE7F3] text-[#7A1230] text-[10px] font-bold tabular-nums flex items-center justify-center">
                      {badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setTab('notifications')}
              className={`relative min-h-[38px] min-w-[38px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                tab === 'notifications'
                  ? 'border-[#7A1230] bg-[#FCE7F3] text-[#7A1230]'
                  : 'border-[#E7C9D2] bg-white text-[#5C474E] hover:border-[#7A1230] hover:text-[#7A1230]'
              }`}
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifications > 0 && (
                <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-[#7A1230] text-white text-[10px] font-bold tabular-nums flex items-center justify-center">
                  {unreadNotifications}
                </span>
              )}
            </button>

            <PWAInstallButton variant="header" />

            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E7C9D2] hover:border-[#7A1230] text-xs font-semibold text-[#5C474E] hover:text-[#7A1230] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Global WebRTC Video & Voice Calling Overlay (works across all 5 tabs) */}
      <VideoCallOverlay
        status={webrtc.status}
        callType={webrtc.callType}
        peer={webrtc.peer}
        incomingRequest={webrtc.incomingRequest}
        statusNote={webrtc.statusNote}
        durationSec={webrtc.durationSec}
        isMuted={webrtc.isMuted}
        isCameraOn={webrtc.isCameraOn}
        facingMode={webrtc.facingMode}
        canSwitchCamera={webrtc.canSwitchCamera}
        speakerSupported={webrtc.speakerSupported}
        isSpeakerLoud={webrtc.isSpeakerLoud}
        selectedSinkId={webrtc.selectedSinkId}
        remoteMuted={webrtc.remoteMuted}
        remoteCameraOn={webrtc.remoteCameraOn}
        localStream={webrtc.localStream}
        remoteStream={webrtc.remoteStream}
        onConfirmStart={webrtc.confirmStartCall}
        onCancelPrompt={webrtc.cancelPermissionPrompt}
        onAcceptIncoming={webrtc.acceptIncomingCall}
        onDeclineIncoming={webrtc.declineIncomingCall}
        onHangup={webrtc.hangupCall}
        onToggleMute={webrtc.toggleMute}
        onToggleCamera={webrtc.toggleCamera}
        onSwitchCamera={webrtc.switchCamera}
        onToggleSpeaker={webrtc.toggleSpeakerMode}
        onDismissBanner={webrtc.dismissOutcomeBanner}
      />

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 pb-24 md:pb-10">
        {maintenanceBanner && (
          <div className="mb-4 rounded-2xl border border-[#F2DCE3] bg-[#FFF7F9] px-4 py-2.5 text-xs font-medium text-[#7A1230]">
            {maintenanceBanner}
          </div>
        )}
        {tab === 'home' && (
          <HomeView
            currentUserId={user.id}
            currentProfile={profile}
            verificationStatus={user.verificationStatus}
            wsTick={wsTick}
            onOpenDiscover={() => setTab('discover')}
            onOpenProfile={() => setTab('profile')}
          />
        )}

        {tab === 'discover' && (
          <DiscoverView
            verificationStatus={user.verificationStatus}
            onMatchCreated={(convId) => {
              setSelectedConversationId(convId);
              setTab('matches');
            }}
            onOpenProfile={() => setTab('profile')}
          />
        )}

        {tab === 'likes' && (
          <LikesView
            verificationStatus={user.verificationStatus}
            wsTick={wsTick}
            onMatchCreated={(convId) => {
              loadAlertsAndBadges();
              setSelectedConversationId(convId);
              setTab('matches');
            }}
            onOpenDiscover={() => setTab('discover')}
            onOpenProfile={() => setTab('profile')}
          />
        )}

        {tab === 'matches' && (
          <MatchesMessagesView
            currentUserId={user.id}
            selectedConversationId={selectedConversationId}
            onSelectConversation={setSelectedConversationId}
            wsTick={wsTick}
            callRefreshTick={callRefreshTick}
            onStartCall={webrtc.requestCall}
          />
        )}

        {tab === 'notifications' && (
          <NotificationsView
            notifications={notifications}
            onRefresh={loadAlertsAndBadges}
            onOpenConversation={(convId) => {
              setSelectedConversationId(convId);
              setTab('matches');
            }}
          />
        )}

        {tab === 'profile' && (
          <ProfileSafetyView
            user={user}
            profile={profile}
            verification={verification}
            onProfileUpdated={(updated) => {
              setProfile(updated);
              refreshSession();
            }}
            onAccountDeleted={() => {
              setMemoryAuthToken(null);
              setUser(null);
              setProfile(null);
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (Thumb-Zone Navigation, 5 core student destinations) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#F2DCE3] pb-safe">
        <div className="grid grid-cols-5 h-14 items-center">
          {navItems.map(({ id, label, Icon, badge }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                  active ? 'text-[#7A1230] font-semibold' : 'text-[#5C474E]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="truncate">{label}</span>
                {badge && badge > 0 ? (
                  <span className="absolute top-1 right-3 min-w-[16px] h-4 px-1 rounded-full bg-[#7A1230] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                    {badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>
      <OfflineIndicator />
    </div>
  );
}
