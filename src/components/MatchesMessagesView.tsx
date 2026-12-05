import { useEffect, useRef, useState } from 'react';
import {
  Send,
  Unlock,
  Smartphone,
  Ban,
  ShieldAlert,
  ArrowLeft,
  UserX,
  RefreshCw,
  Copy,
  Check,
  Clock,
  CheckCircle2,
  Phone,
  Video,
  Mic,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  CallLogItem,
  ConversationDetail,
  MatchSummary,
  PaymentTransaction,
} from '../types/ttu';
import { ActiveCallPeer } from '../hooks/useWebRTC';
import { Avatar } from './Avatar';

interface MatchesMessagesViewProps {
  currentUserId: number;
  selectedConversationId: number | null;
  onSelectConversation: (id: number | null) => void;
  wsTick: number;
  callRefreshTick: number;
  onStartCall: (peer: ActiveCallPeer, callType: 'audio' | 'video') => void;
}

interface KcbPaymentConfigStatus {
  environment: 'sandbox' | 'production';
  kcbEnv: 'sandbox' | 'production';
  accountConfigured: boolean;
  ipnPublicKeyConfigured: boolean;
  liveKcbIpnActive: boolean;
  unlockFeeKes: number;
}

export function MatchesMessagesView({
  currentUserId,
  selectedConversationId,
  onSelectConversation,
  wsTick,
  callRefreshTick,
  onStartCall,
}: MatchesMessagesViewProps) {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [loadingMatches, setLoadingMatches] = useState(true);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [callHistory, setCallHistory] = useState<CallLogItem[]>([]);
  const [loadingChat, setLoadingChat] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentFeedback, setPaymentFeedback] = useState<{
    type: 'success' | 'pending' | 'error';
    message: string;
  } | null>(null);

  // KCB M-Pesa Payment State (revealed only after all 5 free messages are exhausted)
  const [kcbConfig, setKcbConfig] = useState<KcbPaymentConfigStatus | null>(null);
  const [kcbDetails, setKcbDetails] = useState<{
    paybill: string;
    accountNumber: string | null;
  } | null>(null);
  const [showPayPanel, setShowPayPanel] = useState(false);
  const [initiatingKcb, setInitiatingKcb] = useState(false);
  const [activeKcbTx, setActiveKcbTx] = useState<PaymentTransaction | null>(null);
  const [receiptCodeInput, setReceiptCodeInput] = useState('');
  const [payerPhoneInput, setPayerPhoneInput] = useState('');
  const [submittingReceipt, setSubmittingReceipt] = useState(false);
  const [simulatingIpn, setSimulatingIpn] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Voice Note Recording State
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [uploadingVoice, setUploadingVoice] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordDurationRef = useRef<number>(0);
  const cancelRecordingFlagRef = useRef(false);

  // Report modal & loading guards
  const [reportMessageId, setReportMessageId] = useState<number | undefined>(undefined);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('Harassment or abusive message');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [blockingPartner, setBlockingPartner] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const skipAutoScrollRef = useRef(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  async function loadMatches() {
    try {
      const res = await apiRequest<{ matches: MatchSummary[] }>('/api/matches');
      setMatches(res.matches);
    } catch (err: any) {
      setError(err.message || 'Unable to load matches.');
    } finally {
      setLoadingMatches(false);
    }
  }

  async function loadCallHistory(convId: number) {
    try {
      const res = await apiRequest<{ calls: CallLogItem[] }>(`/api/calls/history/${convId}`);
      setCallHistory(res.calls);
    } catch {
      setCallHistory([]);
    }
  }

  async function loadConversation(convId: number) {
    setLoadingChat(true);
    setError(null);
    try {
      const [res] = await Promise.all([
        apiRequest<ConversationDetail>(`/api/conversations/${convId}?limit=100`),
        loadCallHistory(convId),
      ]);
      setDetail(res);
      if (res.myCounter.hasPaid) {
        setShowPayPanel(false);
      }
      await apiRequest(`/api/conversations/${convId}/read`, { method: 'POST' });
      loadMatches();
    } catch (err: any) {
      setError(err.message || 'Unable to load conversation.');
    } finally {
      setLoadingChat(false);
    }
  }

  async function loadOlderMessages() {
    if (!selectedConversationId || !detail || loadingOlder || !detail.hasMoreMessages) return;
    const oldest = detail.messages[0];
    if (!oldest) return;
    setLoadingOlder(true);
    setError(null);
    try {
      const res = await apiRequest<ConversationDetail>(
        `/api/conversations/${selectedConversationId}?limit=100&beforeId=${oldest.id}`
      );
      skipAutoScrollRef.current = true;
      setDetail((prev) => {
        if (!prev) return res;
        const existingIds = new Set(prev.messages.map((m) => m.id));
        const older = res.messages.filter((m) => !existingIds.has(m.id));
        return {
          ...prev,
          messages: [...older, ...prev.messages],
          hasMoreMessages: res.hasMoreMessages,
        };
      });
    } catch (err: any) {
      setError(err.message || 'Unable to load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    loadMatches();
    apiRequest<KcbPaymentConfigStatus>('/api/payments/config-status')
      .then(setKcbConfig)
      .catch(() => {});
  }, [wsTick]);

  useEffect(() => {
    if (selectedConversationId) {
      loadConversation(selectedConversationId);
      setPaymentFeedback(null);
      setActiveKcbTx(null);
      setKcbDetails(null);
      setShowPayPanel(false);
    } else {
      setDetail(null);
      setCallHistory([]);
      setKcbDetails(null);
      setShowPayPanel(false);
    }
  }, [selectedConversationId, wsTick, callRefreshTick]);

  useEffect(() => {
    if (skipAutoScrollRef.current) {
      skipAutoScrollRef.current = false;
      return;
    }
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [detail?.messages.length]);

  useEffect(() => {
    if (detail?.messagingState.requiresPayment && selectedConversationId) {
      openKcbUnlockInstructions();
    } else {
      setShowPayPanel(false);
      setKcbDetails(null);
    }
  }, [detail?.messagingState.requiresPayment, selectedConversationId]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function startVoiceNoteRecording() {
    if (!selectedConversationId || isRecordingVoice || uploadingVoice) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      recordChunksRef.current = [];
      cancelRecordingFlagRef.current = false;
      recordDurationRef.current = 0;

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const supportedMime = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      recorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        recordStreamRef.current = null;
        setIsRecordingVoice(false);

        const durationSec = Math.max(1, recordDurationRef.current);
        setRecordingSeconds(0);

        if (cancelRecordingFlagRef.current || recordChunksRef.current.length === 0) {
          return;
        }

        const blob = new Blob(recordChunksRef.current, {
          type: recorder.mimeType || supportedMime || 'audio/webm',
        });
        if (blob.size > 1_500_000) {
          setError('Voice note is too large (max 1.5 MB). Please record a shorter clip.');
          return;
        }

        setUploadingVoice(true);
        try {
          const audioDataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              typeof reader.result === 'string'
                ? resolve(reader.result)
                : reject(new Error('Audio encoding failed'));
            reader.onerror = () => reject(new Error('Audio encoding failed'));
            reader.readAsDataURL(blob);
          });

          await apiRequest(`/api/conversations/${selectedConversationId}/messages`, {
            method: 'POST',
            body: JSON.stringify({
              messageType: 'audio',
              audioDataUrl,
              audioDurationSec: durationSec,
            }),
          });
          await loadConversation(selectedConversationId);
        } catch (err: any) {
          setError(err?.message || 'Unable to send voice note.');
          await loadConversation(selectedConversationId);
        } finally {
          setUploadingVoice(false);
        }
      };

      recorder.start(250);
      setIsRecordingVoice(true);
      setRecordingSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        recordDurationRef.current += 1;
        setRecordingSeconds((s) => {
          const next = s + 1;
          if (next >= 120) {
            recorderRef.current?.stop();
          }
          return next;
        });
      }, 1000);
    } catch (err: any) {
      setError(err?.message || 'Microphone access denied.');
    }
  }

  function stopAndSendVoiceNote() {
    cancelRecordingFlagRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }

  function cancelVoiceNote() {
    cancelRecordingFlagRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }

  async function openKcbUnlockInstructions() {
    if (!selectedConversationId || initiatingKcb) return;
    if (!detail?.messagingState.requiresPayment) return;
    setShowPayPanel(true);
    setInitiatingKcb(true);
    setError(null);
    try {
      const res = await apiRequest<{
        transaction: PaymentTransaction;
        paybill: string;
        accountNumber: string | null;
        accountConfigured: boolean;
        amountKes: number;
        kcbEnv: 'sandbox' | 'production';
        liveKcbIpnActive: boolean;
      }>('/api/payments/kcb/initiate', {
        method: 'POST',
        body: JSON.stringify({ conversationId: selectedConversationId }),
      });
      setActiveKcbTx(res.transaction);
      setKcbDetails({
        paybill: res.paybill,
        accountNumber: res.accountNumber,
      });
      if (res.transaction.submittedReceiptCode) {
        setReceiptCodeInput(res.transaction.submittedReceiptCode);
      }
    } catch (err: any) {
      setShowPayPanel(false);
      setError(err.message || 'Unable to prepare KCB M-Pesa payment details.');
    } finally {
      setInitiatingKcb(false);
    }
  }

  async function copyToClipboard(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard permission fallback
    }
  }

  async function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedConversationId || !draft.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      await apiRequest(`/api/conversations/${selectedConversationId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: draft.trim() }),
      });
      setDraft('');
      await loadConversation(selectedConversationId);
    } catch (err: any) {
      setError(err.message || 'Message could not be sent.');
      await loadConversation(selectedConversationId);
    } finally {
      setSending(false);
    }
  }

  async function handleSubmitReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedConversationId || !receiptCodeInput.trim() || submittingReceipt) return;
    setSubmittingReceipt(true);
    setError(null);
    setPaymentFeedback(null);
    try {
      const res = await apiRequest<{
        verified: boolean;
        unlocked: boolean;
        status: string;
        transaction: PaymentTransaction;
        message: string;
      }>('/api/payments/kcb/submit-receipt', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: selectedConversationId,
          receiptCode: receiptCodeInput.trim(),
          phoneNumber: payerPhoneInput.trim(),
        }),
      });
      setActiveKcbTx(res.transaction);
      if (res.unlocked) {
        setPaymentFeedback({ type: 'success', message: res.message });
        setShowPayPanel(false);
        await loadConversation(selectedConversationId);
      } else {
        setPaymentFeedback({ type: 'pending', message: res.message });
      }
    } catch (err: any) {
      setPaymentFeedback({
        type: 'error',
        message: err.message || 'Unable to submit confirmation code.',
      });
    } finally {
      setSubmittingReceipt(false);
    }
  }

  async function handleSimulateKcbIpn() {
    if (!activeKcbTx?.id || simulatingIpn) return;
    setSimulatingIpn(true);
    setError(null);
    setPaymentFeedback(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        matched: boolean;
        receiptCode: string;
        hasPaid?: boolean;
        isFullyUnlocked: boolean;
      }>('/api/payments/sandbox/simulate-kcb-ipn', {
        method: 'POST',
        body: JSON.stringify({
          transactionId: activeKcbTx.id,
          receiptCode: receiptCodeInput.trim() || undefined,
        }),
      });
      if (res.hasPaid || res.isFullyUnlocked) {
        setPaymentFeedback({
          type: 'success',
          message: `Sandbox KCB BUNI IPN confirmed receipt ${res.receiptCode}. Your unlimited messaging is now unlocked!`,
        });
        setShowPayPanel(false);
        if (selectedConversationId) {
          await loadConversation(selectedConversationId);
        }
      }
    } catch (err: any) {
      setPaymentFeedback({
        type: 'error',
        message: err.message || 'Sandbox KCB IPN simulation failed.',
      });
    } finally {
      setSimulatingIpn(false);
    }
  }

  async function handleDisconnectOrReconnect(matchId: number, status: 'active' | 'disconnected') {
    try {
      await apiRequest(
        `/api/matches/${matchId}/${status === 'active' ? 'disconnect' : 'reconnect'}`,
        { method: 'POST' }
      );
      await loadMatches();
      if (selectedConversationId) {
        await loadConversation(selectedConversationId);
      }
    } catch (err: any) {
      setError(err.message || 'Match action failed.');
    }
  }

  async function handleBlockPartner() {
    if (!detail?.partner || blockingPartner) return;
    setBlockingPartner(true);
    try {
      await apiRequest('/api/safety/block', {
        method: 'POST',
        body: JSON.stringify({ targetUserId: detail.partner.userId }),
      });
      onSelectConversation(null);
      await loadMatches();
    } catch (err: any) {
      setError(err.message || 'Unable to block user.');
    } finally {
      setBlockingPartner(false);
    }
  }

  async function handleSubmitReport(e: React.FormEvent) {
    e.preventDefault();
    if (!detail?.partner || submittingReport) return;
    setSubmittingReport(true);
    try {
      await apiRequest('/api/safety/report', {
        method: 'POST',
        body: JSON.stringify({
          reportedUserId: detail.partner.userId,
          conversationId: detail.conversation.id,
          messageId: reportMessageId,
          reason: reportReason,
          details: reportDetails,
        }),
      });
      setShowReportModal(false);
      setReportMessageId(undefined);
      setReportDetails('');
    } catch (err: any) {
      setError(err.message || 'Unable to submit report.');
    } finally {
      setSubmittingReport(false);
    }
  }

  const effectivePaybill = activeKcbTx?.paybillNumber || kcbDetails?.paybill || '';
  const effectiveAccount = activeKcbTx?.accountNumber || kcbDetails?.accountNumber || '';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Match List */}
      <aside
        className={`lg:col-span-4 bg-white border border-[#F2DCE3] rounded-3xl overflow-hidden ${
          selectedConversationId ? 'hidden lg:block' : 'block'
        }`}
      >
        <div className="px-4 py-3.5 border-b border-[#F2DCE3] bg-[#FFF7F9] flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#1C1014]">
            Matches &amp; Messages
          </h2>
          <span className="text-xs text-[#8A737B] tabular-nums">
            {matches.length} total
          </span>
        </div>

        {loadingMatches ? (
          <div className="p-6 text-sm text-[#5C474E]">Loading matches...</div>
        ) : matches.length === 0 ? (
          <div className="p-6 text-sm text-[#5C474E]">
            No mutual matches yet. Visit Discover or Likes to connect with TTU students.
          </div>
        ) : (
          <div className="divide-y divide-[#F2DCE3]">
            {matches.map((m) => {
              const selected = m.conversationId === selectedConversationId;
              const used = m.myOutgoingCount ?? 0;
              return (
                <button
                  key={m.matchId}
                  type="button"
                  onClick={() => onSelectConversation(m.conversationId)}
                  className={`w-full text-left px-4 py-3.5 min-h-[68px] flex items-center gap-3 transition-colors ${
                    selected ? 'bg-[#FCE7F3]/75' : 'hover:bg-[#FFF7F9]'
                  }`}
                >
                  <Avatar src={m.partner.avatarUrl} name={m.partner.displayName} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-[#1C1014] truncate">
                        {m.partner.displayName}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-[#7A1230] shrink-0">
                        {m.myHasPaid
                          ? 'Unlocked'
                          : `${Math.max(0, m.freeQuotaLimit - used)}/${m.freeQuotaLimit} free`}
                      </span>
                    </div>
                    <p className="text-xs text-[#5C474E] truncate mt-0.5">
                      {m.status === 'disconnected'
                        ? 'Disconnected match'
                        : m.lastMessage
                          ? m.lastMessage.body
                          : 'Mutual match — say hello or call!'}
                    </p>
                  </div>
                  {m.unreadCount > 0 && (
                    <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#7A1230] text-white text-[11px] font-bold tabular-nums flex items-center justify-center">
                      {m.unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* Active Conversation Panel */}
      <section
        className={`lg:col-span-8 bg-white border border-[#F2DCE3] rounded-3xl overflow-hidden flex flex-col min-h-[560px] max-h-[82vh] ${
          !selectedConversationId ? 'hidden lg:flex' : 'flex'
        }`}
      >
        {!selectedConversationId ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-[#5C474E]">
            <p className="font-display text-lg font-bold text-[#1C1014]">
              Select a match to open private chat
            </p>
            <p className="text-sm mt-1 max-w-sm">
              Each student gets 5 free messages per conversation. After your 5 free texts, pay KSh 20 via KCB M-Pesa to unlock unlimited messaging for your account.
            </p>
          </div>
        ) : loadingChat && !detail ? (
          <div className="flex-1 flex items-center justify-center p-8 text-sm text-[#5C474E]">
            Loading private conversation...
          </div>
        ) : detail ? (
          <>
            {/* Conversation Header */}
            <div className="px-4 py-3 border-b border-[#F1DCE2] bg-[#FFF9FA] flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectConversation(null)}
                  className="lg:hidden min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#5C474E] hover:bg-white"
                  aria-label="Back to matches"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                {detail.partner && (
                  <>
                    <Avatar
                      src={detail.partner.avatarUrl}
                      name={detail.partner.displayName}
                      sizeClass="w-10 h-10 text-xs"
                    />
                    <div className="min-w-0">
                      <h3 className="font-display font-bold text-sm sm:text-base text-[#1C1014] truncate">
                        {detail.partner.displayName}
                      </h3>
                      <p className="text-xs text-[#5C474E] truncate">
                        {detail.myCounter.hasPaid ? (
                          <span className="inline-flex items-center gap-1 text-[#16A34A] font-medium">
                            <Unlock className="w-3.5 h-3.5" />
                            {detail.conversation.isPermanentlyUnlocked
                              ? 'Unlimited messaging unlocked for both users'
                              : 'Unlimited messaging unlocked for your account'}
                          </span>
                        ) : (
                          <span className="tabular-nums">
                            {detail.myCounter.remainingFreeMessages} of{' '}
                            {detail.myCounter.freeQuotaLimit} of your free messages left
                          </span>
                        )}
                      </p>
                    </div>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {detail.conversation.matchStatus === 'active' &&
                  !detail.conversation.isBlocked &&
                  detail.partner && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onStartCall(
                            {
                              conversationId: detail.conversation.id,
                              userId: detail.partner!.userId,
                              displayName: detail.partner!.displayName,
                              avatarUrl: detail.partner!.avatarUrl,
                            },
                            'audio'
                          )
                        }
                        className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E7C9D2] bg-white text-[#7A1230] hover:border-[#7A1230] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        title="Start voice call"
                        aria-label="Start voice call"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Voice</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onStartCall(
                            {
                              conversationId: detail.conversation.id,
                              userId: detail.partner!.userId,
                              displayName: detail.partner!.displayName,
                              avatarUrl: detail.partner!.avatarUrl,
                            },
                            'video'
                          )
                        }
                        className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E7C9D2] bg-[#FFF7F9] text-[#7A1230] hover:border-[#7A1230] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
                        title="Start video call"
                        aria-label="Start video call"
                      >
                        <Video className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Video</span>
                      </button>
                    </>
                  )}

                {detail.messagingState.requiresPayment &&
                  !detail.myCounter.hasPaid &&
                  detail.conversation.matchStatus === 'active' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (showPayPanel) {
                          setShowPayPanel(false);
                        } else {
                          openKcbUnlockInstructions();
                        }
                      }}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Smartphone className="w-3.5 h-3.5" />
                      <span>Pay KSh 20</span>
                    </button>
                  )}

                <button
                  type="button"
                  onClick={() =>
                    handleDisconnectOrReconnect(
                      detail.conversation.matchId,
                      detail.conversation.matchStatus
                    )
                  }
                  className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-[#E7C9D2] bg-white text-xs font-medium text-[#5C474E] hover:text-[#1C1014] flex items-center gap-1"
                  title={
                    detail.conversation.matchStatus === 'active'
                      ? 'Disconnect match'
                      : 'Reconnect match'
                  }
                >
                  {detail.conversation.matchStatus === 'active' ? (
                    <>
                      <UserX className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Disconnect</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Reconnect</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReportMessageId(undefined);
                    setShowReportModal(true);
                  }}
                  className="min-w-[38px] min-h-[38px] rounded-xl border border-[#E7C9D2] bg-white text-[#5C474E] hover:text-[#7A1230] flex items-center justify-center"
                  title="Report user (free)"
                >
                  <ShieldAlert className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleBlockPartner}
                  className="min-w-[38px] min-h-[38px] rounded-xl border border-[#E7C9D2] bg-white text-[#5C474E] hover:text-[#DC2626] flex items-center justify-center"
                  title="Block user (free)"
                >
                  <Ban className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Subtle recent call log strip (metadata only, visible to match participants only) */}
            {callHistory.length > 0 && (
              <div className="px-4 py-2 border-b border-[#F2DCE3] bg-[#FFF7F9] flex items-center justify-between gap-3 text-[11px] text-[#5C474E]">
                <span className="truncate">
                  Last {callHistory[0].callType} call:{' '}
                  <strong className="text-[#1C1014] capitalize">{callHistory[0].status}</strong>
                  {callHistory[0].durationSec > 0
                    ? ` · ${Math.floor(callHistory[0].durationSec / 60)}m ${callHistory[0].durationSec % 60}s`
                    : ''}
                </span>
                <span className="font-mono text-[#8A737B] shrink-0">
                  {new Date(callHistory[0].startedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            )}

            {error && (
              <div className="mx-4 mt-3 rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]">
                {error}
              </div>
            )}

            {paymentFeedback && (
              <div
                className={`mx-4 mt-3 rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2 ${
                  paymentFeedback.type === 'success'
                    ? 'border-[#16A34A]/30 bg-[#F0FDF4] text-[#166534]'
                    : paymentFeedback.type === 'pending'
                      ? 'border-[#D97706]/30 bg-[#FFFBEB] text-[#92400E]'
                      : 'border-[#DC2626]/30 bg-[#FEF2F2] text-[#991B1B]'
                }`}
              >
                {paymentFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <Clock className="w-4 h-4 shrink-0" />
                )}
                <span>{paymentFeedback.message}</span>
              </div>
            )}

            {/* Message History */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-white">
              {detail.hasMoreMessages && detail.messages.length > 0 && (
                <div className="flex justify-center pb-1">
                  <button
                    type="button"
                    disabled={loadingOlder}
                    onClick={loadOlderMessages}
                    className="min-h-[36px] px-4 rounded-xl border border-[#E7C9D2] bg-[#FFF9FA] hover:border-[#7A1230] text-xs font-semibold text-[#7A1230] disabled:opacity-50"
                  >
                    {loadingOlder ? 'Loading older messages...' : 'Load older messages'}
                  </button>
                </div>
              )}
              {detail.messages.length === 0 ? (
                <p className="text-center text-xs text-[#8A737B] py-8">
                  No messages yet. Start your conversation with up to 5 free messages!
                </p>
              ) : (
                detail.messages.map((msg) => {
                  const mine = msg.senderId === currentUserId;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                          mine
                            ? 'bg-[#7A1230] text-white rounded-br-sm'
                            : 'bg-[#FFF9FA] border border-[#F1DCE2] text-[#1C1014] rounded-bl-sm'
                        }`}
                      >
                        {msg.messageType === 'audio' && msg.audioDataUrl ? (
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5 text-xs font-semibold">
                              <Mic className="w-3.5 h-3.5 shrink-0" />
                              <span>Voice Note</span>
                              {msg.audioDurationSec ? (
                                <span className="font-mono tabular-nums opacity-85">
                                  · {Math.floor(msg.audioDurationSec / 60)}:
                                  {String(msg.audioDurationSec % 60).padStart(2, '0')}
                                </span>
                              ) : null}
                            </div>
                            <audio
                              controls
                              preload="metadata"
                              src={msg.audioDataUrl}
                              className="w-56 sm:w-64 max-w-full h-9"
                            />
                          </div>
                        ) : (
                          <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-1 text-[11px] text-[#8A737B] tabular-nums">
                        <span>
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {mine && <span>· {msg.deliveryStatus}</span>}
                        {!mine && (
                          <button
                            type="button"
                            onClick={() => {
                              setReportMessageId(msg.id);
                              setShowReportModal(true);
                            }}
                            className="hover:text-[#7A1230] underline"
                          >
                            Report
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {/* KCB M-Pesa Unlock Instructions Panel — visible ONLY once all 5 free messages are exhausted */}
            {showPayPanel &&
              detail.messagingState.requiresPayment &&
              !detail.myCounter.hasPaid &&
              effectivePaybill && (
              <div className="p-4 border-t border-[#F1DCE2] bg-[#FFF9FA] overflow-y-auto max-h-[52vh]">
                <div className="rounded-xl border border-[#7A1230]/25 bg-white p-4 space-y-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-display text-sm sm:text-base font-bold text-[#1C1014] flex items-center gap-1.5">
                        <Smartphone className="w-4 h-4 text-[#7A1230]" />
                        <span>Unlock Unlimited Chat — KCB M-Pesa (KSh 20)</span>
                      </h4>
                      <p className="text-xs text-[#5C474E] mt-1">
                        Each student pays KSh 20 after 5 free texts. A verified KSh 20 payment permanently unlocks unlimited messaging for your account with {detail.partner?.displayName || 'your match'}.
                      </p>
                    </div>
                    <span className="text-[11px] font-mono font-semibold text-[#7A1230] whitespace-nowrap">
                      {kcbConfig?.liveKcbIpnActive ? 'KCB BUNI IPN LIVE' : 'SANDBOX MODE'}
                    </span>
                  </div>

                  {/* Paybill, Account, Amount with Copy Buttons */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="rounded-xl border border-[#F1DCE2] bg-[#FFF9FA] p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[10px] uppercase tracking-wide text-[#8A737B] font-semibold">
                          Paybill Number
                        </p>
                        <p className="font-mono text-sm font-bold text-[#1C1014] tabular-nums">
                          {effectivePaybill}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyToClipboard('paybill', effectivePaybill)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E7C9D2] bg-white text-xs font-semibold text-[#7A1230] inline-flex items-center gap-1"
                      >
                        {copiedKey === 'paybill' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'paybill' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <div className="rounded-xl border border-[#F1DCE2] bg-[#FFF9FA] p-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] uppercase tracking-wide text-[#8A737B] font-semibold">
                          Account Number
                        </p>
                        <p className="font-mono text-sm font-bold text-[#1C1014] truncate">
                          {effectiveAccount || activeKcbTx?.reference || 'Preparing...'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!effectiveAccount && !activeKcbTx?.reference}
                        onClick={() =>
                          copyToClipboard(
                            'account',
                            effectiveAccount || activeKcbTx?.reference || ''
                          )
                        }
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E7C9D2] bg-white text-xs font-semibold text-[#7A1230] inline-flex items-center gap-1 shrink-0 disabled:opacity-40"
                      >
                        {copiedKey === 'account' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'account' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <div className="rounded-xl border border-[#F1DCE2] bg-[#FFF9FA] p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-[10px] uppercase tracking-wide text-[#8A737B] font-semibold">
                          Exact Amount
                        </p>
                        <p className="font-mono text-sm font-bold text-[#7A1230] tabular-nums">
                          KSh 20
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyToClipboard('amount', '20')}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E7C9D2] bg-white text-xs font-semibold text-[#7A1230] inline-flex items-center gap-1"
                      >
                        {copiedKey === 'amount' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey === 'amount' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>

                  {!kcbConfig?.accountConfigured && (
                    <div className="rounded-lg border border-[#D97706]/30 bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E]">
                      Server notice: <span className="font-mono">KCB_ACCOUNT_NUMBER</span> is not yet configured in server environment secrets. Configure KCB BUNI credentials before accepting live M-Pesa payments.
                    </div>
                  )}

                  {/* Step-by-step Lipa na M-Pesa guide */}
                  <div className="text-xs text-[#5C474E] space-y-1 bg-[#FFF9FA] border border-[#F1DCE2] rounded-xl p-3">
                    <p className="font-semibold text-[#1C1014]">How to pay via M-Pesa:</p>
                    <ol className="list-decimal list-inside space-y-0.5">
                      <li>Open Safaricom M-Pesa on your phone and select <strong>Lipa na M-Pesa</strong> &rarr; <strong>Pay Bill</strong>.</li>
                      <li>Enter Business Number <strong>{effectivePaybill}</strong>.</li>
                      <li>
                        Enter Account Number{' '}
                        <strong className="font-mono">
                          {effectiveAccount || 'Configured KCB Account Number'}
                        </strong>
                        {activeKcbTx?.reference && (
                          <>
                            {' '}(or ref <span className="font-mono">{activeKcbTx.reference}</span>)
                          </>
                        )}
                        .
                      </li>
                      <li>Enter exact Amount <strong>20</strong> and confirm with your M-Pesa PIN.</li>
                      <li>Enter your M-Pesa confirmation code below so KCB BUNI IPN can automatically reconcile and unlock your chat.</li>
                    </ol>
                  </div>

                  {/* Confirmation Code Submission Form */}
                  <form onSubmit={handleSubmitReceipt} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      required
                      minLength={6}
                      value={receiptCodeInput}
                      onChange={(e) => setReceiptCodeInput(e.target.value.toUpperCase())}
                      placeholder="M-Pesa Code (e.g. SJK8X2910Z)"
                      className="sm:col-span-5 min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-xs font-mono uppercase focus:outline-none focus:border-[#7A1230]"
                    />
                    <input
                      type="tel"
                      value={payerPhoneInput}
                      onChange={(e) => setPayerPhoneInput(e.target.value)}
                      placeholder="Payer Phone (07XXXXXXXX)"
                      className="sm:col-span-4 min-h-[42px] px-3 rounded-xl border border-[#E7C9D2] text-xs focus:outline-none focus:border-[#7A1230]"
                    />
                    <button
                      type="submit"
                      disabled={submittingReceipt}
                      className="sm:col-span-3 min-h-[42px] px-3 rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                    >
                      {submittingReceipt ? 'Checking IPN...' : 'Verify Receipt'}
                    </button>
                  </form>

                  <p className="text-[11px] text-[#8A737B]">
                    Security notice: Unverified receipt codes never unlock messaging. Unlock happens automatically when KCB BUNI IPN confirms receipt of KSh 20.
                  </p>

                  {/* Sandbox-only KCB BUNI IPN Simulator */}
                  {kcbConfig?.environment !== 'production' && activeKcbTx && (
                    <div className="pt-2 border-t border-[#F1DCE2] flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#7A1230]">
                        Sandbox KCB BUNI IPN Test Control (Disabled in Production):
                      </span>
                      <button
                        type="button"
                        disabled={simulatingIpn}
                        onClick={handleSimulateKcbIpn}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#16A34A] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {simulatingIpn ? 'Simulating KCB IPN...' : 'Simulate KCB IPN Confirmation (KSh 20)'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Composer */}
            <div className="p-4 border-t border-[#F1DCE2] bg-[#FFF9FA]">
              {detail.messagingState.allowed ? (
                isRecordingVoice ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#7A1230]/35 bg-white px-3.5 py-2">
                    <div className="flex items-center gap-2.5 text-xs font-semibold text-[#7A1230]">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626] animate-pulse" />
                      <span>Recording voice note</span>
                      <span className="font-mono tabular-nums text-[#1C1014]">
                        {Math.floor(recordingSeconds / 60)}:
                        {String(recordingSeconds % 60).padStart(2, '0')}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={cancelVoiceNote}
                        className="min-h-[38px] px-3 rounded-lg border border-[#E7C9D2] text-xs font-semibold text-[#5C474E] hover:text-[#DC2626] inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                      <button
                        type="button"
                        onClick={stopAndSendVoiceNote}
                        className="min-h-[38px] px-3.5 rounded-lg bg-[#7A1230] hover:bg-[#5E0D24] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Send Voice</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSendMessage} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={startVoiceNoteRecording}
                      disabled={sending || uploadingVoice}
                      className="min-h-[44px] min-w-[44px] rounded-xl border border-[#E7C9D2] bg-white hover:border-[#7A1230] text-[#7A1230] flex items-center justify-center shrink-0 disabled:opacity-50"
                      title="Record voice note"
                      aria-label="Record voice note"
                    >
                      <Mic className="w-4 h-4" />
                    </button>
                    <input
                      type="text"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder={
                        uploadingVoice
                          ? 'Sending voice note...'
                          : detail.myCounter.hasPaid
                            ? 'Write a message or tap mic for voice note...'
                            : `Write a message (${detail.myCounter.remainingFreeMessages} free left)...`
                      }
                      className="flex-1 min-h-[44px] px-4 rounded-xl bg-white border border-[#E7C9D2] text-sm focus:outline-none focus:border-[#7A1230]"
                    />
                    <button
                      type="submit"
                      disabled={sending || uploadingVoice || !draft.trim()}
                      className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" />
                      <span className="hidden sm:inline">Send</span>
                    </button>
                  </form>
                )
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#5C474E] py-1">
                  <span>{detail.messagingState.reason || 'Messaging is currently locked.'}</span>
                  {detail.messagingState.requiresPayment && !showPayPanel && (
                    <button
                      type="button"
                      onClick={openKcbUnlockInstructions}
                      className="min-h-[40px] px-4 rounded-xl bg-[#7A1230] text-white font-semibold shrink-0"
                    >
                      Pay KSh 20 to Unlock
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        ) : null}
      </section>

      {showReportModal && detail?.partner && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSubmitReport}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl p-6 space-y-4 border border-[#F1DCE2]"
          >
            <h3 className="font-display text-lg font-bold text-[#1C1014]">
              {reportMessageId
                ? 'Report Inappropriate Message'
                : `Report ${detail.partner.displayName}`}
            </h3>
            <div>
              <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                Reason
              </label>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#E7C9D2] text-sm"
              >
                <option>Harassment or abusive message</option>
                <option>Solicitation or spam</option>
                <option>Inappropriate or explicit content</option>
                <option>Impersonation or safety concern</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#5C474E] mb-1">
                Details (optional)
              </label>
              <textarea
                rows={3}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E7C9D2] text-sm"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#E7C9D2] text-sm font-semibold text-[#5C474E]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingReport}
                className="flex-1 min-h-[44px] rounded-xl bg-[#7A1230] text-white text-sm font-semibold disabled:opacity-50"
              >
                {submittingReport ? 'Submitting...' : 'Submit Free Report'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
