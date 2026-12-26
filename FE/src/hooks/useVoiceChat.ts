import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ],
};

interface PeerEntry {
  pc: RTCPeerConnection;
  transceiver: RTCRtpTransceiver | null;
  audioEl: HTMLAudioElement;
  remoteStream: MediaStream;
  offerId: string;
  pendingCandidates: RTCIceCandidateInit[];
  remoteDescSet: boolean;
  disconnectTimer?: number;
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
  const offerTimersRef = useRef<Map<string, number>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const micEnabledRef = useRef(false);
  const mutedPeersRef = useRef<Record<string, boolean>>({});
  const peerTokensRef = useRef<string[]>(peerTokens);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const localAnalyserRef = useRef<{
    analyser: AnalyserNode;
    source: MediaStreamAudioSourceNode;
    dataArray: Uint8Array<ArrayBuffer>;
  } | null>(null);

  useEffect(() => {
    peerTokensRef.current = peerTokens;
  }, [peerTokens]);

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

  const tryPlayAllPeerAudio = useCallback(() => {
    peersRef.current.forEach((entry) => {
      if (entry.audioEl.srcObject && entry.audioEl.paused) {
        entry.audioEl.play().catch(() => {});
      }
    });
  }, []);

  const attachAnalyserToEntry = useCallback(
    (entry: PeerEntry, stream: MediaStream) => {
      if (stream.getAudioTracks().length === 0) return;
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
    const pendingTimer = offerTimersRef.current.get(peerToken);
    if (pendingTimer !== undefined) {
      window.clearTimeout(pendingTimer);
      offerTimersRef.current.delete(peerToken);
    }

    const entry = peersRef.current.get(peerToken);
    if (!entry) return;
    if (entry.disconnectTimer !== undefined) {
      window.clearTimeout(entry.disconnectTimer);
    }
    try {
      entry.source?.disconnect();
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
      entry.audioEl.pause();
      entry.audioEl.srcObject = null;
      entry.audioEl.remove();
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

  const getActiveSender = (entry: PeerEntry): RTCRtpSender | null => {
    if (entry.transceiver?.sender) {
      return entry.transceiver.sender;
    }
    const associated = entry.pc
      .getTransceivers()
      .find((t) => t.mid !== null && t.receiver.track?.kind === "audio");
    if (associated?.sender) {
      return associated.sender;
    }
    return entry.pc.getSenders()[0] ?? null;
  };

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
      const audioSender = getActiveSender(entry);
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

  const scheduleInitiatorOfferRef = useRef<
    (peerToken: string, delayMs?: number) => void
  >(() => {});

  const buildBasePeerEntry = useCallback(
    (peerToken: string, offerId: string): PeerEntry => {
      // Always clean up any previous connection for this peer first
      cleanupPeer(peerToken);

      const pc = new RTCPeerConnection(RTC_CONFIG);
      const audioEl = document.createElement("audio");
      audioEl.autoplay = true;
      audioEl.volume = 1.0;
      (audioEl as HTMLAudioElement & { playsInline: boolean }).playsInline = true;
      audioEl.setAttribute("playsinline", "true");
      audioEl.setAttribute("webkit-playsinline", "true");
      audioEl.style.display = "none";
      audioEl.muted = Boolean(mutedPeersRef.current[peerToken]);
      if (typeof document !== "undefined" && document.body) {
        document.body.appendChild(audioEl);
      }

      const entry: PeerEntry = {
        pc,
        transceiver: null,
        audioEl,
        remoteStream: new MediaStream(),
        offerId,
        pendingCandidates: [],
        remoteDescSet: false,
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && socketRef.current) {
          socketRef.current.emit("voice_ice_candidate", {
            token: myToken,
            targetToken: peerToken,
            candidate: ev.candidate.toJSON(),
            offerId,
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream =
          ev.streams && ev.streams[0] ? ev.streams[0] : entry.remoteStream;
        if (stream === entry.remoteStream) {
          const exists = stream
            .getTracks()
            .some((existing) => existing.id === ev.track.id);
          if (!exists) {
            stream.addTrack(ev.track);
          }
        }

        if (audioEl.srcObject !== stream) {
          audioEl.srcObject = stream;
        }
        audioEl
          .play()
          .then(() => {
            attachAnalyserToEntry(entry, stream);
          })
          .catch(() => {
            // If autoplay is blocked until next tap, still attach analyser when ctx resumes
            attachAnalyserToEntry(entry, stream);
          });

        ev.track.onunmute = () => {
          if (audioEl.paused) {
            audioEl.play().catch(() => {});
          }
          attachAnalyserToEntry(entry, stream);
        };
      };

      pc.oniceconnectionstatechange = () => {
        const state = pc.iceConnectionState;
        if (state === "connected" || state === "completed") {
          if (entry.disconnectTimer !== undefined) {
            window.clearTimeout(entry.disconnectTimer);
            entry.disconnectTimer = undefined;
          }
          if (audioEl.srcObject && audioEl.paused) {
            audioEl.play().catch(() => {});
          }
        } else if (myToken < peerToken) {
          // Deterministic initiator automatically heals failed/dropped ICE
          if (state === "failed") {
            scheduleInitiatorOfferRef.current(peerToken, 300);
          } else if (state === "disconnected") {
            if (entry.disconnectTimer !== undefined) {
              window.clearTimeout(entry.disconnectTimer);
            }
            entry.disconnectTimer = window.setTimeout(() => {
              if (
                peersRef.current.get(peerToken) === entry &&
                (pc.iceConnectionState === "disconnected" ||
                  pc.iceConnectionState === "failed")
              ) {
                scheduleInitiatorOfferRef.current(peerToken, 100);
              }
            }, 3500);
          }
        }
      };

      peersRef.current.set(peerToken, entry);
      return entry;
    },
    [attachAnalyserToEntry, cleanupPeer, myToken, socketRef]
  );

  const startInitiatorOffer = useCallback(
    async (peerToken: string) => {
      if (!peerToken || peerToken === myToken || myToken >= peerToken) return;
      if (!peerTokensRef.current.includes(peerToken)) return;
      if (!socketRef.current) return;

      const offerId = `${Date.now().toString(36)}_${Math.random()
        .toString(36)
        .slice(2, 7)}`;
      const entry = buildBasePeerEntry(peerToken, offerId);

      try {
        const localTrack = localStreamRef.current?.getAudioTracks()[0] ?? null;
        // Initiator creates the single bidirectional audio m-line (mid: 0)
        const transceiver = entry.pc.addTransceiver("audio", {
          direction: "sendrecv",
        });
        entry.transceiver = transceiver;
        if (localTrack) {
          localTrack.enabled = true;
          await transceiver.sender.replaceTrack(localTrack);
        }

        const offer = await entry.pc.createOffer();
        if (peersRef.current.get(peerToken) !== entry) return;
        await entry.pc.setLocalDescription(offer);

        socketRef.current.emit("voice_offer", {
          token: myToken,
          targetToken: peerToken,
          sdp: entry.pc.localDescription ?? offer,
          offerId,
        });
      } catch {
        // Ignore transient offer failure
      }
    },
    [buildBasePeerEntry, myToken, socketRef]
  );

  const scheduleInitiatorOffer = useCallback(
    (peerToken: string, delayMs = 80) => {
      if (!peerToken || peerToken === myToken || myToken >= peerToken) return;
      const existingTimer = offerTimersRef.current.get(peerToken);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }
      const timer = window.setTimeout(() => {
        offerTimersRef.current.delete(peerToken);
        void startInitiatorOffer(peerToken);
      }, delayMs);
      offerTimersRef.current.set(peerToken, timer);
    },
    [myToken, startInitiatorOffer]
  );

  useEffect(() => {
    scheduleInitiatorOfferRef.current = scheduleInitiatorOffer;
  }, [scheduleInitiatorOffer]);

  // Unlock any autoplay-paused remote <audio> elements on user interaction
  useEffect(() => {
    if (!roomId) return;
    const onGesture = () => {
      if (audioCtxRef.current?.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }
      tryPlayAllPeerAudio();
    };
    window.addEventListener("pointerdown", onGesture, { passive: true });
    window.addEventListener("touchstart", onGesture, { passive: true });
    window.addEventListener("keydown", onGesture, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("touchstart", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, [roomId, tryPlayAllPeerAudio]);

  // 1. Register WebRTC Signaling listeners FIRST so no incoming offer/ready is missed
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !socketConnected || !roomId) return;

    const onOffer = async (data: {
      fromToken: string;
      sdp: RTCSessionDescriptionInit;
      offerId?: string;
    }) => {
      if (!data?.fromToken || !data?.sdp) return;
      // Responder does NOT pre-add an unassociated transceiver!
      // setRemoteDescription(offer) creates the associated transceiver for mid:0,
      // and we immediately switch its direction from "recvonly" to "sendrecv"
      // before createAnswer() so BOTH sides can send & receive audio!
      const offerId = data.offerId || `legacy_${Date.now()}`;
      const entry = buildBasePeerEntry(data.fromToken, offerId);

      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        if (peersRef.current.get(data.fromToken) !== entry) return;

        const tr =
          entry.pc
            .getTransceivers()
            .find((t) => t.receiver.track?.kind === "audio") ||
          entry.pc.getTransceivers()[0] ||
          null;

        if (tr) {
          tr.direction = "sendrecv";
          entry.transceiver = tr;
          const localTrack = localStreamRef.current?.getAudioTracks()[0] ?? null;
          if (localTrack) {
            localTrack.enabled = true;
            await tr.sender.replaceTrack(localTrack);
          }
        }

        entry.remoteDescSet = true;
        for (const cand of entry.pendingCandidates) {
          await entry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        entry.pendingCandidates = [];

        const answer = await entry.pc.createAnswer();
        if (peersRef.current.get(data.fromToken) !== entry) return;
        await entry.pc.setLocalDescription(answer);

        socket.emit("voice_answer", {
          token: myToken,
          targetToken: data.fromToken,
          sdp: entry.pc.localDescription ?? answer,
          offerId,
        });
      } catch {
        // Ignore transient signaling race
      }
    };

    const onAnswer = async (data: {
      fromToken: string;
      sdp: RTCSessionDescriptionInit;
      offerId?: string;
    }) => {
      if (!data?.fromToken || !data?.sdp) return;
      const entry = peersRef.current.get(data.fromToken);
      if (!entry) return;
      if (data.offerId && entry.offerId && data.offerId !== entry.offerId) {
        return;
      }
      if (entry.pc.signalingState !== "have-local-offer") {
        return;
      }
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
      offerId?: string;
    }) => {
      if (!data?.fromToken || !data?.candidate) return;
      const entry = peersRef.current.get(data.fromToken);
      if (!entry) return;
      if (data.offerId && entry.offerId && data.offerId !== entry.offerId) {
        return;
      }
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

    const onPeerReady = (data: { fromToken: string }) => {
      if (!data?.fromToken || data.fromToken === myToken) return;
      // Sync our mic state so the newly joined/refreshed peer sees accurate mic badge
      socket.emit("voice_state", {
        token: myToken,
        micEnabled: micEnabledRef.current,
      });
      // If we are the deterministic initiator (myToken < fromToken), establish fresh P2P offer
      if (myToken < data.fromToken) {
        scheduleInitiatorOffer(data.fromToken, 60);
      }
    };

    socket.on("voice_offer", onOffer);
    socket.on("voice_answer", onAnswer);
    socket.on("voice_ice_candidate", onIceCandidate);
    socket.on("voice_peer_state", onPeerState);
    socket.on("voice_peer_ready", onPeerReady);

    // Announce to room peers that our WebRTC listeners are mounted and ready
    socket.emit("voice_ready", { token: myToken });
    socket.emit("voice_state", {
      token: myToken,
      micEnabled: micEnabledRef.current,
    });

    return () => {
      socket.off("voice_offer", onOffer);
      socket.off("voice_answer", onAnswer);
      socket.off("voice_ice_candidate", onIceCandidate);
      socket.off("voice_peer_state", onPeerState);
      socket.off("voice_peer_ready", onPeerReady);
    };
  }, [
    buildBasePeerEntry,
    myToken,
    roomId,
    scheduleInitiatorOffer,
    socketConnected,
    socketRef,
  ]);

  // 2. Maintain P2P Mesh as room membership (peerTokens) changes
  useEffect(() => {
    if (!roomId || !socketConnected) {
      offerTimersRef.current.forEach((t) => window.clearTimeout(t));
      offerTimersRef.current.clear();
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
    Array.from(offerTimersRef.current.keys()).forEach((token) => {
      if (!activeSet.has(token)) {
        const t = offerTimersRef.current.get(token);
        if (t !== undefined) window.clearTimeout(t);
        offerTimersRef.current.delete(token);
      }
    });

    // Only the deterministic initiator (myToken < peerToken) creates & offers;
    // Responder waits for onOffer so it never creates an unassociated transceiver.
    peerTokens.forEach((peerToken) => {
      if (!peerToken || peerToken === myToken) return;
      if (myToken < peerToken) {
        const existing = peersRef.current.get(peerToken);
        const alreadyHealthy =
          existing &&
          existing.pc.connectionState !== "failed" &&
          existing.pc.connectionState !== "closed" &&
          existing.pc.iceConnectionState !== "failed" &&
          existing.pc.iceConnectionState !== "closed";

        if (!alreadyHealthy && !offerTimersRef.current.has(peerToken)) {
          scheduleInitiatorOffer(peerToken, 80);
        }
      }
    });
  }, [
    cleanupPeer,
    myToken,
    peerTokens,
    roomId,
    scheduleInitiatorOffer,
    socketConnected,
    stopLocalMic,
  ]);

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
        updates[myToken] = avg > 12;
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
          updates[token] = avg > 10;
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
    tryPlayAllPeerAudio();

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
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } catch {
        // Fallback if specific audio processing constraints fail on some headsets/drivers
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: false,
        });
      }

      const track = stream.getAudioTracks()[0];
      if (!track) {
        stream.getTracks().forEach((t) => t.stop());
        setVoiceError("Không tìm thấy thiết bị thu âm (Micro).");
        return;
      }
      track.enabled = true;
      localStreamRef.current = stream;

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
            dataArray: new Uint8Array(
              new ArrayBuffer(analyser.frequencyBinCount)
            ),
          };
        } catch {
          // Ignore
        }
      }

      // Attach track onto the negotiated bidirectional transceiver of every peer
      await Promise.all(
        Array.from(peersRef.current.entries()).map(async ([peerToken, entry]) => {
          const sender = getActiveSender(entry);
          if (sender) {
            if (entry.transceiver && entry.transceiver.direction !== "sendrecv") {
              entry.transceiver.direction = "sendrecv";
            }
            await sender.replaceTrack(track).catch(() => {});
          } else if (myToken < peerToken) {
            scheduleInitiatorOffer(peerToken, 20);
          }
        })
      );

      // If any peer in peerTokens doesn't have an active connection yet, trigger handshake
      peerTokensRef.current.forEach((peerToken) => {
        if (!peerToken || peerToken === myToken) return;
        if (!peersRef.current.has(peerToken)) {
          if (myToken < peerToken) {
            scheduleInitiatorOffer(peerToken, 20);
          } else {
            socketRef.current?.emit("voice_ready", { token: myToken });
          }
        }
      });

      setMicEnabled(true);
      socketRef.current?.emit("voice_state", {
        token: myToken,
        micEnabled: true,
      });
    } catch {
      setVoiceError(
        "Không thể truy cập micro. Hãy kiểm tra quyền Micro trên trình duyệt."
      );
    }
  }, [
    getAudioCtx,
    myToken,
    scheduleInitiatorOffer,
    socketRef,
    stopLocalMic,
    tryPlayAllPeerAudio,
  ]);

  const toggleMutePeer = useCallback((peerToken: string) => {
    setMutedPeers((prev) => ({ ...prev, [peerToken]: !prev[peerToken] }));
  }, []);

  // Cleanup everything on unmount
  useEffect(() => {
    return () => {
      offerTimersRef.current.forEach((t) => window.clearTimeout(t));
      offerTimersRef.current.clear();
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
