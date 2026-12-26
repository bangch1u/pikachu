import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

interface PeerEntry {
  pc: RTCPeerConnection;
  audioEl: HTMLAudioElement;
  pendingCandidates: RTCIceCandidateInit[];
  remoteDescSet: boolean;
  analyser?: AnalyserNode;
  source?: MediaStreamAudioSourceNode;
  dataArray?: Uint8Array<ArrayBuffer>;
}

interface UseVoiceChatOptions {
  socketRef: React.MutableRefObject<Socket | null>;
  roomId: string | null;
  myToken: string;
  peerTokens: string[];
  socketConnected: boolean;
}

export function useVoiceChat({
  socketRef,
  roomId,
  myToken,
  peerTokens,
  socketConnected,
}: UseVoiceChatOptions) {
  const [micEnabled, setMicEnabled] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [speakingTokens, setSpeakingTokens] = useState<Record<string, boolean>>({});
  const [peerMicStates, setPeerMicStates] = useState<Record<string, boolean>>({});
  const [mutedPeers, setMutedPeers] = useState<Record<string, boolean>>({});

  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const micEnabledRef = useRef(false);
  const mutedPeersRef = useRef<Record<string, boolean>>({});
  const audioCtxRef = useRef<AudioContext | null>(null);
  const localAnalyserRef = useRef<{
    analyser: AnalyserNode;
    source: MediaStreamAudioSourceNode;
    dataArray: Uint8Array<ArrayBuffer>;
  } | null>(null);

  useEffect(() => {
    micEnabledRef.current = micEnabled;
  }, [micEnabled]);

  useEffect(() => {
    mutedPeersRef.current = mutedPeers;
    peersRef.current.forEach((entry, token) => {
      entry.audioEl.muted = Boolean(mutedPeers[token]);
    });
  }, [mutedPeers]);

  const getAudioCtx = useCallback((): AudioContext | null => {
    if (typeof window === "undefined") return null;
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (Ctx) {
        audioCtxRef.current = new Ctx();
      }
    }
    if (audioCtxRef.current?.state === "suspended") {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const attachAnalyserToEntry = useCallback(
    (entry: PeerEntry, stream: MediaStream) => {
      const ctx = getAudioCtx();
      if (!ctx) return;
      try {
        entry.source?.disconnect();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const dataArray = new Uint8Array(
          new ArrayBuffer(analyser.frequencyBinCount)
        );
        entry.source = source;
        entry.analyser = analyser;
        entry.dataArray = dataArray;
      } catch {
        // Ignore AudioContext analyser errors on restricted devices
      }
    },
    [getAudioCtx]
  );

  const cleanupPeer = useCallback((peerToken: string) => {
    const entry = peersRef.current.get(peerToken);
    if (!entry) return;
    try {
      entry.source?.disconnect();
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
      entry.audioEl.pause();
      entry.audioEl.srcObject = null;
    } catch {
      // Ignore cleanup errors
    }
    peersRef.current.delete(peerToken);
    setSpeakingTokens((prev) => {
      if (!prev[peerToken]) return prev;
      const next = { ...prev };
      delete next[peerToken];
      return next;
    });
  }, []);

  const stopLocalMic = useCallback(() => {
    if (localAnalyserRef.current) {
      try {
        localAnalyserRef.current.source.disconnect();
      } catch {
        // Ignore
      }
      localAnalyserRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    peersRef.current.forEach((entry) => {
      const audioSender = entry.pc
        .getSenders()
        .find((s) => s.track?.kind === "audio" || s.track === null);
      if (audioSender) {
        audioSender.replaceTrack(null).catch(() => {});
      }
    });
    setMicEnabled(false);
    setSpeakingTokens((prev) => {
      if (!prev[myToken]) return prev;
      return { ...prev, [myToken]: false };
    });
  }, [myToken]);

  const createPeerConnection = useCallback(
    (peerToken: string): PeerEntry => {
      const existing = peersRef.current.get(peerToken);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      const audioEl = document.createElement("audio");
      audioEl.autoplay = true;
      audioEl.setAttribute("playsinline", "true");
      audioEl.muted = Boolean(mutedPeersRef.current[peerToken]);

      const entry: PeerEntry = {
        pc,
        audioEl,
        pendingCandidates: [],
        remoteDescSet: false,
      };

      const localTrack = localStreamRef.current?.getAudioTracks()[0] ?? null;
      const transceiver = pc.addTransceiver("audio", {
        direction: "sendrecv",
      });
      if (localTrack && localStreamRef.current) {
        transceiver.sender.replaceTrack(localTrack).catch(() => {});
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate && socketRef.current) {
          socketRef.current.emit("voice_ice_candidate", {
            token: myToken,
            targetToken: peerToken,
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams[0] || new MediaStream([ev.track]);
        audioEl.srcObject = stream;
        audioEl.play().catch(() => {});
        attachAnalyserToEntry(entry, stream);
      };

      peersRef.current.set(peerToken, entry);
      return entry;
    },
    [attachAnalyserToEntry, myToken, socketRef]
  );

  // Maintain P2P Mesh for all peers currently in the room
  useEffect(() => {
    if (!roomId || !socketConnected) {
      Array.from(peersRef.current.keys()).forEach(cleanupPeer);
      stopLocalMic();
      setPeerMicStates({});
      return;
    }

    const activeSet = new Set(peerTokens);
    // Remove peers who left the room
    Array.from(peersRef.current.keys()).forEach((token) => {
      if (!activeSet.has(token)) {
        cleanupPeer(token);
      }
    });

    // Create connections for new peers; deterministic initiator (myToken < peerToken) sends offer
    peerTokens.forEach((peerToken) => {
      if (!peerToken || peerToken === myToken) return;
      if (peersRef.current.has(peerToken)) return;

      const entry = createPeerConnection(peerToken);
      if (myToken < peerToken) {
        entry.pc
          .createOffer()
          .then((offer) => entry.pc.setLocalDescription(offer).then(() => offer))
          .then((offer) => {
            socketRef.current?.emit("voice_offer", {
              token: myToken,
              targetToken: peerToken,
              sdp: offer,
            });
          })
          .catch(() => {});
      }
    });
  }, [
    cleanupPeer,
    createPeerConnection,
    myToken,
    peerTokens,
    roomId,
    socketConnected,
    socketRef,
    stopLocalMic,
  ]);

  // Listen to WebRTC Signaling events over Socket.IO
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !socketConnected) return;

    const onOffer = async (data: {
      fromToken: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      if (!data?.fromToken || !data?.sdp) return;
      const entry = createPeerConnection(data.fromToken);
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        entry.remoteDescSet = true;
        for (const cand of entry.pendingCandidates) {
          await entry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        entry.pendingCandidates = [];

        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        socket.emit("voice_answer", {
          token: myToken,
          targetToken: data.fromToken,
          sdp: answer,
        });
      } catch {
        // Ignore transient signaling race
      }
    };

    const onAnswer = async (data: {
      fromToken: string;
      sdp: RTCSessionDescriptionInit;
    }) => {
      if (!data?.fromToken || !data?.sdp) return;
      const entry = peersRef.current.get(data.fromToken);
      if (!entry) return;
      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        entry.remoteDescSet = true;
        for (const cand of entry.pendingCandidates) {
          await entry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        entry.pendingCandidates = [];
      } catch {
        // Ignore
      }
    };

    const onIceCandidate = async (data: {
      fromToken: string;
      candidate: RTCIceCandidateInit;
    }) => {
      if (!data?.fromToken || !data?.candidate) return;
      const entry = peersRef.current.get(data.fromToken);
      if (!entry) return;
      if (entry.remoteDescSet) {
        await entry.pc
          .addIceCandidate(new RTCIceCandidate(data.candidate))
          .catch(() => {});
      } else {
        entry.pendingCandidates.push(data.candidate);
      }
    };

    const onPeerState = (data: { token: string; micEnabled: boolean }) => {
      if (!data?.token) return;
      setPeerMicStates((prev) => ({ ...prev, [data.token]: data.micEnabled }));
    };

    socket.on("voice_offer", onOffer);
    socket.on("voice_answer", onAnswer);
    socket.on("voice_ice_candidate", onIceCandidate);
    socket.on("voice_peer_state", onPeerState);

    return () => {
      socket.off("voice_offer", onOffer);
      socket.off("voice_answer", onAnswer);
      socket.off("voice_ice_candidate", onIceCandidate);
      socket.off("voice_peer_state", onPeerState);
    };
  }, [createPeerConnection, myToken, socketConnected, socketRef]);

  // Live speaking level detector (VAD) every 120ms
  useEffect(() => {
    if (!roomId) return;
    const timer = window.setInterval(() => {
      const updates: Record<string, boolean> = {};
      let changed = false;

      // Local mic speaking check
      if (micEnabledRef.current && localAnalyserRef.current) {
        const { analyser, dataArray } = localAnalyserRef.current;
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
        const avg = sum / dataArray.length;
        updates[myToken] = avg > 14;
      } else {
        updates[myToken] = false;
      }

      // Remote peers speaking check
      peersRef.current.forEach((entry, token) => {
        if (entry.analyser && entry.dataArray && !entry.audioEl.muted) {
          entry.analyser.getByteFrequencyData(entry.dataArray);
          let sum = 0;
          for (let i = 0; i < entry.dataArray.length; i++) {
            sum += entry.dataArray[i];
          }
          const avg = sum / entry.dataArray.length;
          updates[token] = avg > 12;
        } else {
          updates[token] = false;
        }
      });

      setSpeakingTokens((prev) => {
        for (const k of Object.keys(updates)) {
          if (Boolean(prev[k]) !== Boolean(updates[k])) {
            changed = true;
            break;
          }
        }
        return changed ? { ...prev, ...updates } : prev;
      });
    }, 120);

    return () => window.clearInterval(timer);
  }, [myToken, roomId]);

  const toggleMic = useCallback(async () => {
    setVoiceError(null);

    if (micEnabledRef.current) {
      stopLocalMic();
      socketRef.current?.emit("voice_state", {
        token: myToken,
        micEnabled: false,
      });
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError("Trình duyệt không hỗ trợ micro (cần HTTPS).");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      localStreamRef.current = stream;
      const track = stream.getAudioTracks()[0];

      // Attach local analyser for speaking indicator
      const ctx = getAudioCtx();
      if (ctx) {
        try {
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          localAnalyserRef.current = {
            analyser,
            source,
            dataArray: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
          };
        } catch {
          // Ignore
        }
      }

      // Push track into all existing P2P connections without renegotiation
      peersRef.current.forEach((entry) => {
        const sender = entry.pc
          .getSenders()
          .find((s) => s.track?.kind === "audio" || s.track === null);
        if (sender && track) {
          sender.replaceTrack(track).catch(() => {});
        }
      });

      setMicEnabled(true);
      socketRef.current?.emit("voice_state", {
        token: myToken,
        micEnabled: true,
      });
    } catch {
      setVoiceError("Không thể truy cập micro. Hãy cấp quyền Micro trên trình duyệt.");
    }
  }, [getAudioCtx, myToken, socketRef, stopLocalMic]);

  const toggleMutePeer = useCallback((peerToken: string) => {
    setMutedPeers((prev) => ({ ...prev, [peerToken]: !prev[peerToken] }));
  }, []);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      Array.from(peersRef.current.keys()).forEach(cleanupPeer);
      stopLocalMic();
    };
  }, [cleanupPeer, stopLocalMic]);

  return {
    micEnabled,
    voiceError,
    speakingTokens,
    peerMicStates,
    mutedPeers,
    toggleMic,
    toggleMutePeer,
  };
}
