import { useEffect, useRef } from 'react';
import {
  Camera,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  ShieldCheck,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ActiveCallPeer, IncomingCallRequest, WebRTCCallStatus } from '../hooks/useWebRTC';
import { Avatar } from './Avatar';

interface VideoCallOverlayProps {
  status: WebRTCCallStatus;
  callType: 'audio' | 'video';
  peer: ActiveCallPeer | null;
  incomingRequest: IncomingCallRequest | null;
  statusNote: string | null;
  durationSec: number;
  isMuted: boolean;
  isCameraOn: boolean;
  facingMode: 'user' | 'environment';
  canSwitchCamera: boolean;
  speakerSupported: boolean;
  isSpeakerLoud: boolean;
  selectedSinkId: string;
  remoteMuted: boolean;
  remoteCameraOn: boolean;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  onConfirmStart: () => void;
  onCancelPrompt: () => void;
  onAcceptIncoming: (mode: 'match_offer' | 'audio_only') => void;
  onDeclineIncoming: () => void;
  onHangup: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
  onToggleSpeaker: () => void;
  onDismissBanner: () => void;
}

function formatDuration(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function VideoCallOverlay({
  status,
  callType,
  peer,
  incomingRequest,
  statusNote,
  durationSec,
  isMuted,
  isCameraOn,
  facingMode,
  canSwitchCamera,
  speakerSupported,
  isSpeakerLoud,
  selectedSinkId,
  remoteMuted,
  remoteCameraOn,
  localStream,
  remoteStream,
  onConfirmStart,
  onCancelPrompt,
  onAcceptIncoming,
  onDeclineIncoming,
  onHangup,
  onToggleMute,
  onToggleCamera,
  onSwitchCamera,
  onToggleSpeaker,
  onDismissBanner,
}: VideoCallOverlayProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  // Bind local camera stream
  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream || null;
      if (localStream) {
        localVideoRef.current.play().catch(() => {});
      }
    }
  }, [localStream, status, isCameraOn]);

  // Bind remote audio & video stream
  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream || null;
      if (remoteStream) {
        remoteVideoRef.current.play().catch(() => {});
      }
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream || null;
      if (remoteStream) {
        remoteAudioRef.current.play().catch(() => {});
      }
    }
  }, [remoteStream, status]);

  // Apply speaker sink selection when supported by browser
  useEffect(() => {
    const audioEl = remoteAudioRef.current as any;
    const videoEl = remoteVideoRef.current as any;
    if (selectedSinkId) {
      if (audioEl && typeof audioEl.setSinkId === 'function') {
        audioEl.setSinkId(selectedSinkId).catch(() => {});
      }
      if (videoEl && typeof videoEl.setSinkId === 'function') {
        videoEl.setSinkId(selectedSinkId).catch(() => {});
      }
    }
  }, [selectedSinkId, remoteStream]);

  // Always keep hidden audio element mounted during live call states for clean audio playback
  const isLiveStage =
    status === 'ringing_outgoing' || status === 'connecting' || status === 'connected';

  // 1. Pre-permission prompt before browser getUserMedia()
  if (status === 'permission_prompt' && peer) {
    return (
      <div className="fixed inset-0 z-50 bg-[#1C1014]/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
        <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-[#F2DCE3] p-6 space-y-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-[#FCE7F3] text-[#7A1230] flex items-center justify-center shrink-0">
                {callType === 'video' ? <Video className="w-6 h-6" /> : <Phone className="w-6 h-6" />}
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#1C1014]">
                  {callType === 'video' ? 'Start Video Call?' : 'Start Voice Call?'}
                </h3>
                <p className="text-xs text-[#5C474E]">
                  Calling {peer.displayName}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelPrompt}
              className="min-w-[40px] min-h-[40px] rounded-xl border border-[#E7C9D2] flex items-center justify-center text-[#5C474E]"
              aria-label="Cancel call setup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="rounded-2xl bg-[#FFF7F9] border border-[#F2DCE3] p-4 space-y-2 text-xs text-[#5C474E]">
            <p className="font-semibold text-[#1C1014] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#7A1230]" />
              <span>Device Access &amp; Call Privacy</span>
            </p>
            <p className="leading-relaxed">
              {callType === 'video'
                ? 'TTU Connect will request access to your microphone and camera for a live peer-to-peer call. If your camera is unavailable, it will automatically continue with voice audio.'
                : 'TTU Connect will request access to your microphone for a live peer-to-peer voice call.'}
            </p>
            <p className="text-[11px] text-[#7A1230]">
              Calls are never recorded, and live mic/camera indicators stay visible while active.
            </p>
          </div>

          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onCancelPrompt}
              className="flex-1 min-h-[46px] rounded-2xl border border-[#E7C9D2] bg-white text-sm font-semibold text-[#5C474E]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirmStart}
              className="flex-1 min-h-[46px] rounded-2xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              {callType === 'video' ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
              <span>Allow &amp; Call</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 2. Incoming Call Notification Overlay
  if (status === 'ringing_incoming' && incomingRequest) {
    return (
      <div className="fixed inset-x-0 top-3 sm:top-5 z-50 px-3 sm:px-4 flex justify-center pointer-events-none">
        <div className="pointer-events-auto w-full max-w-md rounded-3xl border border-[#7A1230]/35 bg-white shadow-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-3.5">
            <Avatar
              src={incomingRequest.callerAvatar}
              name={incomingRequest.callerName}
              sizeClass="w-14 h-14 text-base ring-4 ring-[#FCE7F3]"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#7A1230] flex items-center gap-1.5">
                {incomingRequest.callType === 'video' ? (
                  <>
                    <Video className="w-3.5 h-3.5" />
                    <span>Incoming Video Call</span>
                  </>
                ) : (
                  <>
                    <Phone className="w-3.5 h-3.5" />
                    <span>Incoming Voice Call</span>
                  </>
                )}
              </p>
              <p className="font-display text-lg font-bold text-[#1C1014] truncate">
                {incomingRequest.callerName}
              </p>
              <p className="text-[11px] text-[#5C474E]">
                Accepting requests{' '}
                {incomingRequest.callType === 'video' ? 'microphone & camera' : 'microphone'}{' '}
                access (unrecorded).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onDeclineIncoming}
              className="flex-1 min-h-[44px] px-3 rounded-2xl border border-[#DC2626] bg-white text-[#DC2626] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <PhoneOff className="w-4 h-4" />
              <span>Decline</span>
            </button>
            {incomingRequest.callType === 'video' && (
              <button
                type="button"
                onClick={() => onAcceptIncoming('audio_only')}
                className="min-h-[44px] px-3 rounded-2xl border border-[#E7C9D2] bg-[#FFF7F9] text-[#7A1230] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Phone className="w-4 h-4" />
                <span>Audio Only</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onAcceptIncoming('match_offer')}
              className="flex-1 min-h-[44px] px-3 rounded-2xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5"
            >
              {incomingRequest.callType === 'video' ? (
                <Video className="w-4 h-4" />
              ) : (
                <Phone className="w-4 h-4" />
              )}
              <span>Accept</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. Full-Screen Active Video / Voice Call Stage
  if (isLiveStage && peer) {
    const showRemoteVideo =
      callType === 'video' &&
      remoteCameraOn &&
      remoteStream &&
      remoteStream.getVideoTracks().length > 0;

    return (
      <div className="fixed inset-0 z-50 bg-[#1C1014] text-white flex flex-col justify-between overflow-hidden">
        <audio
          ref={remoteAudioRef}
          autoPlay
          playsInline
          muted={!isSpeakerLoud}
          className="hidden"
        />

        {/* Remote Video Layer (when active) */}
        {showRemoteVideo ? (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            muted={!isSpeakerLoud}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-b from-[#3A0A1A] via-[#220B13] to-[#14080D]" />
        )}

        <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/70 pointer-events-none" />

        {/* Top Header: Status + Privacy Active Hardware Indicators */}
        <header className="relative z-10 px-4 sm:px-6 pt-5 pb-3 flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-medium text-[#FBCFE8]">
              {callType === 'video' ? 'TTU Connect Video Call' : 'TTU Connect Voice Call'}
            </p>
            <h2 className="font-display text-2xl font-bold truncate">{peer.displayName}</h2>
            <p className="text-sm text-white/85 font-mono tabular-nums">
              {status === 'ringing_outgoing'
                ? 'Ringing...'
                : status === 'connecting'
                  ? 'Connecting secure peer audio...'
                  : formatDuration(durationSec)}
            </p>
            {statusNote && (
              <p className="text-xs text-[#FDE68A] max-w-sm leading-snug pt-0.5">
                {statusNote}
              </p>
            )}
          </div>

          {/* Active Mic / Camera Privacy Indicators */}
          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/50 border border-white/15 text-[11px] font-medium">
              {isMuted ? (
                <MicOff className="w-3.5 h-3.5 text-[#FCA5A5]" />
              ) : (
                <Mic className="w-3.5 h-3.5 text-[#86EFAC]" />
              )}
              <span>{isMuted ? 'Mic Muted' : 'Mic Active'}</span>
            </div>
            {(callType === 'video' || isCameraOn) && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/50 border border-white/15 text-[11px] font-medium">
                {isCameraOn ? (
                  <Camera className="w-3.5 h-3.5 text-[#86EFAC]" />
                ) : (
                  <VideoOff className="w-3.5 h-3.5 text-[#FCA5A5]" />
                )}
                <span>{isCameraOn ? 'Camera Active' : 'Camera Off'}</span>
              </div>
            )}
          </div>
        </header>

        {/* Center Voice Call Avatar or Remote Camera Off Notice */}
        {!showRemoteVideo && (
          <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 text-center gap-4">
            <Avatar
              src={peer.avatarUrl}
              name={peer.displayName}
              sizeClass="w-28 h-28 sm:w-32 sm:h-32 text-3xl ring-4 ring-[#FBCFE8]/35"
            />
            <div className="space-y-1">
              <p className="text-sm text-white/85">
                {status === 'connected'
                  ? remoteCameraOn
                    ? 'Voice audio connected'
                    : `${peer.displayName} turned off their camera`
                  : 'Waiting for match to connect...'}
              </p>
              {remoteMuted && status === 'connected' && (
                <p className="text-xs text-[#FBCFE8]">{peer.displayName}&apos;s microphone is muted</p>
              )}
            </div>
          </div>
        )}

        {/* Self-view Picture-in-Picture when local camera is active */}
        {isCameraOn && localStream && (
          <div className="relative z-10 self-end mx-4 mb-3 w-28 sm:w-36 aspect-[3/4] rounded-2xl overflow-hidden border-2 border-white/30 bg-black shadow-2xl">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover ${facingMode === 'user' ? 'scale-x-[-1]' : ''}`}
            />
          </div>
        )}

        {/* Bottom Controls */}
        <footer className="relative z-10 px-4 pb-7 pt-3 flex flex-col items-center gap-2.5">
          <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4 bg-black/45 backdrop-blur-md border border-white/15 rounded-3xl px-4 py-3">
            <button
              type="button"
              onClick={onToggleMute}
              className={`min-w-[52px] min-h-[52px] px-3.5 rounded-2xl flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                isMuted ? 'bg-white text-[#1C1014]' : 'bg-white/15 text-white hover:bg-white/25'
              }`}
              aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            >
              {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              <span>{isMuted ? 'Unmute' : 'Mute'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleCamera}
              className={`min-w-[52px] min-h-[52px] px-3.5 rounded-2xl flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                !isCameraOn
                  ? 'bg-white text-[#1C1014]'
                  : 'bg-white/15 text-white hover:bg-white/25'
              }`}
              aria-label={isCameraOn ? 'Turn camera off' : 'Turn camera on'}
            >
              {isCameraOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
              <span>{isCameraOn ? 'Cam On' : 'Cam Off'}</span>
            </button>

            {canSwitchCamera && isCameraOn && (
              <button
                type="button"
                onClick={onSwitchCamera}
                className="min-w-[52px] min-h-[52px] px-3.5 rounded-2xl bg-white/15 hover:bg-white/25 text-white flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors"
                aria-label="Switch front or rear camera"
              >
                <RefreshCw className="w-5 h-5" />
                <span>Flip</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleSpeaker}
              className={`min-w-[52px] min-h-[52px] px-3.5 rounded-2xl flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
                !isSpeakerLoud
                  ? 'bg-white text-[#1C1014]'
                  : 'bg-white/15 text-white hover:bg-white/25'
              }`}
              aria-label="Toggle speaker output"
              title={
                speakerSupported
                  ? 'Switch audio output device or mute speaker'
                  : 'Mute or unmute call playback audio'
              }
            >
              {isSpeakerLoud ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
              <span>{isSpeakerLoud ? 'Speaker' : 'Muted Out'}</span>
            </button>

            <button
              type="button"
              onClick={onHangup}
              className="min-w-[60px] min-h-[52px] px-5 rounded-2xl bg-[#DC2626] hover:bg-[#B91C1C] text-white flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors"
              aria-label="End call"
            >
              <PhoneOff className="w-5 h-5" />
              <span>End</span>
            </button>
          </div>
        </footer>
      </div>
    );
  }

  // 4. Terminal State Notice (declined / missed / failed / ended)
  if (
    (status === 'declined' ||
      status === 'missed' ||
      status === 'failed' ||
      status === 'ended') &&
    statusNote
  ) {
    const isError = status === 'failed' || status === 'declined' || status === 'missed';
    return (
      <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md rounded-2xl border border-[#F2DCE3] bg-white shadow-xl px-4 py-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className={`text-xs font-bold capitalize ${isError ? 'text-[#991B1B]' : 'text-[#7A1230]'}`}>
            {status === 'ended' ? 'Call Ended' : `Call ${status}`}
          </p>
          <p className="text-xs text-[#5C474E] truncate">{statusNote}</p>
        </div>
        <button
          type="button"
          onClick={onDismissBanner}
          className="min-w-[36px] min-h-[36px] rounded-xl border border-[#E7C9D2] text-[#5C474E] flex items-center justify-center shrink-0"
          aria-label="Dismiss call status"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return null;
}
