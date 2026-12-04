import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import { CallSignalPacket } from '../types/ttu';

export type WebRTCCallStatus =
  | 'idle'
  | 'permission_prompt'
  | 'ringing_outgoing'
  | 'ringing_incoming'
  | 'connecting'
  | 'connected'
  | 'ended'
  | 'declined'
  | 'missed'
  | 'failed';

export interface ActiveCallPeer {
  conversationId: number;
  userId?: number;
  displayName: string;
  avatarUrl: string;
}

export interface IncomingCallRequest {
  conversationId: number;
  fromUserId: number;
  callLogId: number | null;
  callType: 'audio' | 'video';
  callerName: string;
  callerAvatar: string;
  offer: RTCSessionDescriptionInit;
}

interface UseWebRTCParams {
  isAuthenticated: boolean;
  sendWsSignal: (msg: {
    event: string;
    conversationId: number;
    callLogId?: number | null;
    callType?: 'audio' | 'video';
    reason?: string;
    payload?: unknown;
  }) => boolean;
  subscribeCallEvents: (cb: (pkt: CallSignalPacket) => void) => () => void;
  onCallLogged?: () => void;
}

const RING_TIMEOUT_MS = 35_000;

export function useWebRTC({
  isAuthenticated,
  sendWsSignal,
  subscribeCallEvents,
  onCallLogged,
}: UseWebRTCParams) {
  const [status, setStatus] = useState<WebRTCCallStatus>('idle');
  const [callType, setCallType] = useState<'audio' | 'video'>('audio');
  const [peer, setPeer] = useState<ActiveCallPeer | null>(null);
  const [incomingRequest, setIncomingRequest] = useState<IncomingCallRequest | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState(0);

  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [canSwitchCamera, setCanSwitchCamera] = useState(false);
  const [speakerSupported, setSpeakerSupported] = useState(false);
  const [isSpeakerLoud, setIsSpeakerLoud] = useState(true);
  const [speakerDevices, setSpeakerDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedSinkId, setSelectedSinkId] = useState<string>('');

  const [remoteMuted, setRemoteMuted] = useState(false);
  const [remoteCameraOn, setRemoteCameraOn] = useState(true);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const iceQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const activeConvIdRef = useRef<number | null>(null);
  const activeCallLogIdRef = useRef<number | null>(null);
  const activeCallTypeRef = useRef<'audio' | 'video'>('audio');
  const ringTimerRef = useRef<number | null>(null);
  const statusRef = useRef<WebRTCCallStatus>('idle');
  const incomingRef = useRef<IncomingCallRequest | null>(null);

  statusRef.current = status;
  incomingRef.current = incomingRequest;

  const clearRingTimeout = useCallback(() => {
    if (ringTimerRef.current !== null) {
      window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = null;
    }
  }, []);

  const stopMediaTracks = useCallback(() => {
    if (localStreamRef.current) {
      for (const t of localStreamRef.current.getTracks()) {
        try {
          t.stop();
        } catch {
          // ignore track stop failure
        }
      }
      localStreamRef.current = null;
    }
    setLocalStream(null);
    remoteStreamRef.current = null;
    setRemoteStream(null);
  }, []);

  const teardownConnection = useCallback(() => {
    clearRingTimeout();
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // ignore close errors
      }
      pcRef.current = null;
    }
    stopMediaTracks();
    iceQueueRef.current = [];
    activeConvIdRef.current = null;
    activeCallLogIdRef.current = null;
    setIsMuted(false);
    setIsCameraOn(false);
    setRemoteMuted(false);
    setRemoteCameraOn(true);
    setIncomingRequest(null);
  }, [clearRingTimeout, stopMediaTracks]);

  const finishWithTerminalStatus = useCallback(
    (terminal: 'ended' | 'declined' | 'missed' | 'failed', note: string) => {
      teardownConnection();
      setStatus(terminal);
      setStatusNote(note);
      onCallLogged?.();
    },
    [onCallLogged, teardownConnection]
  );

  // Duration timer while connected
  useEffect(() => {
    if (status !== 'connected') {
      setDurationSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setDurationSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [status]);

  // Detect audio output switching & multi-camera support
  const inspectMediaCapabilities = useCallback(async () => {
    try {
      const protoAny = HTMLMediaElement.prototype as any;
      setSpeakerSupported(typeof protoAny.setSinkId === 'function');
      if (navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');
        const audioOutputs = devices.filter((d) => d.kind === 'audiooutput');
        setCanSwitchCamera(videoInputs.length > 1 || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent));
        setSpeakerDevices(audioOutputs);
      }
    } catch {
      // ignore enumeration errors
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      inspectMediaCapabilities();
    } else {
      teardownConnection();
      setStatus('idle');
      setPeer(null);
      setStatusNote(null);
    }
  }, [isAuthenticated, inspectMediaCapabilities, teardownConnection]);

  async function fetchIceServers(): Promise<RTCIceServer[]> {
    try {
      const res = await apiRequest<{ iceServers: RTCIceServer[] }>('/api/calls/ice-servers');
      if (Array.isArray(res.iceServers) && res.iceServers.length > 0) {
        return res.iceServers;
      }
    } catch {
      // fall back to Google STUN servers
    }
    return [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ];
  }

  async function acquireUserMedia(requestedType: 'audio' | 'video'): Promise<{
    stream: MediaStream;
    actualType: 'audio' | 'video';
    fallbackNotice?: string;
  }> {
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      throw new Error('This browser does not support WebRTC voice or video calling.');
    }

    if (requestedType === 'video') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: {
            facingMode: 'user',
            width: { ideal: 640, max: 1280 },
            height: { ideal: 480, max: 720 },
          },
        });
        return { stream, actualType: 'video' };
      } catch (videoErr: any) {
        // Graceful fallback to voice-only if camera fails on low-end/permission-limited device
        const audioOnlyStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
        return {
          stream: audioOnlyStream,
          actualType: 'audio',
          fallbackNotice:
            videoErr?.name === 'NotAllowedError'
              ? 'Camera permission was declined — continuing as voice call.'
              : 'Camera unavailable on this device — continuing as voice call.',
        };
      }
    }

    const audioStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    return { stream: audioStream, actualType: 'audio' };
  }

  function createPeerConnection(conversationId: number, iceServers: RTCIceServer[]) {
    const pc = new RTCPeerConnection({ iceServers });

    const inboundStream = new MediaStream();
    remoteStreamRef.current = inboundStream;
    setRemoteStream(inboundStream);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendWsSignal({
          event: 'call:ice',
          conversationId,
          callLogId: activeCallLogIdRef.current,
          callType: activeCallTypeRef.current,
          payload: ev.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (ev) => {
      if (ev.streams && ev.streams[0]) {
        remoteStreamRef.current = ev.streams[0];
        setRemoteStream(ev.streams[0]);
      } else if (ev.track) {
        inboundStream.addTrack(ev.track);
        setRemoteStream(new MediaStream(inboundStream.getTracks()));
      }
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') {
        clearRingTimeout();
        setStatus('connected');
      } else if (state === 'failed') {
        if (activeConvIdRef.current) {
          sendWsSignal({
            event: 'call:hangup',
            conversationId: activeConvIdRef.current,
            callLogId: activeCallLogIdRef.current,
            callType: activeCallTypeRef.current,
            reason: 'ICE connection failed',
          });
        }
        finishWithTerminalStatus(
          'failed',
          'Connection dropped due to network or NAT traversal restrictions.'
        );
      } else if (state === 'closed') {
        if (statusRef.current === 'connected' || statusRef.current === 'connecting') {
          finishWithTerminalStatus('ended', 'Call ended.');
        }
      }
    };

    pcRef.current = pc;
    return pc;
  }

  // Step 1 for outgoing call: Show explicit pre-permission prompt before calling getUserMedia()
  const requestCall = useCallback(
    (target: ActiveCallPeer, requestedType: 'audio' | 'video') => {
      if (
        statusRef.current !== 'idle' &&
        statusRef.current !== 'ended' &&
        statusRef.current !== 'declined' &&
        statusRef.current !== 'missed' &&
        statusRef.current !== 'failed'
      ) {
        return;
      }
      setStatusNote(null);
      setPeer(target);
      setCallType(requestedType);
      activeCallTypeRef.current = requestedType;
      setStatus('permission_prompt');
    },
    []
  );

  // Step 2 for outgoing call: User explicitly confirmed hardware permission in pre-prompt
  const confirmStartCall = useCallback(async () => {
    if (!peer || statusRef.current !== 'permission_prompt') return;

    const targetConvId = peer.conversationId;
    const requestedType = callType;
    setStatusNote(null);

    try {
      const [{ stream, actualType, fallbackNotice }, iceServers] = await Promise.all([
        acquireUserMedia(requestedType),
        fetchIceServers(),
      ]);

      await inspectMediaCapabilities();

      localStreamRef.current = stream;
      setLocalStream(stream);
      setCallType(actualType);
      activeCallTypeRef.current = actualType;
      setIsCameraOn(actualType === 'video' && stream.getVideoTracks().length > 0);
      setIsMuted(false);
      setFacingMode('user');
      setRemoteCameraOn(actualType === 'video');
      if (fallbackNotice) {
        setStatusNote(fallbackNotice);
      }

      activeConvIdRef.current = targetConvId;
      setStatus('ringing_outgoing');

      const pc = createPeerConnection(targetConvId, iceServers);
      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sent = sendWsSignal({
        event: 'call:offer',
        conversationId: targetConvId,
        callType: actualType,
        payload: offer,
      });

      if (!sent) {
        finishWithTerminalStatus('failed', 'Live connection is offline. Reconnect and try again.');
        return;
      }

      clearRingTimeout();
      ringTimerRef.current = window.setTimeout(() => {
        if (statusRef.current === 'ringing_outgoing' && activeConvIdRef.current === targetConvId) {
          sendWsSignal({
            event: 'call:missed',
            conversationId: targetConvId,
            callLogId: activeCallLogIdRef.current,
            callType: activeCallTypeRef.current,
            reason: 'No answer after 35 seconds',
          });
          finishWithTerminalStatus('missed', `${peer.displayName} did not answer.`);
        }
      }, RING_TIMEOUT_MS);
    } catch (err: any) {
      finishWithTerminalStatus(
        'failed',
        err?.message || 'Microphone or camera permission was denied.'
      );
    }
  }, [
    peer,
    callType,
    sendWsSignal,
    finishWithTerminalStatus,
    clearRingTimeout,
    inspectMediaCapabilities,
  ]);

  const cancelPermissionPrompt = useCallback(() => {
    setStatus('idle');
    setPeer(null);
    setStatusNote(null);
  }, []);

  // Accept incoming call (supports both full video and audio-only fallback)
  const acceptIncomingCall = useCallback(
    async (mode: 'match_offer' | 'audio_only' = 'match_offer') => {
      const req = incomingRef.current;
      if (!req) return;

      const desiredType: 'audio' | 'video' =
        mode === 'audio_only' ? 'audio' : req.callType;

      try {
        setStatus('connecting');
        const [{ stream, actualType, fallbackNotice }, iceServers] = await Promise.all([
          acquireUserMedia(desiredType),
          fetchIceServers(),
        ]);

        await inspectMediaCapabilities();

        localStreamRef.current = stream;
        setLocalStream(stream);
        setCallType(actualType);
        activeCallTypeRef.current = actualType;
        setIsCameraOn(actualType === 'video' && stream.getVideoTracks().length > 0);
        setIsMuted(false);
        setFacingMode('user');
        setRemoteCameraOn(req.callType === 'video');
        if (fallbackNotice) {
          setStatusNote(fallbackNotice);
        }

        activeConvIdRef.current = req.conversationId;
        activeCallLogIdRef.current = req.callLogId;

        const pc = createPeerConnection(req.conversationId, iceServers);
        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }

        await pc.setRemoteDescription(new RTCSessionDescription(req.offer));
        for (const candidate of iceQueueRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
        }
        iceQueueRef.current = [];

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        sendWsSignal({
          event: 'call:answer',
          conversationId: req.conversationId,
          callLogId: req.callLogId,
          callType: actualType,
          payload: answer,
        });

        sendWsSignal({
          event: 'call:media-state',
          conversationId: req.conversationId,
          callLogId: req.callLogId,
          payload: {
            muted: false,
            videoEnabled: actualType === 'video' && stream.getVideoTracks().length > 0,
          },
        });

        setIncomingRequest(null);
      } catch (err: any) {
        sendWsSignal({
          event: 'call:reject',
          conversationId: req.conversationId,
          callLogId: req.callLogId,
          callType: req.callType,
          reason: 'Media device access unavailable',
        });
        finishWithTerminalStatus(
          'failed',
          err?.message || 'Microphone or camera permission was denied.'
        );
      }
    },
    [sendWsSignal, finishWithTerminalStatus, inspectMediaCapabilities]
  );

  const declineIncomingCall = useCallback(() => {
    const req = incomingRef.current;
    if (req) {
      sendWsSignal({
        event: 'call:reject',
        conversationId: req.conversationId,
        callLogId: req.callLogId,
        callType: req.callType,
        reason: 'Declined by recipient',
      });
    }
    teardownConnection();
    setStatus('idle');
    setPeer(null);
  }, [sendWsSignal, teardownConnection]);

  const hangupCall = useCallback(() => {
    if (activeConvIdRef.current) {
      sendWsSignal({
        event: 'call:hangup',
        conversationId: activeConvIdRef.current,
        callLogId: activeCallLogIdRef.current,
        callType: activeCallTypeRef.current,
        reason: 'Ended by user',
      });
    }
    finishWithTerminalStatus('ended', 'Call ended.');
  }, [sendWsSignal, finishWithTerminalStatus]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMuted;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    setIsMuted(nextMuted);
    if (activeConvIdRef.current) {
      sendWsSignal({
        event: 'call:media-state',
        conversationId: activeConvIdRef.current,
        callLogId: activeCallLogIdRef.current,
        payload: { muted: nextMuted, videoEnabled: isCameraOn },
      });
    }
  }, [isMuted, isCameraOn, sendWsSignal]);

  const toggleCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!stream) return;

    const videoTracks = stream.getVideoTracks();
    if (videoTracks.length > 0) {
      const nextOn = !isCameraOn;
      for (const track of videoTracks) {
        track.enabled = nextOn;
      }
      setIsCameraOn(nextOn);
      if (activeConvIdRef.current) {
        sendWsSignal({
          event: 'call:media-state',
          conversationId: activeConvIdRef.current,
          callLogId: activeCallLogIdRef.current,
          payload: { muted: isMuted, videoEnabled: nextOn },
        });
      }
      return;
    }

    // If started audio-only or without video track, attempt adding a camera track if user turns camera on
    if (pc && navigator.mediaDevices?.getUserMedia) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode },
        });
        const camTrack = camStream.getVideoTracks()[0];
        if (camTrack) {
          stream.addTrack(camTrack);
          setLocalStream(new MediaStream(stream.getTracks()));
          const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (videoSender) {
            await videoSender.replaceTrack(camTrack);
          } else {
            pc.addTrack(camTrack, stream);
          }
          setIsCameraOn(true);
          setCallType('video');
          activeCallTypeRef.current = 'video';
          if (activeConvIdRef.current) {
            sendWsSignal({
              event: 'call:media-state',
              conversationId: activeConvIdRef.current,
              callLogId: activeCallLogIdRef.current,
              payload: { muted: isMuted, videoEnabled: true },
            });
          }
        }
      } catch {
        setStatusNote('Unable to activate camera on this device.');
      }
    }
  }, [facingMode, isCameraOn, isMuted, sendWsSignal]);

  const switchCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!stream || !pc || !navigator.mediaDevices?.getUserMedia) return;

    const nextMode: 'user' | 'environment' = facingMode === 'user' ? 'environment' : 'user';
    try {
      const nextCamStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { exact: nextMode },
        },
      }).catch(() =>
        navigator.mediaDevices.getUserMedia({
          video: { facingMode: nextMode },
        })
      );

      const nextTrack = nextCamStream.getVideoTracks()[0];
      if (!nextTrack) return;

      nextTrack.enabled = isCameraOn;

      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(nextTrack);
      }

      for (const oldTrack of stream.getVideoTracks()) {
        stream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      stream.addTrack(nextTrack);
      setLocalStream(new MediaStream(stream.getTracks()));
      setFacingMode(nextMode);
    } catch {
      setStatusNote('Switching camera is not supported on this device.');
    }
  }, [facingMode, isCameraOn]);

  const toggleSpeakerMode = useCallback(() => {
    if (!speakerSupported && speakerDevices.length <= 1) {
      setIsSpeakerLoud((prev) => !prev);
      return;
    }
    if (speakerDevices.length > 1) {
      const idx = speakerDevices.findIndex((d) => d.deviceId === selectedSinkId);
      const next = speakerDevices[(idx + 1) % speakerDevices.length];
      setSelectedSinkId(next.deviceId);
    }
    setIsSpeakerLoud((prev) => !prev);
  }, [selectedSinkId, speakerDevices, speakerSupported]);

  const dismissOutcomeBanner = useCallback(() => {
    setStatus('idle');
    setPeer(null);
    setStatusNote(null);
  }, []);

  // Subscribe to all WebRTC signaling packets over WebSocket
  useEffect(() => {
    const unsubscribe = subscribeCallEvents(async (pkt) => {
      const convId = Number(pkt.data?.conversationId);
      if (!convId) return;

      if (pkt.event === 'call:ringing') {
        if (activeConvIdRef.current === convId && pkt.data?.callLogId) {
          activeCallLogIdRef.current = Number(pkt.data.callLogId);
        }
        return;
      }

      if (pkt.event === 'call:offer') {
        const busy =
          statusRef.current === 'ringing_outgoing' ||
          statusRef.current === 'ringing_incoming' ||
          statusRef.current === 'connecting' ||
          statusRef.current === 'connected' ||
          Boolean(pcRef.current);

        if (busy) {
          sendWsSignal({
            event: 'call:busy',
            conversationId: convId,
            callLogId: pkt.data?.callLogId ?? null,
            callType: pkt.data?.callType || 'audio',
            reason: 'Recipient is currently in another call',
          });
          return;
        }

        if (pkt.data?.payload) {
          const reqType: 'audio' | 'video' = pkt.data?.callType === 'video' ? 'video' : 'audio';
          const callerName = pkt.data?.callerName || 'Your match';
          const callerAvatar = pkt.data?.callerAvatar || '';
          setStatusNote(null);
          setCallType(reqType);
          activeCallTypeRef.current = reqType;
          setPeer({
            conversationId: convId,
            userId: pkt.data?.fromUserId,
            displayName: callerName,
            avatarUrl: callerAvatar,
          });
          setIncomingRequest({
            conversationId: convId,
            fromUserId: Number(pkt.data?.fromUserId || 0),
            callLogId: pkt.data?.callLogId ? Number(pkt.data.callLogId) : null,
            callType: reqType,
            callerName,
            callerAvatar,
            offer: pkt.data.payload,
          });
          setStatus('ringing_incoming');
        }
        return;
      }

      if (pkt.event === 'call:answer') {
        if (pcRef.current && activeConvIdRef.current === convId && pkt.data?.payload) {
          clearRingTimeout();
          if (pkt.data?.callLogId) {
            activeCallLogIdRef.current = Number(pkt.data.callLogId);
          }
          setStatus('connecting');
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(pkt.data.payload));
          for (const candidate of iceQueueRef.current) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
          }
          iceQueueRef.current = [];
        }
        return;
      }

      if (pkt.event === 'call:ice') {
        if (pkt.data?.payload) {
          if (pcRef.current && pcRef.current.remoteDescription) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(pkt.data.payload)).catch(() => {});
          } else {
            iceQueueRef.current.push(pkt.data.payload);
          }
        }
        return;
      }

      if (pkt.event === 'call:media-state') {
        if (activeConvIdRef.current === convId && pkt.data?.payload) {
          if (typeof pkt.data.payload.muted === 'boolean') {
            setRemoteMuted(pkt.data.payload.muted);
          }
          if (typeof pkt.data.payload.videoEnabled === 'boolean') {
            setRemoteCameraOn(pkt.data.payload.videoEnabled);
          }
        }
        return;
      }

      if (pkt.event === 'call:reject' || pkt.event === 'call:busy') {
        if (activeConvIdRef.current === convId || incomingRef.current?.conversationId === convId) {
          finishWithTerminalStatus(
            'declined',
            pkt.event === 'call:busy'
              ? 'Your match is currently on another call.'
              : 'Call was declined.'
          );
        }
        return;
      }

      if (pkt.event === 'call:missed') {
        if (incomingRef.current?.conversationId === convId || activeConvIdRef.current === convId) {
          finishWithTerminalStatus('missed', 'Call was not answered.');
        }
        return;
      }

      if (pkt.event === 'call:hangup') {
        if (activeConvIdRef.current === convId || incomingRef.current?.conversationId === convId) {
          finishWithTerminalStatus('ended', 'Call ended.');
        }
        return;
      }

      if (pkt.event === 'call:error') {
        if (
          activeConvIdRef.current === convId ||
          statusRef.current === 'ringing_outgoing' ||
          statusRef.current === 'connecting'
        ) {
          finishWithTerminalStatus(
            'failed',
            pkt.data?.reason || 'Call could not be completed.'
          );
        }
      }
    });
    return unsubscribe;
  }, [clearRingTimeout, finishWithTerminalStatus, sendWsSignal, subscribeCallEvents]);

  useEffect(() => {
    return () => {
      teardownConnection();
    };
  }, [teardownConnection]);

  return {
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
    speakerDevices,
    selectedSinkId,
    remoteMuted,
    remoteCameraOn,
    localStream,
    remoteStream,
    requestCall,
    confirmStartCall,
    cancelPermissionPrompt,
    acceptIncomingCall,
    declineIncomingCall,
    hangupCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    toggleSpeakerMode,
    dismissOutcomeBanner,
  };
}
