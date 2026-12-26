import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import {
  Check,
  Copy,
  Crown,
  Lightbulb,
  Link2,
  Loader2,
  LogOut,
  Maximize2,
  MessageCircle,
  Mic,
  MicOff,
  Minimize2,
  Music,
  Play,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Swords,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import {
  applyLevelGravity,
  clampLevel,
  cloneBoard,
  countRemainingTiles,
  DEFAULT_COLS,
  DEFAULT_POKEMON_TYPES,
  DEFAULT_ROWS,
  ensurePlayableBoard,
  findAnyValidPair,
  findPath,
  generateBoard,
  getLevelInfo,
  LEVEL_CONFIGS,
  Point,
  shuffleBoardInPlace,
  TOTAL_LEVELS,
} from "./engine/pikachu";
import { ClassicLogo } from "./components/ClassicLogo";
import { LevelSelector } from "./components/LevelSelector";
import {
  getSeatAccent,
  LiveLeaderboard,
  sortPlayersByRank,
} from "./components/LiveLeaderboard";
import { OnlineUsersPanel } from "./components/OnlineUsersPanel";
import { PikachuBoard } from "./components/PikachuBoard";
import { OpponentMiniBoard } from "./components/OpponentMiniBoard";
import { RoomChat } from "./components/RoomChat";
import {
  ClientRoomSnapshot,
  GameMode,
  LightningEffect,
  MatchSuccessPayload,
  MaxPlayersOption,
  PlayerSeat,
  PublicOnlineUser,
  RoomChatMessage,
  RoomInvitePayload,
} from "./types/game";
import { sfx } from "./utils/sound";
import { useVoiceChat } from "./hooks/useVoiceChat";

const BACKEND_URL =
  (import.meta.env.VITE_BACKEND_URL as string | undefined)?.replace(/\/$/, "") ||
  "http://localhost:4000";

function getOrCreatePlayerToken(): string {
  const key = "pikachu_player_token";
  let token = localStorage.getItem(key);
  if (!token) {
    // Migrate smoothly if an older sessionStorage token exists in this tab
    const legacy = sessionStorage.getItem(key);
    token =
      legacy ||
      `p_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
    localStorage.setItem(key, token);
  }
  return token;
}

function isAutomatedBotBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  if (navigator.webdriver) return true;
  const ua = navigator.userAgent || "";
  return /headlesschrome|bot|crawler|spider|prerender|vercel|lighthouse/i.test(ua);
}

interface OfflineGameState {
  level: number;
  board: number[][];
  score: number;
  combo: number;
  maxCombo: number;
  pairsMatched: number;
  lastMatchAt: number;
  hintsLeft: number;
  shufflesLeft: number;
  durationSeconds: number;
  timeRemaining: number;
  finished: boolean;
  won: boolean;
}

/**
 * Classic Vertical Time Progress Bar on the Right Side (Lime -> Yellow -> Red)
 */
const ClassicVerticalTimeBar: React.FC<{
  timeRemaining: number;
  durationSeconds: number;
  compact?: boolean;
}> = ({ timeRemaining, durationSeconds, compact = false }) => {
  const pct =
    durationSeconds > 0
      ? Math.max(0, Math.min(100, (timeRemaining / durationSeconds) * 100))
      : 0;

  return (
    <div className="flex items-end gap-1.5 self-stretch">
      {/* 900 / 956 = 94.14% height centered aligns top & bottom exactly with the 9 inner tile rows */}
      <div className="relative h-[94.14%] my-auto flex items-center">
        <div
          className={`relative ${
            compact
              ? "w-3.5 min-h-0"
              : "w-4 sm:w-[22px] min-h-[200px] sm:min-h-[240px]"
          } h-full rounded-full bg-[#1a0901] border border-[#5c300c] shadow-[inset_0_2px_6px_rgba(0,0,0,0.95)] overflow-hidden`}
        >
          <div
            className="absolute inset-0 transition-[clip-path] duration-700 ease-linear"
            style={{
              background:
                "linear-gradient(to bottom, #65e000 0%, #c8e600 28%, #ffd000 55%, #ea580c 80%, #b91c1c 100%)",
              boxShadow: "inset 3px 0 5px rgba(255,255,255,0.35)",
              clipPath: `inset(${100 - pct}% 0 0 0 round 9999px)`,
            }}
          />
        </div>
      </div>

      {!compact && (
        <span className="hidden xl:inline text-xs sm:text-sm font-bold text-[#c7953b] whitespace-nowrap mb-3 select-none">
          Thời gian
        </span>
      )}
    </div>
  );
};

export const App: React.FC = () => {
  const [playerToken] = useState<string>(() => getOrCreatePlayerToken());
  const [playerName, setPlayerName] = useState<string>(
    () =>
      localStorage.getItem("pikachu_trainer_name") ||
      `Player_${Math.floor(100 + Math.random() * 900)}`
  );
  const [selectedMode, setSelectedMode] = useState<GameMode>("shared");
  const [selectedMaxPlayers, setSelectedMaxPlayers] =
    useState<MaxPlayersOption>(2);
  /** -1 = Sequential (1 -> 9), 0 = Random (1..9), or 1..9 for specific level */
  const [selectedLevelOption, setSelectedLevelOption] = useState<number>(-1);
  /** Starting level (1..9) for Offline Classic Single-player */
  const [offlineStartLevel, setOfflineStartLevel] = useState<number>(1);
  const [joinCodeInput, setJoinCodeInput] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get("room") || "").toUpperCase();
  });

  // Socket & Server connection states
  const socketRef = useRef<Socket | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isWakingServer, setIsWakingServer] = useState<boolean>(true);
  const [searchingMode, setSearchingMode] = useState<GameMode | null>(null);

  // Online room & presence state
  const [room, setRoom] = useState<ClientRoomSnapshot | null>(null);
  const [opponentGraceSeconds, setOpponentGraceSeconds] = useState<number | null>(null);
  const [onlineUsers, setOnlineUsers] = useState<PublicOnlineUser[]>([]);
  const [incomingInvite, setIncomingInvite] = useState<RoomInvitePayload | null>(null);
  const [chatMessages, setChatMessages] = useState<RoomChatMessage[]>([]);
  const [chatOpen, setChatOpen] = useState<boolean>(false);
  const [unreadChatCount, setUnreadChatCount] = useState<number>(0);

  const chatOpenRef = useRef(chatOpen);
  const roomStatusRef = useRef<string | null>(null);
  useEffect(() => {
    chatOpenRef.current = chatOpen;
  }, [chatOpen]);
  useEffect(() => {
    roomStatusRef.current = room?.status ?? null;
    if (room?.status === "waiting") {
      setUnreadChatCount(0);
    }
  }, [room?.status]);
  useEffect(() => {
    setChatMessages([]);
    setUnreadChatCount(0);
    setChatOpen(false);
  }, [room?.roomId]);

  // Offline Classic Pikachu state
  const [offlineGame, setOfflineGame] = useState<OfflineGameState | null>(null);

  // Board interaction states
  const [selectedCell, setSelectedCell] = useState<Point | null>(null);
  const [hintPair, setHintPair] = useState<{ p1: Point; p2: Point } | null>(null);
  const [rejectedPair, setRejectedPair] = useState<{ p1: Point; p2: Point } | null>(null);
  const [lightnings, setLightnings] = useState<LightningEffect[]>([]);
  const [boardShaking, setBoardShaking] = useState<boolean>(false);

  // UI feedback & Mobile orientation states
  const [muted, setMuted] = useState<boolean>(() => sfx.muted);
  const [bgmMuted, setBgmMuted] = useState<boolean>(() => sfx.bgmMuted);
  const [toast, setToast] = useState<string | null>(null);
  const [copiedType, setCopiedType] = useState<"code" | "link" | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 720,
  }));
  const [forcedLandscape, setForcedLandscape] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return sessionStorage.getItem("pikachu_forced_landscape") === "1";
  });
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [dismissedRotateTip, setDismissedRotateTip] = useState<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  const handleSendRoomChat = useCallback(
    (message: string) => {
      if (!socketRef.current || !isConnected) return;
      socketRef.current.emit("room_chat", {
        token: playerToken,
        message,
      });
    },
    [isConnected, playerToken]
  );

  const handleToggleChatDrawer = useCallback(() => {
    setChatOpen((prev) => {
      const next = !prev;
      if (next) setUnreadChatCount(0);
      return next;
    });
  }, []);

  const voicePeerTokens = useMemo(() => {
    if (!room) return [];
    return room.players
      .filter((p) => p.token !== playerToken && p.connected)
      .map((p) => p.token);
  }, [room, playerToken]);

  const voice = useVoiceChat({
    socketRef,
    roomId: room?.roomId ?? null,
    myToken: playerToken,
    peerTokens: voicePeerTokens,
    socketConnected: isConnected,
  });

  useEffect(() => {
    sfx.setVoiceDucking(voice.micEnabled);
  }, [voice.micEnabled]);

  useEffect(() => {
    if (voice.voiceError) {
      showToast(voice.voiceError);
    }
  }, [voice.voiceError, showToast]);

  // Track exact visible viewport dimensions & fullscreen state
  useEffect(() => {
    const updateViewportMode = () => {
      const vv = window.visualViewport;
      const w = Math.round(vv ? vv.width : window.innerWidth);
      const h = Math.round(vv ? vv.height : window.innerHeight);
      setViewport({ w, h });

      const docAny = document as Document & {
        webkitFullscreenElement?: Element | null;
      };
      setIsFullscreen(
        Boolean(document.fullscreenElement || docAny.webkitFullscreenElement)
      );
    };

    updateViewportMode();
    window.addEventListener("resize", updateViewportMode);
    window.addEventListener("orientationchange", updateViewportMode);
    window.visualViewport?.addEventListener("resize", updateViewportMode);
    document.addEventListener("fullscreenchange", updateViewportMode);
    document.addEventListener("webkitfullscreenchange", updateViewportMode);

    return () => {
      window.removeEventListener("resize", updateViewportMode);
      window.removeEventListener("orientationchange", updateViewportMode);
      window.visualViewport?.removeEventListener("resize", updateViewportMode);
      document.removeEventListener("fullscreenchange", updateViewportMode);
      document.removeEventListener("webkitfullscreenchange", updateViewportMode);
    };
  }, []);

  // Computed effective stage dimensions (supports instant 90deg CSS rotation without OS auto-rotate!)
  const isPortraitViewport = viewport.h > viewport.w;
  const isForcedRotated = forcedLandscape && isPortraitViewport;
  const stageW = isForcedRotated ? viewport.h : viewport.w;
  const stageH = isForcedRotated ? viewport.w : viewport.h;
  const isMobilePortrait = !isForcedRotated && viewport.w < 900 && isPortraitViewport;
  const isCompactLandscape =
    stageW > stageH && (stageH <= 620 || stageW < 1024);

  useEffect(() => {
    if (isForcedRotated) {
      document.body.classList.add("forced-landscape-lock");
    } else {
      document.body.classList.remove("forced-landscape-lock");
    }
    return () => {
      document.body.classList.remove("forced-landscape-lock");
    };
  }, [isForcedRotated]);

  // 1-tap instant game rotation (works on 100% of iOS/Android browsers even with phone Auto-Rotate OFF)
  const handleToggleForcedRotate = useCallback(() => {
    setForcedLandscape((prev) => {
      const next = !prev;
      if (next) {
        sessionStorage.setItem("pikachu_forced_landscape", "1");
      } else {
        sessionStorage.removeItem("pikachu_forced_landscape");
      }
      return next;
    });
  }, []);

  const handleToggleFullscreenOnly = useCallback(async () => {
    const docAny = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void>;
    };
    const rootAny = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    const currentlyFull = Boolean(
      document.fullscreenElement || docAny.webkitFullscreenElement
    );

    try {
      if (currentlyFull) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (docAny.webkitExitFullscreen) {
          await docAny.webkitExitFullscreen();
        }
      } else {
        if (rootAny.requestFullscreen) {
          await rootAny.requestFullscreen();
        } else if (rootAny.webkitRequestFullscreen) {
          await rootAny.webkitRequestFullscreen();
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    sfx.initBgm();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    localStorage.setItem("pikachu_trainer_name", playerName);
    if (!isConnected || !socketRef.current) return;
    const t = setTimeout(() => {
      socketRef.current?.emit("update_name", {
        token: playerToken,
        name: playerName,
      });
    }, 450);
    return () => clearTimeout(t);
  }, [playerName, isConnected, playerToken]);

  useEffect(() => {
    if (!incomingInvite) return;
    const timer = setTimeout(() => {
      setIncomingInvite(null);
    }, 20000);
    return () => clearTimeout(timer);
  }, [incomingInvite]);

  const spawnLightning = useCallback(
    (
      path: Point[],
      isMe: boolean,
      points: number,
      combo: number,
      actorSeat: PlayerSeat = 1,
      actorName = ""
    ) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const target = path[path.length - 1] ?? { r: 1, c: 1 };
      setLightnings((prev) => [
        ...prev,
        { id, path, isMe, actorSeat, actorName, points, combo, target },
      ]);

      if (isMe && combo >= 3) {
        setBoardShaking(true);
        setTimeout(() => setBoardShaking(false), 280);
      }

      setTimeout(() => {
        setLightnings((prev) => prev.filter((item) => item.id !== id));
      }, 650);
    },
    []
  );

  // Pre-warm Render Free Tier backend + connect Socket.IO
  useEffect(() => {
    fetch(`${BACKEND_URL}/health`)
      .then(() => setIsWakingServer(false))
      .catch(() => {});

    const socket = io(BACKEND_URL, {
      transports: ["websocket", "polling"],
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setIsConnected(true);
      setIsWakingServer(false);
      if (isAutomatedBotBrowser()) return;

      const emitRegister = () => {
        socket.emit("register_session", {
          token: playerToken,
          name: localStorage.getItem("pikachu_trainer_name") || undefined,
          isBot: false,
        });
      };

      const docWithPrerender = document as Document & { prerendering?: boolean };
      if (docWithPrerender.prerendering) {
        document.addEventListener("prerenderingchange", emitRegister, {
          once: true,
        });
      } else {
        emitRegister();
      }
    });

    socket.on("disconnect", () => {
      setIsConnected(false);
    });

    socket.on(
      "matchmaking_status",
      (data: { searching: boolean; mode: GameMode | null }) => {
        setSearchingMode(data.searching ? data.mode : null);
      }
    );

    socket.on("room_snapshot", (snapshot: ClientRoomSnapshot) => {
      setRoom(snapshot);
      setSearchingMode(null);
      setOpponentGraceSeconds(null);
      if (snapshot.status === "countdown") {
        setSelectedCell(null);
        setHintPair(null);
        setChatOpen(false);
        sfx.tick();
      }
    });

    socket.on("room_chat", (msg: RoomChatMessage) => {
      setChatMessages((prev) => [...prev.slice(-49), msg]);
      if (msg.senderToken !== playerToken) {
        if (roomStatusRef.current !== "waiting" && !chatOpenRef.current) {
          setUnreadChatCount((c) => Math.min(99, c + 1));
        }
      }
    });

    socket.on("countdown_tick", (data: { countdownRemaining: number }) => {
      sfx.tick();
      setRoom((prev) =>
        prev ? { ...prev, countdownRemaining: data.countdownRemaining } : prev
      );
    });

    socket.on("timer_tick", (data: { timeRemaining: number }) => {
      setRoom((prev) =>
        prev ? { ...prev, timeRemaining: data.timeRemaining } : prev
      );
    });

    socket.on("match_success", (payload: MatchSuccessPayload) => {
      const isMe = payload.actorToken === playerToken;

      if (isMe) {
        sfx.match(payload.combo);
        setSelectedCell(null);
        setHintPair(null);
      } else {
        sfx.opponentMatch();
      }

      setRoom((prev) => {
        if (!prev) return prev;

        if (!isMe && prev.mode === "shared") {
          setSelectedCell((currSel) => {
            if (!currSel) return null;
            if (
              (currSel.r === payload.p1.r && currSel.c === payload.p1.c) ||
              (currSel.r === payload.p2.r && currSel.c === payload.p2.c)
            ) {
              return null;
            }
            // Also clear selection if level gravity shifted another tile into/out of currSel
            if (
              payload.updatedBoard &&
              payload.updatedBoard[currSel.r]?.[currSel.c] !==
                prev.myBoard[currSel.r]?.[currSel.c]
            ) {
              return null;
            }
            return currSel;
          });
        }

        if (isMe || prev.mode === "shared") {
          spawnLightning(
            payload.path,
            isMe,
            payload.pointsEarned,
            payload.combo,
            payload.actorSeat,
            payload.actorName
          );
        }

        if (payload.shuffled) {
          sfx.shuffle();
          showToast("Hết nước đi! Hệ thống đã tự động đổi vị trí.");
        }

        return {
          ...prev,
          level: payload.level ?? prev.level,
          myBoard: payload.updatedBoard ?? prev.myBoard,
          opponentOccupiedMask:
            payload.opponentOccupiedMask ?? prev.opponentOccupiedMask,
          players: payload.players,
        };
      });
    });

    socket.on("match_rejected", (data: { p1: Point; p2: Point }) => {
      sfx.error();
      setSelectedCell(null);
      setRejectedPair({ p1: data.p1, p2: data.p2 });
      setTimeout(() => setRejectedPair(null), 260);
    });

    socket.on(
      "hint_result",
      (data: { p1: Point; p2: Point; hintsLeft: number }) => {
        sfx.select();
        setHintPair({ p1: data.p1, p2: data.p2 });
        setTimeout(() => setHintPair(null), 2800);
      }
    );

    socket.on(
      "manual_shuffle_done",
      (data: { updatedBoard: number[][]; shufflesLeft: number }) => {
        sfx.shuffle();
        setSelectedCell(null);
        setHintPair(null);
        setRoom((prev) =>
          prev ? { ...prev, myBoard: data.updatedBoard } : prev
        );
        showToast(`Đã đổi vị trí! (Còn ${data.shufflesLeft} lượt)`);
      }
    );

    socket.on("players_updated", (data: { players: ClientRoomSnapshot["players"] }) => {
      setRoom((prev) => (prev ? { ...prev, players: data.players } : prev));
    });

    socket.on(
      "opponent_connection",
      (data: { token: string; connected: boolean; graceSeconds?: number }) => {
        if (data.token === playerToken) return;
        if (!data.connected) {
          setOpponentGraceSeconds(data.graceSeconds ?? 15);
          showToast("Đối thủ mất kết nối! Chờ tối đa 15 giây...");
        } else {
          setOpponentGraceSeconds(null);
          showToast("Đối thủ đã kết nối lại!");
        }
      }
    );

    socket.on(
      "game_over",
      (data: {
        winnerToken: string | "draw" | null;
        winReason: string;
        players: ClientRoomSnapshot["players"];
      }) => {
        if (data.winnerToken === playerToken) {
          sfx.victory();
        } else {
          sfx.defeat();
        }
        setRoom((prev) =>
          prev
            ? {
                ...prev,
                status: "finished",
                winnerToken: data.winnerToken,
                winReason: data.winReason,
                players: data.players,
              }
            : prev
        );
      }
    );

    socket.on("action_error", (data: { message: string }) => {
      sfx.error();
      showToast(data.message);
    });

    socket.on("online_users", (data: { users: PublicOnlineUser[] }) => {
      setOnlineUsers(data.users ?? []);
    });

    socket.on("room_invite", (invite: RoomInvitePayload) => {
      sfx.invite();
      setIncomingInvite(invite);
    });

    socket.on(
      "invite_sent",
      (data: { targetName: string; roomId: string }) => {
        showToast(
          `Đã gửi lời mời thách đấu phòng ${data.roomId} tới ${data.targetName}!`
        );
      }
    );

    socket.on("invite_declined", (data: { targetName: string }) => {
      showToast(`${data.targetName} đã từ chối lời mời thách đấu.`);
    });

    // Active heartbeat every 8s + instant teardown on tab close/refresh so ghost sockets never linger
    const heartbeatInterval = setInterval(() => {
      if (socket.connected && !isAutomatedBotBrowser()) {
        socket.emit("presence_ping", { token: playerToken });
      }
    }, 8000);

    const handlePageClosing = () => {
      if (socket.connected) {
        socket.emit("client_closing", { token: playerToken });
        socket.disconnect();
      }
    };

    window.addEventListener("pagehide", handlePageClosing);
    window.addEventListener("beforeunload", handlePageClosing);

    return () => {
      clearInterval(heartbeatInterval);
      window.removeEventListener("pagehide", handlePageClosing);
      window.removeEventListener("beforeunload", handlePageClosing);
      socket.disconnect();
    };
  }, [playerToken, showToast, spawnLightning]);

  // Offline Classic Pikachu timer
  useEffect(() => {
    if (!offlineGame || offlineGame.finished) return;
    const timer = setInterval(() => {
      setOfflineGame((prev) => {
        if (!prev || prev.finished) return prev;
        if (prev.timeRemaining <= 1) {
          sfx.defeat();
          return { ...prev, timeRemaining: 0, finished: true, won: false };
        }
        return { ...prev, timeRemaining: prev.timeRemaining - 1 };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [offlineGame]);

  const toggleMute = () => {
    const next = !muted;
    sfx.setSfxMuted(next);
    setMuted(next);
  };

  const toggleBgm = () => {
    const next = !bgmMuted;
    sfx.setBgmMuted(next);
    setBgmMuted(next);
  };

  // Lobby Actions
  const handleQuickMatch = () => {
    if (!socketRef.current || !isConnected) {
      showToast("Đang kết nối tới Server, vui lòng đợi...");
      return;
    }
    if (searchingMode) {
      socketRef.current.emit("cancel_find_match", { token: playerToken });
    } else {
      socketRef.current.emit("find_match", {
        token: playerToken,
        name: playerName,
        mode: selectedMode,
        levelOption: selectedLevelOption,
        maxPlayers: selectedMaxPlayers,
      });
    }
  };

  const handleCreatePrivateRoom = () => {
    if (!socketRef.current || !isConnected) {
      showToast("Đang kết nối tới Server, vui lòng đợi...");
      return;
    }
    socketRef.current.emit("create_room", {
      token: playerToken,
      name: playerName,
      mode: selectedMode,
      levelOption: selectedLevelOption,
      maxPlayers: selectedMaxPlayers,
    });
  };

  const handleJoinPrivateRoom = (e?: React.FormEvent) => {
    e?.preventDefault();
    const code = joinCodeInput.trim().toUpperCase();
    if (!code) {
      showToast("Vui lòng nhập mã phòng 6 ký tự!");
      return;
    }
    if (!socketRef.current || !isConnected) {
      showToast("Đang kết nối tới Server, vui lòng đợi...");
      return;
    }
    socketRef.current.emit("join_room", {
      token: playerToken,
      name: playerName,
      roomId: code,
    });
  };

  const handleInvitePlayer = (targetToken: string) => {
    if (!socketRef.current || !isConnected) {
      showToast("Đang kết nối tới Server, vui lòng đợi...");
      return;
    }
    socketRef.current.emit("invite_player", {
      token: playerToken,
      name: playerName,
      targetToken,
      mode: room ? room.mode : selectedMode,
      levelOption: room ? room.levelOption : selectedLevelOption,
      maxPlayers: room ? room.maxPlayers : selectedMaxPlayers,
    });
  };

  const handleAcceptInvite = () => {
    if (!incomingInvite || !socketRef.current) return;
    setOfflineGame(null);
    socketRef.current.emit("join_room", {
      token: playerToken,
      name: playerName,
      roomId: incomingInvite.roomId,
    });
    setIncomingInvite(null);
  };

  const handleDeclineInvite = () => {
    if (!incomingInvite) return;
    socketRef.current?.emit("decline_invite", {
      token: playerToken,
      fromToken: incomingInvite.fromToken,
    });
    setIncomingInvite(null);
  };

  const startOfflineClassic = (level = 1, carryScore = 0) => {
    if (searchingMode && socketRef.current) {
      socketRef.current.emit("cancel_find_match", { token: playerToken });
    }
    const board = generateBoard(DEFAULT_ROWS, DEFAULT_COLS, DEFAULT_POKEMON_TYPES);
    setSelectedCell(null);
    setHintPair(null);
    setOfflineGame({
      level,
      board,
      score: carryScore,
      combo: 0,
      maxCombo: 0,
      pairsMatched: 0,
      lastMatchAt: 0,
      hintsLeft: 5,
      shufflesLeft: 10, // Authentic Classic Pikachu starts with 10 "LƯỢT ĐỔI"!
      durationSeconds: 300,
      timeRemaining: 300,
      finished: false,
      won: false,
    });
  };

  // Board Cell Click Handler
  const handleCellClick = (pt: Point) => {
    // 1. Offline Classic Mode
    if (offlineGame) {
      if (offlineGame.finished) return;
      const tile = offlineGame.board[pt.r]?.[pt.c] ?? 0;
      if (tile <= 0) return;

      if (!selectedCell) {
        sfx.select();
        setSelectedCell(pt);
        return;
      }

      if (selectedCell.r === pt.r && selectedCell.c === pt.c) {
        setSelectedCell(null);
        return;
      }

      const path = findPath(offlineGame.board, selectedCell, pt);
      if (!path) {
        sfx.error();
        const prev = selectedCell;
        setSelectedCell(null);
        setRejectedPair({ p1: prev, p2: pt });
        setTimeout(() => setRejectedPair(null), 240);
        return;
      }

      const nextBoard = cloneBoard(offlineGame.board);
      nextBoard[selectedCell.r][selectedCell.c] = 0;
      nextBoard[pt.r][pt.c] = 0;

      // Apply Classic Pikachu level gravity / shifting rule (Levels 1..9)
      applyLevelGravity(nextBoard, offlineGame.level);

      const now = Date.now();
      const nextCombo =
        offlineGame.lastMatchAt > 0 && now - offlineGame.lastMatchAt <= 4000
          ? Math.min(offlineGame.combo + 1, 10)
          : 1;
      const pts = 10 + (nextCombo - 1) * 5;

      sfx.match(nextCombo);
      spawnLightning(path, true, pts, nextCombo);
      setSelectedCell(null);
      setHintPair(null);

      const shuffled = ensurePlayableBoard(nextBoard);
      if (shuffled) {
        sfx.shuffle();
        showToast("Hết nước đi! Đã tự động đổi vị trí các ô còn lại.");
      }

      const rem = countRemainingTiles(nextBoard);
      if (rem === 0) {
        sfx.victory();
      }

      setOfflineGame({
        ...offlineGame,
        board: nextBoard,
        score: offlineGame.score + pts,
        combo: nextCombo,
        maxCombo: Math.max(offlineGame.maxCombo, nextCombo),
        pairsMatched: offlineGame.pairsMatched + 1,
        lastMatchAt: now,
        shufflesLeft: shuffled
          ? Math.max(0, offlineGame.shufflesLeft - 1)
          : offlineGame.shufflesLeft,
        finished: rem === 0,
        won: rem === 0,
      });
      return;
    }

    // 2. Online 1v1 Mode
    if (!room || room.status !== "playing" || !socketRef.current) return;
    const tile = room.myBoard[pt.r]?.[pt.c] ?? 0;
    if (tile <= 0) return;

    if (!selectedCell) {
      sfx.select();
      setSelectedCell(pt);
      return;
    }

    if (selectedCell.r === pt.r && selectedCell.c === pt.c) {
      setSelectedCell(null);
      return;
    }

    const id1 = room.myBoard[selectedCell.r]?.[selectedCell.c] ?? 0;
    const id2 = room.myBoard[pt.r]?.[pt.c] ?? 0;
    if (id1 !== id2) {
      sfx.error();
      const prev = selectedCell;
      setSelectedCell(null);
      setRejectedPair({ p1: prev, p2: pt });
      setTimeout(() => setRejectedPair(null), 240);
      return;
    }

    socketRef.current.emit("try_match", {
      token: playerToken,
      p1: selectedCell,
      p2: pt,
    });
    setSelectedCell(null);
  };

  const copyRoomCode = async (code: string) => {
    await navigator.clipboard.writeText(code);
    setCopiedType("code");
    setTimeout(() => setCopiedType(null), 1800);
  };

  const copyInviteLink = async (code: string) => {
    const url = `${window.location.origin}${window.location.pathname}?room=${code}`;
    await navigator.clipboard.writeText(url);
    setCopiedType("link");
    setTimeout(() => setCopiedType(null), 1800);
  };

  const handleLeaveOnlineRoom = () => {
    socketRef.current?.emit("leave_room", { token: playerToken });
    setRoom(null);
    setSelectedCell(null);
    setHintPair(null);
    if (window.location.search.includes("room=")) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  };

  const handleShuffleAction = () => {
    if (offlineGame) {
      if (offlineGame.shufflesLeft <= 0 || offlineGame.finished) return;
      const next = cloneBoard(offlineGame.board);
      shuffleBoardInPlace(next);
      sfx.shuffle();
      setSelectedCell(null);
      setOfflineGame({
        ...offlineGame,
        board: next,
        shufflesLeft: offlineGame.shufflesLeft - 1,
      });
    } else if (room) {
      socketRef.current?.emit("request_shuffle", {
        token: playerToken,
      });
    }
  };

  const handleHintAction = () => {
    if (offlineGame) {
      if (offlineGame.hintsLeft <= 0 || offlineGame.finished) return;
      const found = findAnyValidPair(offlineGame.board);
      if (found) {
        sfx.select();
        setHintPair({ p1: found.p1, p2: found.p2 });
        setTimeout(() => setHintPair(null), 2600);
        setOfflineGame({
          ...offlineGame,
          hintsLeft: offlineGame.hintsLeft - 1,
        });
      }
    } else if (room) {
      socketRef.current?.emit("request_hint", {
        token: playerToken,
      });
    }
  };

  const me = useMemo(
    () => room?.players.find((p) => p.token === playerToken) ?? null,
    [room, playerToken]
  );
  const opponent = useMemo(
    () => room?.players.find((p) => p.token !== playerToken) ?? null,
    [room, playerToken]
  );

  const getWinReasonText = (reason: string | null) => {
    switch (reason) {
      case "cleared_first":
        return "Xóa sạch bảng trước đối thủ (+500 điểm thưởng)!";
      case "board_cleared":
        return "Đã ăn hết toàn bộ cặp hình trên bảng chung!";
      case "timeout":
        return "Hết thời gian thi đấu!";
      case "opponent_disconnected":
        return "Đối thủ mất kết nối quá 15 giây.";
      case "opponent_left":
        return "Đối thủ đã rời khỏi bàn đấu.";
      default:
        return "Trận đấu kết thúc.";
    }
  };

  const isInGameView = Boolean(
    offlineGame || (room && room.status !== "waiting")
  );

  return (
    <div
      style={
        isForcedRotated
          ? { width: `${stageW}px`, height: `${stageH}px` }
          : undefined
      }
      className={
        isForcedRotated
          ? `forced-landscape-stage classic-wood-bg text-amber-100 flex flex-col ${
              isInGameView
                ? "justify-center overflow-hidden"
                : "justify-start overflow-y-auto overflow-x-hidden"
            }`
          : "min-h-screen classic-wood-bg text-amber-100 flex flex-col justify-center relative overflow-x-hidden"
      }
    >
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-4 right-4 z-50 max-w-sm bg-[#2b1102]/95 border-2 border-[#d49b35] text-[#ffd966] px-4 py-2.5 rounded-xl shadow-2xl text-sm font-bold">
          {toast}
        </div>
      )}

      {/* Incoming Room Challenge Invite Banner */}
      {incomingInvite &&
        (!room || (room.status !== "playing" && room.status !== "countdown")) && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[94%] max-w-md bg-[#2b1102]/98 border-2 border-[#ffd000] rounded-2xl p-4 shadow-[0_12px_36px_rgba(0,0,0,0.85)] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-black uppercase tracking-wider text-lime-400 flex items-center gap-1.5">
                  <Swords className="w-3.5 h-3.5" />{" "}
                  {incomingInvite.maxPlayers === 4
                    ? `Lời mời Đấu Trường 4 Người (${incomingInvite.currentPlayers}/4)!`
                    : "Lời mời thách đấu Solo 1v1!"}
                </div>
                <div className="text-sm sm:text-base font-extrabold text-white mt-0.5">
                  <span className="text-[#ffd000]">{incomingInvite.fromName}</span>{" "}
                  mời bạn vào phòng{" "}
                  <span className="font-arcade text-[#ffd000]">
                    {incomingInvite.roomId}
                  </span>
                </div>
                <div className="text-xs text-amber-200/85 mt-1">
                  {incomingInvite.mode === "shared"
                    ? "Chung 1 Bảng"
                    : incomingInvite.maxPlayers === 4
                    ? "Nhiều Bảng Đua Tốc Độ"
                    : "2 Bảng Đua Tốc Độ"}{" "}
                  •{" "}
                  <strong className="text-[#ffd000]">
                    {incomingInvite.levelOption === -1
                      ? `Đi từ 1→9 (Màn ${incomingInvite.level})`
                      : incomingInvite.levelOption === 0
                      ? `Ngẫu nhiên (Màn ${incomingInvite.level})`
                      : `Màn ${incomingInvite.level}`}
                  </strong>{" "}
                  ({getLevelInfo(incomingInvite.level).shortRule}{" "}
                  {getLevelInfo(incomingInvite.level).symbol})
                </div>
              </div>
            </div>

            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={handleAcceptInvite}
                className="flex-1 py-2 rounded-xl bg-lime-400 hover:bg-lime-300 text-[#1a0901] font-black text-xs sm:text-sm cursor-pointer transition shadow"
              >
                Chấp nhận vào phòng
              </button>
              <button
                type="button"
                onClick={handleDeclineInvite}
                className="px-4 py-2 rounded-xl bg-[#472006] hover:bg-[#5c2a09] border border-[#8c5219] text-amber-200 font-bold text-xs sm:text-sm cursor-pointer transition"
              >
                Từ chối
              </button>
            </div>
          </div>
        )}

      {/* ========================================================================
          1. CLASSIC GAME SCREEN (OFFLINE CLASSIC OR ONLINE 1v1 PLAYING/FINISHED)
      ======================================================================== */}
      {offlineGame || (room && room.status !== "waiting") ? (
        isCompactLandscape ? (
          /* ---- DEDICATED MOBILE LANDSCAPE FULL-HEIGHT ARCADE LAYOUT ---- */
          <div
            style={{ height: `${stageH}px`, maxHeight: `${stageH}px` }}
            className="w-full overflow-hidden safe-landscape-pad py-1 flex flex-row items-stretch justify-between gap-1.5 select-none"
          >
            {/* LEFT COMPACT STATS & REAL-TIME LEADERBOARD COLUMN */}
            <aside
              className={`${
                room ? "w-[104px] sm:w-[116px]" : "w-[86px] sm:w-[98px]"
              } shrink-0 flex flex-col items-center justify-between py-1 px-1 bg-[#1b0901]/65 border border-[#5c3110]/80 rounded-xl text-center overflow-y-auto`}
            >
              <ClassicLogo className="w-18 shrink-0" />

              {/* Level & Shift Rule */}
              <div className="w-full">
                <div className="text-[9px] font-extrabold uppercase text-[#b88635] leading-none">
                  {offlineGame
                    ? "BÀN"
                    : room && room.players.length > 2
                    ? `ĐẤU ${room.players.length}P • MÀN`
                    : "MÀN 1v1"}
                </div>
                <div className="font-arcade text-xl font-bold text-[#ffd000] leading-tight">
                  {offlineGame ? clampLevel(offlineGame.level) : room?.level ?? 1}
                </div>
                {(() => {
                  const activeLv = getLevelInfo(
                    offlineGame ? offlineGame.level : room?.level ?? 1
                  );
                  return (
                    <div className="px-1 py-0.5 rounded bg-[#2b1102] border border-[#61330e] text-[8.5px] font-extrabold text-amber-200 truncate">
                      <span className="text-[#ffd000] mr-0.5">{activeLv.symbol}</span>
                      {activeLv.shortRule}
                    </div>
                  );
                })()}
              </div>

              {offlineGame ? (
                <div className="w-full grid grid-cols-2 gap-0.5 border-t border-[#4f2808] pt-1">
                  <div>
                    <div className="text-[9px] font-extrabold text-[#b88635]">
                      ĐỔI
                    </div>
                    <div className="font-arcade text-base font-bold text-[#ffd000] leading-tight">
                      {offlineGame.shufflesLeft}
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] font-extrabold text-[#b88635]">
                      ĐIỂM
                    </div>
                    <div className="font-arcade text-base font-bold text-[#ffd000] leading-tight">
                      {offlineGame.score}
                    </div>
                  </div>
                </div>
              ) : (
                room && (
                  <div className="w-full border-t border-[#4f2808] pt-1">
                    <LiveLeaderboard
                      players={room.players}
                      myToken={playerToken}
                      mode={room.mode}
                      totalPairs={room.totalTiles / 2}
                      compact
                      speakingTokens={voice.speakingTokens}
                      peerMicStates={voice.peerMicStates}
                      mutedPeers={voice.mutedPeers}
                    />
                  </div>
                )
              )}
            </aside>

            {/* CENTER MAXIMIZED 9x16 BOARD (FILLS ~98% OF MOBILE LANDSCAPE HEIGHT) */}
            <div className="flex-1 min-w-0 h-full flex items-center justify-center">
              <div
                style={{
                  maxWidth: `${Math.max(260, Math.floor((stageH - 10) * 1.3975))}px`,
                }}
                className="w-full flex items-center justify-center"
              >
                <PikachuBoard
                  board={offlineGame ? offlineGame.board : room!.myBoard}
                  selected={selectedCell}
                  hintPair={hintPair}
                  rejectedPair={rejectedPair}
                  lightnings={lightnings}
                  shaking={boardShaking}
                  disabled={
                    offlineGame
                      ? offlineGame.finished
                      : room?.status !== "playing"
                  }
                  onCellClick={handleCellClick}
                />
              </div>
            </div>

            {/* RIGHT TIME BAR + VERTICAL TOUCH CONTROLS */}
            <div className="shrink-0 flex items-stretch gap-1.5 py-0.5">
              <ClassicVerticalTimeBar
                compact
                timeRemaining={
                  offlineGame ? offlineGame.timeRemaining : room!.timeRemaining
                }
                durationSeconds={
                  offlineGame
                    ? offlineGame.durationSeconds
                    : room!.durationSeconds
                }
              />

              <div className="flex flex-col items-center justify-between py-1 px-1 bg-[#1b0901]/65 border border-[#5c3110]/80 rounded-xl">
                {/* Hint */}
                <button
                  type="button"
                  disabled={
                    offlineGame
                      ? offlineGame.hintsLeft <= 0 || offlineGame.finished
                      : room?.status !== "playing" || (me?.hintsLeft ?? 0) <= 0
                  }
                  onClick={handleHintAction}
                  title="Gợi ý"
                  className="relative w-8 h-8 rounded-lg bg-[#ffd000]/15 border border-[#ffd000]/45 flex items-center justify-center text-[#ffd000] disabled:opacity-35 active:scale-95"
                >
                  <Lightbulb className="w-4 h-4" />
                  <span className="absolute -top-1 -right-1 px-1 rounded-full bg-[#ffd000] text-[#2b1102] text-[9px] font-black leading-tight">
                    {offlineGame ? offlineGame.hintsLeft : me?.hintsLeft ?? 0}
                  </span>
                </button>

                {/* Shuffle */}
                <button
                  type="button"
                  disabled={
                    offlineGame
                      ? offlineGame.shufflesLeft <= 0 || offlineGame.finished
                      : room?.status !== "playing" ||
                        room.mode === "shared" ||
                        (me?.shufflesLeft ?? 0) <= 0
                  }
                  onClick={handleShuffleAction}
                  title="Đổi vị trí"
                  className="w-8 h-8 rounded-lg bg-[#ffd000]/15 border border-[#ffd000]/45 flex items-center justify-center text-[#ffd000] disabled:opacity-35 active:scale-95"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>

                {/* Voice Chat Mic (Mobile Landscape) */}
                {!offlineGame && room && (
                  <button
                    type="button"
                    onClick={voice.toggleMic}
                    title={voice.micEnabled ? "Tắt Micro" : "Bật Micro (Voice Chat)"}
                    className={`relative w-8 h-8 rounded-lg border flex items-center justify-center active:scale-95 ${
                      voice.micEnabled
                        ? "bg-lime-500/25 border-lime-400 text-lime-300"
                        : "bg-[#ffd000]/15 border-[#ffd000]/45 text-[#ffd000]"
                    }`}
                  >
                    {voice.micEnabled ? (
                      <Mic className="w-4 h-4" />
                    ) : (
                      <MicOff className="w-4 h-4 opacity-70" />
                    )}
                  </button>
                )}

                {/* Room Chat (Mobile Landscape) */}
                {!offlineGame && room && (
                  <button
                    type="button"
                    onClick={handleToggleChatDrawer}
                    title="Chat phòng"
                    className={`relative w-8 h-8 rounded-lg border flex items-center justify-center active:scale-95 ${
                      chatOpen
                        ? "bg-[#ffd000] border-[#ffd000] text-[#2b1102]"
                        : "bg-[#ffd000]/15 border-[#ffd000]/45 text-[#ffd000]"
                    }`}
                  >
                    <MessageCircle className="w-4 h-4" />
                    {unreadChatCount > 0 && !chatOpen && (
                      <span className="absolute -top-1 -right-1 px-1 rounded-full bg-red-500 text-white text-[9px] font-black leading-tight">
                        {unreadChatCount}
                      </span>
                    )}
                  </button>
                )}

                {/* Background Music (Original Kawai 2003 BGM) */}
                <button
                  type="button"
                  onClick={toggleBgm}
                  title={bgmMuted ? "Bật nhạc nền gốc" : "Tắt nhạc nền gốc"}
                  className="relative w-8 h-8 rounded-lg bg-[#ffd000]/15 border border-[#ffd000]/45 flex items-center justify-center text-[#ffd000] active:scale-95"
                >
                  <Music
                    className={`w-4 h-4 ${
                      bgmMuted ? "text-red-400 opacity-60" : "text-[#ffd000]"
                    }`}
                  />
                </button>

                {/* Sound Effects */}
                <button
                  type="button"
                  onClick={toggleMute}
                  title={muted ? "Bật hiệu ứng âm thanh" : "Tắt hiệu ứng âm thanh"}
                  className="w-8 h-8 rounded-lg bg-[#ffd000]/15 border border-[#ffd000]/45 flex items-center justify-center text-[#ffd000] active:scale-95"
                >
                  {muted ? (
                    <VolumeX className="w-4 h-4 text-red-400" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>

                {/* Rotate back to Portrait (when Forced CSS Landscape is active) OR Toggle Fullscreen */}
                {isForcedRotated ? (
                  <button
                    type="button"
                    onClick={handleToggleForcedRotate}
                    title="Xoay dọc lại"
                    className="w-8 h-8 rounded-lg bg-lime-400/20 border border-lime-400/60 flex items-center justify-center text-lime-300 active:scale-95"
                  >
                    <Smartphone className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleToggleFullscreenOnly}
                    title="Toàn màn hình"
                    className="w-8 h-8 rounded-lg bg-[#ffd000]/15 border border-[#ffd000]/45 flex items-center justify-center text-[#ffd000] active:scale-95"
                  >
                    {isFullscreen ? (
                      <Minimize2 className="w-4 h-4" />
                    ) : (
                      <Maximize2 className="w-4 h-4" />
                    )}
                  </button>
                )}

                {/* Replay (Offline) */}
                {offlineGame && (
                  <button
                    type="button"
                    onClick={() => startOfflineClassic(offlineGame.level, 0)}
                    title="Chơi lại màn này"
                    className="w-8 h-8 rounded-lg bg-[#ffd000]/15 border border-[#ffd000]/45 flex items-center justify-center text-[#ffd000] active:scale-95"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}

                {/* Exit to Lobby */}
                <button
                  type="button"
                  onClick={() => {
                    if (offlineGame) {
                      setOfflineGame(null);
                    } else {
                      handleLeaveOnlineRoom();
                    }
                  }}
                  title="Về sảnh"
                  className="w-8 h-8 rounded-lg bg-red-950/60 border border-red-500/40 flex items-center justify-center text-red-300 active:scale-95"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>

            {chatOpen && !offlineGame && room && (
              <div className="absolute right-12 bottom-2 z-40 w-72 sm:w-80 shadow-2xl">
                <RoomChat
                  messages={chatMessages}
                  myToken={playerToken}
                  onSendMessage={handleSendRoomChat}
                  onClose={() => setChatOpen(false)}
                  compact
                />
              </div>
            )}
          </div>
        ) : (
          /* ---- DESKTOP & PORTRAIT CLASSIC LAYOUT ---- */
          <div className="max-w-[1720px] w-full mx-auto px-1.5 sm:px-3 py-1 sm:py-2 flex flex-col">
            {/* Mobile Portrait Rotate Suggestion Banner */}
            {isMobilePortrait && !dismissedRotateTip && (
              <div className="mb-2 bg-gradient-to-r from-[#4a2104] via-[#381703] to-[#4a2104] border border-[#ffd000]/60 rounded-xl px-3 py-2 flex items-center justify-between gap-2 shadow-lg">
                <div className="flex items-center gap-2 min-w-0">
                  <Smartphone className="w-5 h-5 text-[#ffd000] -rotate-90 shrink-0 animate-pulse" />
                  <span className="text-xs font-bold text-amber-100 leading-tight">
                    Xoay ngang điện thoại để bàn cờ to & rõ nét gấp đôi!
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleToggleForcedRotate}
                    className="px-2.5 py-1 rounded-lg bg-[#ffd000] text-[#2b1102] text-xs font-black shadow cursor-pointer"
                  >
                    Xoay ngang
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedRotateTip(true)}
                    className="p-1 rounded-lg text-amber-300/80 hover:text-white"
                    aria-label="Đóng gợi ý"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Opponent disconnect banner in Online 1v1 */}
            {room && opponentGraceSeconds !== null && room.status === "playing" && (
              <div className="mb-2 bg-red-950/80 border border-red-500/50 text-amber-200 px-3 py-1.5 rounded-lg text-xs sm:text-sm flex items-center justify-center gap-2">
                <WifiOff className="w-4 h-4 text-red-400 animate-pulse" />
                <span>
                  Đối thủ mất mạng! Chờ kết nối lại trong{" "}
                  <strong>{opponentGraceSeconds}s</strong>...
                </span>
              </div>
            )}

            {/* Classic 3-Column Layout: [Left Stats & Live Leaderboard] + [Center 9x16 Board] + [Right Vertical Time Bar] */}
            <div className="flex flex-col lg:flex-row items-center lg:items-stretch justify-center gap-1.5 sm:gap-3">
              {/* LEFT SIDEBAR: Classic Logo + MÀN / LƯỢT ĐỔI / ĐIỂM / BẢNG XẾP HẠNG REALTIME */}
              <aside
                className={`w-full ${
                  room ? "lg:w-48 xl:w-52" : "lg:w-36 xl:w-40"
                } shrink-0 flex flex-col lg:justify-center gap-2 lg:gap-3 px-1`}
              >
                <div className="flex lg:flex-col items-center justify-between lg:justify-center gap-2 lg:gap-3 w-full text-center select-none">
                  <ClassicLogo className="w-24 sm:w-32 lg:w-36 shrink-0" />

                  <div className="flex lg:flex-col items-center justify-around flex-1 w-full gap-3 lg:gap-2.5">
                    {/* STAT 1: BÀN (1..9) + QUY LUẬT DỒN Ô */}
                    <div>
                      <div className="text-xs sm:text-base lg:text-lg font-extrabold uppercase tracking-wider text-[#b88635] drop-shadow">
                        {offlineGame
                          ? "BÀN"
                          : room && room.players.length > 2
                          ? `ĐẤU ${room.players.length} NGƯỜI • MÀN`
                          : "MÀN 1v1"}
                      </div>
                      <div className="font-arcade text-2xl sm:text-4xl font-bold text-[#ffd000] drop-shadow-[0_3px_4px_rgba(0,0,0,0.85)] leading-tight">
                        {offlineGame
                          ? clampLevel(offlineGame.level)
                          : room?.level ?? 1}
                      </div>
                      {(() => {
                        const activeLv = getLevelInfo(
                          offlineGame ? offlineGame.level : room?.level ?? 1
                        );
                        return (
                          <div
                            className="mt-0.5 px-2 py-0.5 rounded bg-[#1b0901]/80 border border-[#61330e] text-[11px] font-extrabold text-amber-200 leading-snug"
                            title={activeLv.description}
                          >
                            <span className="text-[#ffd000] mr-1">
                              {activeLv.symbol}
                            </span>
                            <span>{activeLv.shortRule}</span>
                          </div>
                        );
                      })()}
                      {room && (
                        <div className="text-[11px] font-bold text-[#d4a048] mt-0.5">
                          {room.mode === "shared"
                            ? "Chung 1 bảng"
                            : room.players.length > 2
                            ? `Đua ${room.players.length} bảng`
                            : "Đua 2 bảng"}
                        </div>
                      )}
                    </div>

                    {/* STAT 2 & 3: LƯỢT ĐỔI + ĐIỂM (Offline shows full big counters; Online shows Shuffles + Live Leaderboard) */}
                    {offlineGame ? (
                      <>
                        <div>
                          <div className="text-sm sm:text-lg font-extrabold uppercase tracking-wider text-[#b88635] drop-shadow">
                            LƯỢT ĐỔI
                          </div>
                          <div className="font-arcade text-2xl sm:text-4xl font-bold text-[#ffd000] drop-shadow-[0_3px_4px_rgba(0,0,0,0.85)] leading-tight">
                            {offlineGame.shufflesLeft}
                          </div>
                        </div>

                        <div>
                          <div className="text-sm sm:text-lg font-extrabold uppercase tracking-wider text-[#b88635] drop-shadow">
                            ĐIỂM
                          </div>
                          <div className="font-arcade text-2xl sm:text-4xl font-bold text-[#ffd000] drop-shadow-[0_3px_4px_rgba(0,0,0,0.85)] leading-tight">
                            {offlineGame.score}
                          </div>
                          {offlineGame.combo >= 2 && (
                            <div className="text-xs font-black text-lime-400">
                              Combo x{offlineGame.combo}
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      room &&
                      room.mode === "dual" && (
                        <div>
                          <div className="text-xs font-extrabold uppercase tracking-wider text-[#b88635]">
                            LƯỢT ĐỔI
                          </div>
                          <div className="font-arcade text-xl sm:text-2xl font-bold text-[#ffd000] leading-tight">
                            {me?.shufflesLeft ?? 0}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* REAL-TIME LEADERBOARD FOR ONLINE MATCHES (2..4 PLAYERS) */}
                {room && (
                  <div className="w-full space-y-1.5">
                    <LiveLeaderboard
                      players={room.players}
                      myToken={playerToken}
                      mode={room.mode}
                      totalPairs={room.totalTiles / 2}
                      speakingTokens={voice.speakingTokens}
                      peerMicStates={voice.peerMicStates}
                      mutedPeers={voice.mutedPeers}
                      onToggleMutePeer={voice.toggleMutePeer}
                    />
                    {room.mode === "dual" &&
                      room.players.length === 2 &&
                      opponent && (
                        <div className="hidden lg:block">
                          <OpponentMiniBoard
                            mask={room.opponentOccupiedMask}
                            rows={room.rows}
                            cols={room.cols}
                            opponentName={opponent.name}
                            completionPercent={opponent.completionPercent}
                          />
                        </div>
                      )}
                  </div>
                )}
              </aside>

              {/* CENTER + RIGHT TIME BAR */}
              <div className="flex-1 w-full flex items-stretch justify-center gap-1 sm:gap-2">
                <div className="flex-1 max-w-[min(1380px,calc((100vh-54px)*1.40))] flex flex-col justify-center">
                  <PikachuBoard
                    board={offlineGame ? offlineGame.board : room!.myBoard}
                    selected={selectedCell}
                    hintPair={hintPair}
                    rejectedPair={rejectedPair}
                    lightnings={lightnings}
                    shaking={boardShaking}
                    disabled={
                      offlineGame
                        ? offlineGame.finished
                        : room?.status !== "playing"
                    }
                    onCellClick={handleCellClick}
                  />
                </div>

                {/* Iconic Classic Vertical Green-Yellow-Red Time Bar */}
                <ClassicVerticalTimeBar
                  timeRemaining={
                    offlineGame ? offlineGame.timeRemaining : room!.timeRemaining
                  }
                  durationSeconds={
                    offlineGame
                      ? offlineGame.durationSeconds
                      : room!.durationSeconds
                  }
                />
              </div>
            </div>

            {/* CLASSIC BOTTOM ACTION BAR (Matches screenshot: Tắt âm thanh | Đổi vị trí | Gợi ý | Xoay ngang | Chơi lại / Thoát) */}
            <div className="mt-0.5 flex flex-wrap items-center justify-center gap-4 sm:gap-8 py-1 select-none">
              {/* Voice Chat Mic Toggle (Online Only) */}
              {!offlineGame && room && (
                <button
                  type="button"
                  onClick={voice.toggleMic}
                  className={`group flex items-center gap-2 font-bold text-xs sm:text-base transition cursor-pointer ${
                    voice.micEnabled
                      ? "text-lime-400 hover:text-lime-300"
                      : "text-[#d9a441] hover:text-[#ffd000]"
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-full border flex items-center justify-center group-hover:scale-110 transition ${
                      voice.micEnabled
                        ? "bg-lime-500/20 border-lime-400 text-lime-300"
                        : "bg-[#ffd000]/15 border-[#ffd000]/40 text-[#ffd000]"
                    }`}
                  >
                    {voice.micEnabled ? (
                      <Mic className="w-4 h-4" />
                    ) : (
                      <MicOff className="w-4 h-4 opacity-75" />
                    )}
                  </span>
                  <span>{voice.micEnabled ? "Đang bật Mic" : "Bật Mic"}</span>
                </button>
              )}

              {/* Room Chat Drawer Toggle (Online Only) */}
              {!offlineGame && room && (
                <button
                  type="button"
                  onClick={handleToggleChatDrawer}
                  className={`relative group flex items-center gap-2 font-bold text-xs sm:text-base transition cursor-pointer ${
                    chatOpen
                      ? "text-[#ffd000]"
                      : "text-[#d9a441] hover:text-[#ffd000]"
                  }`}
                >
                  <span
                    className={`relative w-7 h-7 rounded-full border flex items-center justify-center group-hover:scale-110 transition ${
                      chatOpen
                        ? "bg-[#ffd000] border-[#ffd000] text-[#2b1102]"
                        : "bg-[#ffd000]/15 border-[#ffd000]/40 text-[#ffd000]"
                    }`}
                  >
                    <MessageCircle className="w-4 h-4" />
                    {unreadChatCount > 0 && !chatOpen && (
                      <span className="absolute -top-1 -right-1 px-1 rounded-full bg-red-500 text-white text-[9px] font-black leading-tight">
                        {unreadChatCount}
                      </span>
                    )}
                  </span>
                  <span>Chat</span>
                </button>
              )}

              {/* 0. Original Kawai 2003 Background Music Toggle */}
              <button
                type="button"
                onClick={toggleBgm}
                className="group flex items-center gap-2 text-[#d9a441] hover:text-[#ffd000] font-bold text-xs sm:text-base transition cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-[#ffd000]/15 border border-[#ffd000]/40 flex items-center justify-center text-[#ffd000] group-hover:scale-110 transition">
                  <Music
                    className={`w-4 h-4 ${
                      bgmMuted ? "text-red-400 opacity-65" : "text-[#ffd000]"
                    }`}
                  />
                </span>
                <span>{bgmMuted ? "Bật nhạc nền" : "Tắt nhạc nền"}</span>
              </button>

              {/* 1. Sound Effects Toggle */}
              <button
                type="button"
                onClick={toggleMute}
                className="group flex items-center gap-2 text-[#d9a441] hover:text-[#ffd000] font-bold text-xs sm:text-base transition cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-[#ffd000]/15 border border-[#ffd000]/40 flex items-center justify-center text-[#ffd000] group-hover:scale-110 transition">
                  {muted ? (
                    <VolumeX className="w-4 h-4 text-red-400" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </span>
                <span>{muted ? "Bật âm" : "Tắt âm"}</span>
              </button>

              {/* 2. Shuffle ("Đổi vị trí") */}
              <button
                type="button"
                disabled={
                  offlineGame
                    ? offlineGame.shufflesLeft <= 0 || offlineGame.finished
                    : room?.status !== "playing" ||
                      room.mode === "shared" ||
                      (me?.shufflesLeft ?? 0) <= 0
                }
                onClick={handleShuffleAction}
                title={
                  room?.mode === "shared"
                    ? "Chế độ Chung 1 bảng tự động đổi vị trí khi hết nước đi"
                    : "Đổi vị trí các ô còn lại"
                }
                className="group flex items-center gap-2 text-[#d9a441] hover:text-[#ffd000] disabled:opacity-40 font-bold text-xs sm:text-base transition cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-[#ffd000]/15 border border-[#ffd000]/40 flex items-center justify-center text-[#ffd000] group-hover:rotate-180 transition duration-300">
                  <RefreshCw className="w-4 h-4" />
                </span>
                <span>Đổi vị trí</span>
              </button>

              {/* 3. Hint ("Gợi ý") */}
              <button
                type="button"
                disabled={
                  offlineGame
                    ? offlineGame.hintsLeft <= 0 || offlineGame.finished
                    : room?.status !== "playing" || (me?.hintsLeft ?? 0) <= 0
                }
                onClick={handleHintAction}
                className="group flex items-center gap-2 text-[#d9a441] hover:text-[#ffd000] disabled:opacity-40 font-bold text-xs sm:text-base transition cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-[#ffd000]/15 border border-[#ffd000]/40 flex items-center justify-center text-[#ffd000] group-hover:scale-110 transition">
                  <Lightbulb className="w-4 h-4" />
                </span>
                <span>
                  Gợi ý (
                  {offlineGame ? offlineGame.hintsLeft : me?.hintsLeft ?? 0})
                </span>
              </button>

              {/* Mobile/Tablet 1-Tap Instant Rotate Button */}
              <button
                type="button"
                onClick={handleToggleForcedRotate}
                className="lg:hidden group flex items-center gap-1.5 text-[#ffd000] hover:text-amber-200 font-bold text-xs sm:text-sm transition cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-[#ffd000]/20 border border-[#ffd000]/60 flex items-center justify-center text-[#ffd000]">
                  <Smartphone className="w-4 h-4 -rotate-90" />
                </span>
                <span>Xoay ngang</span>
              </button>

              {/* 4. Replay (Offline) */}
              {offlineGame && (
                <button
                  type="button"
                  onClick={() => startOfflineClassic(offlineGame.level, 0)}
                  className="group flex items-center gap-2 text-[#d9a441] hover:text-[#ffd000] font-bold text-xs sm:text-base transition cursor-pointer"
                >
                  <span className="w-7 h-7 rounded-full bg-[#ffd000]/15 border border-[#ffd000]/40 flex items-center justify-center text-[#ffd000] group-hover:scale-110 transition">
                    <RotateCcw className="w-4 h-4" />
                  </span>
                  <span>Chơi lại</span>
                </button>
              )}

              {/* 5. Back to Lobby ("Về sảnh") */}
              <button
                type="button"
                onClick={() => {
                  if (offlineGame) {
                    setOfflineGame(null);
                  } else {
                    handleLeaveOnlineRoom();
                  }
                }}
                className="group flex items-center gap-2 text-[#d9a441] hover:text-red-400 font-bold text-xs sm:text-base transition cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-[#ffd000]/15 border border-[#ffd000]/40 flex items-center justify-center text-[#ffd000] group-hover:text-red-400 transition">
                  <LogOut className="w-4 h-4" />
                </span>
                <span>Về sảnh</span>
              </button>
            </div>

            {chatOpen && !offlineGame && room && (
              <div className="fixed right-3 bottom-14 z-40 w-80 sm:w-96 shadow-2xl">
                <RoomChat
                  messages={chatMessages}
                  myToken={playerToken}
                  onSendMessage={handleSendRoomChat}
                  onClose={() => setChatOpen(false)}
                />
              </div>
            )}
          </div>
        )
      ) : null}

      {/* Shared Modals for BOTH Mobile Landscape & Desktop/Portrait when Playing/Countdown/Finished */}
      {(offlineGame || (room && room.status !== "waiting")) && (
        <>

          {/* 3-2-1 Countdown Overlay (Online 1v1 & 4-Player Arena) */}
          {room && room.status === "countdown" && (
            <div className="fixed inset-0 z-50 bg-[#1a0901]/85 backdrop-blur-sm flex flex-col items-center justify-center px-4 py-2 text-center">
              <ClassicLogo className="w-32 sm:w-48 mb-1 sm:mb-2" />
              <span className="text-[11px] sm:text-xs uppercase tracking-widest text-[#d4a048] font-bold">
                {room.players.length > 2
                  ? `Đấu Trường ${room.players.length} Người: `
                  : "Solo 1v1: "}
                {room.mode === "shared"
                  ? "Chung 1 Bảng Tranh Giành"
                  : "Đua Tốc Độ Nhiều Bảng"}
              </span>
              {(() => {
                const lvInfo = getLevelInfo(room.level);
                return (
                  <div className="mt-1.5 mb-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-[#2b1102] border border-[#ffd000]/50">
                    <div className="text-sm sm:text-lg font-black text-[#ffd000]">
                      {lvInfo.name.toUpperCase()}: {lvInfo.shortRule.toUpperCase()} ({lvInfo.symbol})
                    </div>
                    <div className="text-[11px] sm:text-xs text-amber-200/85">{lvInfo.description}</div>
                  </div>
                );
              })()}
              <div className="font-arcade text-6xl sm:text-8xl font-bold text-[#ffd000] drop-shadow-[0_0_25px_rgba(255,208,0,0.65)] animate-bounce">
                {room.countdownRemaining}
              </div>
            </div>
          )}

          {/* Offline Classic Victory / Timeout Modal */}
          {offlineGame && offlineGame.finished && (
            <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3">
              <div className="bg-[#2b1102] border-2 border-[#c7953b] rounded-2xl max-w-md w-full max-h-[94dvh] overflow-y-auto p-4 sm:p-6 text-center space-y-3 sm:space-y-4 shadow-2xl">
                <ClassicLogo className="w-40 mx-auto" />
                <h2 className="text-2xl font-black text-[#ffd000]">
                  {offlineGame.won
                    ? offlineGame.level >= TOTAL_LEVELS
                      ? "PHÁ ĐẢO ĐỦ 9 MÀN PIKACHU!"
                      : `HOÀN THÀNH MÀN ${offlineGame.level}!`
                    : "HẾT THỜI GIAN!"}
                </h2>
                <p className="text-amber-200 text-sm">
                  Điểm số:{" "}
                  <strong className="font-arcade text-2xl text-[#ffd000]">
                    {offlineGame.score}
                  </strong>
                </p>
                {offlineGame.won && offlineGame.level < TOTAL_LEVELS && (
                  <p className="text-xs text-lime-300 font-bold">
                    Tiếp theo — Màn {offlineGame.level + 1}:{" "}
                    {getLevelInfo(offlineGame.level + 1).shortRule} (
                    {getLevelInfo(offlineGame.level + 1).symbol})
                  </p>
                )}
                <div className="flex gap-3 pt-2">
                  {offlineGame.won ? (
                    <button
                      type="button"
                      onClick={() =>
                        startOfflineClassic(
                          offlineGame.level >= TOTAL_LEVELS
                            ? 1
                            : offlineGame.level + 1,
                          offlineGame.level >= TOTAL_LEVELS ? 0 : offlineGame.score
                        )
                      }
                      className="flex-1 py-2.5 rounded-xl bg-[#ffd000] hover:bg-amber-300 text-[#2b1102] font-black cursor-pointer"
                    >
                      {offlineGame.level >= TOTAL_LEVELS
                        ? "Chơi lại từ Màn 1"
                        : `Qua Màn ${offlineGame.level + 1}`}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => startOfflineClassic(offlineGame.level, 0)}
                      className="flex-1 py-2.5 rounded-xl bg-[#ffd000] hover:bg-amber-300 text-[#2b1102] font-black cursor-pointer"
                    >
                      Thử lại Màn {offlineGame.level}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOfflineGame(null)}
                    className="flex-1 py-2.5 rounded-xl bg-[#472006] hover:bg-[#5c2a09] border border-[#8c5219] text-amber-100 font-bold cursor-pointer"
                  >
                    Về Sảnh 1v1
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Online 1v1 & 4-Player Final Ranked Podium Modal */}
          {room && room.status === "finished" && (
            <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3">
              <div className="bg-[#2b1102] border-2 border-[#c7953b] rounded-3xl max-w-md w-full max-h-[94dvh] overflow-y-auto p-4 sm:p-6 text-center space-y-3.5 sm:space-y-4 shadow-2xl">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-[#ffd000]/15 border border-[#ffd000]/50 flex items-center justify-center text-[#ffd000]">
                  <Trophy className="w-8 h-8" />
                </div>

                <div>
                  <h2 className="text-2xl sm:text-3xl font-black text-[#ffd000]">
                    {room.winnerToken === playerToken
                      ? room.players.length > 2
                        ? "TOP 1 VÔ ĐỊCH!"
                        : "CHIẾN THẮNG!"
                      : room.winnerToken === "draw"
                      ? "HÒA NHAU!"
                      : room.players.length > 2
                      ? `HẠNG #${
                          sortPlayersByRank(room.players).findIndex(
                            (p) => p.token === playerToken
                          ) + 1
                        }`
                      : "THẤT BẠI!"}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#d4a048] mt-1">
                    {getWinReasonText(room.winReason)}
                  </p>
                  {room.levelOption === -1 && (
                    <div className="mt-1.5 inline-block px-3 py-0.5 rounded-full bg-[#1b0901] border border-[#61330e] text-xs font-extrabold text-lime-300">
                      Chuỗi Màn {room.level}/{TOTAL_LEVELS}
                    </div>
                  )}
                </div>

                <div className="bg-[#1b0901] border border-[#5c3110] rounded-2xl p-3 space-y-2 text-sm">
                  {sortPlayersByRank(room.players).map((p, idx) => {
                    const isWinner = room.winnerToken === p.token;
                    const isMeRow = p.token === playerToken;
                    const accent = getSeatAccent(p.seat, isMeRow);
                    return (
                      <div
                        key={p.token}
                        className={`flex items-center justify-between p-2.5 rounded-xl border ${
                          isWinner
                            ? "bg-[#ffd000]/15 border-[#ffd000]/50"
                            : "bg-[#2b1102]/70 border-[#4f2808]"
                        }`}
                      >
                        <div className="text-left min-w-0">
                          <div className="font-extrabold text-amber-100 flex items-center gap-1.5">
                            <span className="font-arcade text-xs px-1.5 py-0.5 rounded bg-[#140700] text-[#ffd000] border border-[#61330e]">
                              #{idx + 1}
                            </span>
                            {isWinner && (
                              <Crown className="w-4 h-4 text-[#ffd000] shrink-0" />
                            )}
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${accent.dot}`}
                            />
                            <span className="truncate">
                              {p.name} {isMeRow && "(Bạn)"}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#b88635] mt-0.5">
                            {p.pairsMatched} cặp • Combo x{p.maxCombo} •{" "}
                            <strong className="text-amber-200">
                              {p.wins} trận thắng
                            </strong>
                          </div>
                        </div>
                        <div className="font-arcade text-xl sm:text-2xl font-bold text-[#ffd000] shrink-0 ml-2">
                          {p.score}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  {room.players.filter((p) => p.connected).length >= 2 && (
                    <>
                      <button
                        type="button"
                        disabled={me?.ready}
                        onClick={() =>
                          socketRef.current?.emit("request_rematch", {
                            token: playerToken,
                            nextLevel: true,
                          })
                        }
                        className="flex-1 py-2.5 px-3 rounded-xl bg-[#ffd000] hover:bg-amber-300 disabled:opacity-50 text-[#2b1102] font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 cursor-pointer transition"
                      >
                        <RefreshCw className="w-4 h-4" />
                        {me?.ready
                          ? `Đang chờ (${
                              room.players.filter((p) => p.ready).length
                            }/${room.players.filter((p) => p.connected).length})...`
                          : `Qua Màn ${(room.level % TOTAL_LEVELS) + 1}`}
                      </button>

                      {!me?.ready && (
                        <button
                          type="button"
                          onClick={() =>
                            socketRef.current?.emit("request_rematch", {
                              token: playerToken,
                              nextLevel: false,
                            })
                          }
                          className="py-2.5 px-3 rounded-xl bg-lime-500/20 hover:bg-lime-500/30 border border-lime-400/40 text-lime-300 font-extrabold text-xs sm:text-sm cursor-pointer transition"
                        >
                          Đấu lại {room.levelOption === 0 ? "Ngẫu nhiên" : `Màn ${room.level}`}
                        </button>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={handleLeaveOnlineRoom}
                    className="py-2.5 px-4 rounded-xl bg-[#472006] hover:bg-[#5c2a09] border border-[#8c5219] text-amber-100 font-bold text-xs sm:text-sm cursor-pointer transition"
                  >
                    Về Sảnh
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {!offlineGame && room && room.status === "waiting" ? (
        /* ========================================================================
            2. PRIVATE ROOM WAITING LOBBY (3-COLUMN ZERO-SCROLL VINTAGE LAYOUT)
        ======================================================================== */
        <div className="max-w-[1520px] mx-auto w-full px-3 sm:px-5 py-3 safe-landscape-pad desktop-one-screen flex items-center">
          <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
            {/* CENTER 6 COLS (1st on mobile, middle on desktop): Room Config & Player Slots */}
            <div className="order-1 lg:order-2 lg:col-span-6 bg-[#281002]/90 border-2 border-[#9e621e] rounded-3xl p-4 sm:p-5 shadow-2xl flex flex-col justify-between gap-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#5c3110] pb-3.5">
                <div className="flex items-center gap-3">
                  <ClassicLogo className="w-28" />
                  <div>
                    <span className="text-[11px] uppercase tracking-wider font-bold text-[#c7953b] block">
                      Mã Phòng Đấu Bạn Bè
                    </span>
                    <div className="font-arcade text-2xl sm:text-3xl font-bold tracking-widest text-[#ffd000]">
                      {room.roomId}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={
                      isPortraitViewport || isForcedRotated
                        ? handleToggleForcedRotate
                        : handleToggleFullscreenOnly
                    }
                    className={`lg:hidden px-2.5 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                      isForcedRotated
                        ? "bg-lime-500/20 border-lime-400/60 text-lime-300"
                        : "bg-[#472006] border-[#ffd000]/50 text-[#ffd000]"
                    }`}
                  >
                    <Smartphone
                      className={`w-3.5 h-3.5 ${isForcedRotated ? "" : "-rotate-90"}`}
                    />
                    <span>{isForcedRotated ? "Xoay dọc" : "Xoay ngang"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => copyRoomCode(room.roomId)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#472006] hover:bg-[#5c2a09] border border-[#8c5219] text-xs font-bold text-amber-100 flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedType === "code" ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-lime-400" /> Đã chép
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" /> Chép mã
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyInviteLink(room.roomId)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#ffd000]/20 hover:bg-[#ffd000]/30 border border-[#ffd000]/50 text-[#ffd000] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedType === "link" ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-lime-400" /> Đã chép
                      </>
                    ) : (
                      <>
                        <Link2 className="w-3.5 h-3.5" /> Link mời
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={voice.toggleMic}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                      voice.micEnabled
                        ? "bg-lime-500/25 border-lime-400 text-lime-300"
                        : "bg-[#472006] hover:bg-[#5c2a09] border-[#8c5219] text-amber-200"
                    }`}
                    title={voice.micEnabled ? "Tắt Micro" : "Bật Micro (Voice Chat)"}
                  >
                    {voice.micEnabled ? (
                      <>
                        <Mic className="w-3.5 h-3.5" /> Mic Bật
                      </>
                    ) : (
                      <>
                        <MicOff className="w-3.5 h-3.5" /> Mic Tắt
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={toggleBgm}
                    className="p-2 rounded-lg bg-[#472006] hover:bg-[#5c2a09] border border-[#8c5219] text-[#ffd000] cursor-pointer"
                    title={bgmMuted ? "Bật nhạc nền gốc" : "Tắt nhạc nền gốc"}
                  >
                    <Music
                      className={`w-4 h-4 ${
                        bgmMuted ? "text-red-400 opacity-60" : "text-[#ffd000]"
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={handleLeaveOnlineRoom}
                    className="p-2 rounded-lg bg-[#472006] hover:bg-red-900/60 border border-[#8c5219] text-amber-200 cursor-pointer"
                    title="Rời phòng"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Room Capacity (2 vs 4 players) + Mode Switcher */}
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={room.hostToken !== playerToken}
                    onClick={() =>
                      socketRef.current?.emit("set_room_max_players", {
                        token: playerToken,
                        maxPlayers: 2,
                      })
                    }
                    className={`py-2 px-3 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 transition ${
                      room.maxPlayers === 2
                        ? "border-[#ffd000] bg-[#ffd000] text-[#2b1102]"
                        : "border-[#5c3110] bg-[#1a0901]/70 text-[#d4a048]"
                    } ${
                      room.hostToken === playerToken
                        ? "cursor-pointer"
                        : "opacity-80 cursor-default"
                    }`}
                  >
                    <Swords className="w-3.5 h-3.5" />
                    <span>Solo 1v1 (2 người)</span>
                  </button>

                  <button
                    type="button"
                    disabled={room.hostToken !== playerToken}
                    onClick={() =>
                      socketRef.current?.emit("set_room_max_players", {
                        token: playerToken,
                        maxPlayers: 4,
                      })
                    }
                    className={`py-2 px-3 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 transition ${
                      room.maxPlayers === 4
                        ? "border-[#ffd000] bg-[#ffd000] text-[#2b1102]"
                        : "border-[#5c3110] bg-[#1a0901]/70 text-[#d4a048]"
                    } ${
                      room.hostToken === playerToken
                        ? "cursor-pointer"
                        : "opacity-80 cursor-default"
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Đấu Trường (Tối đa 4 người)</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={room.hostToken !== playerToken}
                    onClick={() =>
                      socketRef.current?.emit("set_room_mode", {
                        token: playerToken,
                        mode: "shared",
                      })
                    }
                    className={`p-2.5 rounded-xl border-2 text-left transition ${
                      room.mode === "shared"
                        ? "border-[#ffd000] bg-[#ffd000]/15 text-white"
                        : "border-[#5c3110] bg-[#1a0901]/70 text-[#b88635]"
                    } ${
                      room.hostToken === playerToken
                        ? "cursor-pointer"
                        : "opacity-85 cursor-default"
                    }`}
                  >
                    <div className="font-extrabold text-xs sm:text-sm text-[#ffd000]">
                      Chung 1 Bảng (Tranh giành)
                    </div>
                    <div className="text-[11px] text-amber-200/75 mt-0.5">
                      Cả phòng tranh nhau trên cùng 1 bảng Pikachu
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={room.hostToken !== playerToken}
                    onClick={() =>
                      socketRef.current?.emit("set_room_mode", {
                        token: playerToken,
                        mode: "dual",
                      })
                    }
                    className={`p-2.5 rounded-xl border-2 text-left transition ${
                      room.mode === "dual"
                        ? "border-[#ffd000] bg-[#ffd000]/15 text-white"
                        : "border-[#5c3110] bg-[#1a0901]/70 text-[#b88635]"
                    } ${
                      room.hostToken === playerToken
                        ? "cursor-pointer"
                        : "opacity-85 cursor-default"
                    }`}
                  >
                    <div className="font-extrabold text-xs sm:text-sm text-[#ffd000]">
                      {room.maxPlayers === 4
                        ? "Nhiều Bảng Giống Nhau (Đua BXH)"
                        : "2 Bảng Giống Nhau (Đua tốc độ)"}
                    </div>
                    <div className="text-[11px] text-amber-200/75 mt-0.5">
                      Đua tốc độ độc lập + BXH tiến độ trực tiếp
                    </div>
                  </button>
                </div>
              </div>

              {/* 9-Level Selector in Private Waiting Room */}
              <div className="space-y-1">
                <label className="text-[11px] font-extrabold uppercase tracking-wider text-[#c7953b] block">
                  Chọn Màn & Quy Luật Dồn Ô{" "}
                  {room.hostToken !== playerToken && "(Do chủ phòng chọn)"}
                </label>
                <LevelSelector
                  value={room.levelOption}
                  activePreviewLevel={room.level}
                  disabled={room.hostToken !== playerToken}
                  onChange={(lvOpt) =>
                    socketRef.current?.emit("set_room_level", {
                      token: playerToken,
                      levelOption: lvOpt,
                    })
                  }
                  compact
                />
              </div>

              {/* Dynamic 2 or 4 Player Slots */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(room.maxPlayers === 4 ? [1, 2, 3, 4] : [1, 2]).map(
                  (seatNum) => {
                    const p = room.players.find((pl) => pl.seat === seatNum);
                    const isHost = p && p.token === room.hostToken;
                    const isMeSlot = p && p.token === playerToken;
                    const accent = p
                      ? getSeatAccent(p.seat, Boolean(isMeSlot))
                      : null;

                    return (
                      <div
                        key={seatNum}
                        className={`p-3 rounded-2xl border-2 flex items-center justify-between ${
                          p
                            ? isMeSlot
                              ? "bg-[#ffd000]/10 border-[#ffd000]/60"
                              : "bg-[#1a0901]/85 border-[#8c5219]"
                            : "bg-[#1a0901]/40 border-dashed border-[#5c3110]"
                        }`}
                      >
                        {p ? (
                          <>
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-1.5">
                                {isHost && (
                                  <Crown className="w-3.5 h-3.5 text-[#ffd000] shrink-0" />
                                )}
                                {accent && (
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${accent.dot}`}
                                  />
                                )}
                                <span className="font-extrabold text-xs sm:text-sm text-amber-100 truncate">
                                  {p.name} {isMeSlot && "(Bạn)"}
                                </span>
                                {voice.speakingTokens[p.token] ? (
                                  <Mic className="w-3.5 h-3.5 text-lime-400 animate-pulse shrink-0" />
                                ) : (isMeSlot
                                    ? voice.micEnabled
                                    : voice.peerMicStates[p.token]) ? (
                                  <Mic className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
                                ) : null}
                              </div>
                              <span
                                className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                  p.ready
                                    ? "bg-lime-500/20 text-lime-300 border border-lime-500/40"
                                    : "bg-[#3b1a04] text-[#b88635]"
                                }`}
                              >
                                {p.ready ? "Đã sẵn sàng" : "Chưa sẵn sàng"}
                              </span>
                            </div>
                            {!isMeSlot && (
                              <button
                                type="button"
                                onClick={() => voice.toggleMutePeer(p.token)}
                                title={
                                  voice.mutedPeers[p.token]
                                    ? "Bật tiếng người này"
                                    : "Tắt tiếng người này"
                                }
                                className={`p-1.5 rounded-lg border transition cursor-pointer shrink-0 ${
                                  voice.mutedPeers[p.token]
                                    ? "bg-red-950/70 border-red-500/50 text-red-400"
                                    : "bg-[#3b1a04] hover:bg-[#5c2a09] border-[#8c5219]/60 text-amber-200"
                                }`}
                              >
                                {voice.mutedPeers[p.token] ? (
                                  <VolumeX className="w-3.5 h-3.5" />
                                ) : (
                                  <Volume2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </>
                        ) : (
                          <div className="text-[#b88635] text-xs py-1 flex items-center gap-2">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Vị trí #{seatNum} đang trống...
                          </div>
                        )}
                      </div>
                    );
                  }
                )}
              </div>

              {room.hostToken === playerToken ? (
                <button
                  type="button"
                  disabled={room.players.length < 2}
                  onClick={() =>
                    socketRef.current?.emit("start_game", {
                      token: playerToken,
                    })
                  }
                  className="w-full py-2.5 rounded-xl bg-[#ffd000] hover:bg-amber-300 disabled:opacity-40 text-[#2b1102] font-black text-sm sm:text-base shadow-lg cursor-pointer transition"
                >
                  {room.players.length < 2
                    ? "Cần ít nhất 2 người để bắt đầu (Mời bên phải)..."
                    : `BẮT ĐẦU BÀN ĐẤU! (${room.players.length}/${room.maxPlayers} người)`}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    socketRef.current?.emit("toggle_ready", {
                      token: playerToken,
                    })
                  }
                  className={`w-full py-2.5 rounded-xl font-black text-sm sm:text-base cursor-pointer transition ${
                    me?.ready
                      ? "bg-[#472006] text-amber-200 border border-[#8c5219]"
                      : "bg-lime-400 hover:bg-lime-300 text-[#1a0901] shadow-lg"
                  }`}
                >
                  {me?.ready ? "Hủy Sẵn Sàng" : "SẴN SÀNG!"}
                </button>
              )}
            </div>

            {/* FAR RIGHT 3 COLS: Online Users Panel to invite directly */}
            <div className="order-2 lg:order-3 lg:col-span-3 min-h-[280px] lg:min-h-0">
              <OnlineUsersPanel
                users={onlineUsers}
                myToken={playerToken}
                myName={playerName}
                currentRoomId={room.roomId}
                roomFull={room.players.length >= room.maxPlayers}
                isConnected={isConnected}
                onInvite={handleInvitePlayer}
                fullHeight
              />
            </div>

            {/* FAR LEFT 3 COLS: Standalone Room Chat Block */}
            <div className="order-3 lg:order-1 lg:col-span-3 min-h-[300px] lg:min-h-0">
              <RoomChat
                messages={chatMessages}
                myToken={playerToken}
                onSendMessage={handleSendRoomChat}
                title="Chat Phòng Chờ"
                fullHeight
              />
            </div>
          </div>
        </div>
      ) : !offlineGame && !room ? (
        /* ========================================================================
            3. HOME LOBBY (3-COLUMN ZERO-SCROLL 100VH DASHBOARD)
        ======================================================================== */
        <div className="max-w-[1560px] mx-auto w-full px-3 sm:px-5 py-2.5 lg:py-3.5 safe-landscape-pad desktop-one-screen flex flex-col justify-between gap-3">
          {/* COMPACT TOP HEADER BAR */}
          <header className="bg-[#220d02]/90 border border-[#6e3b12] rounded-2xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-3 shrink-0 shadow-lg">
            <div className="flex items-center gap-3">
              <ClassicLogo className="w-28 sm:w-32 shrink-0" />
              <div className="hidden md:block">
                <div className="text-[#ffd000] font-black text-sm sm:text-base tracking-wide leading-tight">
                  PIKACHU CỔ ĐIỂN • SOLO 1v1 & ĐẤU TRƯỜNG 4 NGƯỜI
                </div>
                <div className="text-[11px] text-[#c7953b] font-semibold">
                  Đủ 9 màn dồn ô kinh điển • Tranh giành trực tiếp & Đua tốc độ BXH Realtime
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 ml-auto">
              {/* Inline Player Name Input */}
              <div className="flex items-center gap-1.5 bg-[#140700] border border-[#7c4514] focus-within:border-[#ffd000] rounded-xl px-2.5 py-1">
                <span className="text-[11px] font-bold text-[#c7953b] whitespace-nowrap">
                  Tên:
                </span>
                <input
                  type="text"
                  maxLength={18}
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="Nhập tên..."
                  className="w-28 sm:w-36 bg-transparent focus:outline-none text-xs sm:text-sm font-extrabold text-amber-100"
                />
              </div>

              {/* Server Connection Badge */}
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border ${
                  isConnected
                    ? "bg-lime-500/15 border-lime-500/40 text-lime-300"
                    : "bg-amber-500/15 border-amber-500/40 text-amber-300"
                }`}
              >
                {isConnected ? (
                  <>
                    <Wifi className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Server Online</span>
                  </>
                ) : (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>
                      {isWakingServer ? "Đánh thức Server..." : "Đang kết nối..."}
                    </span>
                  </>
                )}
              </div>

              {/* Mobile Instant 90-deg Rotate Toggle (works without OS auto-rotate!) */}
              <button
                type="button"
                onClick={
                  isPortraitViewport || isForcedRotated
                    ? handleToggleForcedRotate
                    : handleToggleFullscreenOnly
                }
                className={`lg:hidden px-2.5 py-1.5 rounded-xl border text-xs font-extrabold flex items-center gap-1 cursor-pointer ${
                  isForcedRotated
                    ? "bg-lime-500/20 border-lime-400/60 text-lime-300"
                    : "bg-[#3b1a04] border-[#ffd000]/50 text-[#ffd000] hover:bg-[#4f2407]"
                }`}
                title={isForcedRotated ? "Xoay dọc lại" : "Xoay ngang màn hình game"}
              >
                <Smartphone
                  className={`w-4 h-4 ${isForcedRotated ? "" : "-rotate-90"}`}
                />
                <span>{isForcedRotated ? "Xoay dọc" : "Xoay ngang"}</span>
              </button>

              {/* Background Music Toggle */}
              <button
                type="button"
                onClick={toggleBgm}
                className="p-2 rounded-xl bg-[#3b1a04] border border-[#8c5219] text-[#ffd000] hover:bg-[#4f2407] cursor-pointer"
                title={bgmMuted ? "Bật nhạc nền Pikachu gốc" : "Tắt nhạc nền Pikachu gốc"}
              >
                <Music
                  className={`w-4 h-4 ${
                    bgmMuted ? "text-red-400 opacity-60" : "text-[#ffd000]"
                  }`}
                />
              </button>

              {/* Sound Effects Toggle */}
              <button
                type="button"
                onClick={toggleMute}
                className="p-2 rounded-xl bg-[#3b1a04] border border-[#8c5219] text-[#ffd000] hover:bg-[#4f2407] cursor-pointer"
                title={muted ? "Bật hiệu ứng âm thanh" : "Tắt hiệu ứng âm thanh"}
              >
                {muted ? (
                  <VolumeX className="w-4 h-4 text-red-400" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
            </div>
          </header>

          {/* BALANCED 3-COLUMN DASHBOARD (FITS 100% ON 1 SCREEN WITHOUT SCROLLING) */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch">
            {/* ==================== COLUMN 1: OFFLINE CLASSIC + ROOM/MATCH ACTIONS ==================== */}
            <div className="lg:col-span-4 flex flex-col gap-3.5 min-h-0">
              {/* Card 1A: Offline Single-player Classic 9 Levels */}
              <div className="bg-gradient-to-br from-[#4a2104] via-[#381703] to-[#2b1102] border-2 border-[#d49b35] rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 shadow-xl">
                <div>
                  <div className="text-xs font-extrabold uppercase tracking-wider text-amber-300/90">
                    Chơi 1 Người • Không cần mạng
                  </div>
                  <h3 className="text-base sm:text-lg font-black text-[#ffd000]">
                    Pikachu Cổ Điển (9 Màn)
                  </h3>
                </div>

                <div className="grid grid-cols-9 gap-1">
                  {LEVEL_CONFIGS.map((lv) => (
                    <button
                      key={lv.level}
                      type="button"
                      onClick={() => setOfflineStartLevel(lv.level)}
                      title={`${lv.name}: ${lv.shortRule} — ${lv.description}`}
                      className={`py-1.5 rounded-lg text-xs font-black border transition cursor-pointer ${
                        offlineStartLevel === lv.level
                          ? "bg-[#ffd000] text-[#2b1102] border-[#ffd000] shadow"
                          : "bg-[#1e0b01]/85 text-amber-200 border-[#6e3a0c] hover:border-[#ffd000]/60"
                      }`}
                    >
                      {lv.level}
                    </button>
                  ))}
                </div>

                <div className="text-[11px] text-amber-200/85 bg-[#1b0901]/65 border border-[#61330e] rounded-lg px-2.5 py-1.5 leading-snug">
                  <strong className="text-[#ffd000]">
                    Màn {offlineStartLevel} ({getLevelInfo(offlineStartLevel).shortRule}{" "}
                    {getLevelInfo(offlineStartLevel).symbol}):
                  </strong>{" "}
                  {getLevelInfo(offlineStartLevel).description}
                </div>

                <button
                  type="button"
                  onClick={() => startOfflineClassic(offlineStartLevel, 0)}
                  className="w-full py-2.5 rounded-xl bg-[#ffd000] hover:bg-amber-300 text-[#2b1102] font-black text-sm shadow-[0_3px_0_#9e621e] active:translate-y-0.5 transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-[#2b1102]" />
                  CHƠI NGAY MÀN {offlineStartLevel} (OFFLINE)
                </button>
              </div>

              {/* Card 1B: Quick Matchmaking & Private Room Code */}
              <div className="flex-1 bg-[#240e02]/90 border-2 border-[#7c4514] rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-3 shadow-xl">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 font-black text-lime-400 text-sm">
                    <Zap className="w-4 h-4" />
                    <span>
                      Ghép Trận Nhanh{" "}
                      {selectedMaxPlayers === 4 ? "(2–4 Người)" : "(Solo 1v1)"}
                    </span>
                  </div>
                  <p className="text-[11px] sm:text-xs text-amber-200/75 leading-snug">
                    Đang chọn:{" "}
                    <strong className="text-lime-300">
                      {selectedMaxPlayers === 4
                        ? "Đấu Trường 4 Người"
                        : "Solo 1v1"}
                    </strong>{" "}
                    •{" "}
                    <strong className="text-[#ffd000]">
                      {selectedMode === "shared"
                        ? "Chung 1 Bảng"
                        : "Đua Tốc Độ BXH"}
                    </strong>
                    .
                  </p>
                  <button
                    type="button"
                    onClick={handleQuickMatch}
                    disabled={!isConnected}
                    className={`w-full py-2.5 px-4 rounded-xl font-black text-sm flex items-center justify-center gap-2 cursor-pointer transition ${
                      searchingMode
                        ? "bg-red-900/50 border border-red-400 text-red-200"
                        : "bg-lime-500 hover:bg-lime-400 text-[#170801] disabled:opacity-40 shadow"
                    }`}
                  >
                    {searchingMode ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Đang ghép phòng... (Bấm để hủy)
                      </>
                    ) : (
                      <>
                        <Swords className="w-4 h-4" />
                        {selectedMaxPlayers === 4
                          ? "Tìm Phòng Đấu 4 Người"
                          : "Tìm Đối Thủ 1v1"}
                      </>
                    )}
                  </button>
                </div>

                <div className="border-t border-[#4f2808] pt-2.5 space-y-2.5">
                  <div className="flex items-center gap-2 font-black text-[#ffd000] text-sm">
                    <Users className="w-4 h-4" />
                    <span>
                      Tạo Phòng Bạn Bè{" "}
                      {selectedMaxPlayers === 4 ? "(Tối đa 4 người)" : "(1v1)"}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleCreatePrivateRoom}
                    disabled={!isConnected}
                    className="w-full py-2 px-4 rounded-xl bg-[#ffd000] hover:bg-amber-300 disabled:opacity-40 text-[#2b1102] font-black text-xs sm:text-sm cursor-pointer transition"
                  >
                    {selectedMaxPlayers === 4
                      ? "Tạo Phòng 4 Người & Lấy Mã"
                      : "Tạo Phòng 1v1 & Lấy Mã"}
                  </button>

                  <form onSubmit={handleJoinPrivateRoom} className="flex gap-2">
                    <input
                      type="text"
                      maxLength={6}
                      value={joinCodeInput}
                      onChange={(e) =>
                        setJoinCodeInput(e.target.value.toUpperCase())
                      }
                      placeholder="NHẬP MÃ PHÒNG"
                      className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-[#160800] border border-[#7c4514] focus:border-[#ffd000] focus:outline-none font-arcade font-bold uppercase tracking-widest text-center text-xs sm:text-sm text-[#ffd000]"
                    />
                    <button
                      type="submit"
                      disabled={!isConnected}
                      className="px-4 py-1.5 rounded-xl bg-[#472006] hover:bg-[#5c2a09] disabled:opacity-40 border border-[#8c5219] font-extrabold text-xs sm:text-sm text-amber-100 cursor-pointer transition"
                    >
                      Vào
                    </button>
                  </form>
                </div>
              </div>
            </div>

            {/* ==================== COLUMN 2: 1v1 / 4-PLAYER MODE + 9-LEVEL RULE CONFIG ==================== */}
            <div className="lg:col-span-4 bg-[#240e02]/90 border-2 border-[#7c4514] rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-2.5 shadow-xl min-h-0">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#c7953b]">
                  <Swords className="w-3.5 h-3.5 text-[#ffd000]" />
                  <span>1. Số Người & Thể Thức Thi Đấu</span>
                </div>

                {/* 2-Player Solo 1v1 vs 4-Player Multiplayer Arena Toggle */}
                <div className="grid grid-cols-2 gap-1.5 bg-[#150700] p-1 rounded-xl border border-[#4f2808]">
                  <button
                    type="button"
                    onClick={() => setSelectedMaxPlayers(2)}
                    className={`py-1.5 px-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer ${
                      selectedMaxPlayers === 2
                        ? "bg-[#ffd000] text-[#2b1102] shadow"
                        : "text-[#d4a048] hover:text-amber-100"
                    }`}
                  >
                    <Swords className="w-3.5 h-3.5 shrink-0" />
                    <span>Solo 1v1</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedMaxPlayers(4)}
                    className={`py-1.5 px-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer ${
                      selectedMaxPlayers === 4
                        ? "bg-[#ffd000] text-[#2b1102] shadow"
                        : "text-[#d4a048] hover:text-amber-100"
                    }`}
                  >
                    <Users className="w-3.5 h-3.5 shrink-0" />
                    <span>Đấu 4 Người</span>
                  </button>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setSelectedMode("shared")}
                    className={`w-full text-left p-3 rounded-xl border-2 transition cursor-pointer ${
                      selectedMode === "shared"
                        ? "border-[#ffd000] bg-[#421c04]/90 shadow-md"
                        : "border-[#4f2808] bg-[#160800]/75 hover:border-[#7c4514]"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="text-[10px] font-black uppercase text-[#ffd000]">
                        {selectedMaxPlayers === 4
                          ? "Hỗn chiến 4 màu tia sét"
                          : "Tranh giành trực tiếp"}
                      </span>
                      {selectedMode === "shared" && (
                        <Check className="w-4 h-4 text-[#ffd000] stroke-[3]" />
                      )}
                    </div>
                    <div className="text-sm font-black text-white">
                      Chung 1 Bảng Pikachu
                    </div>
                    <p className="text-[11px] text-amber-200/75 mt-0.5 leading-snug">
                      {selectedMaxPlayers === 4
                        ? "Tối đa 4 người cướp cặp trực tiếp trên cùng 1 bảng kèm BXH điểm realtime!"
                        : "2 người nhìn cùng 1 bảng. Ai nối nhanh hơn sẽ ăn điểm cặp đó ngay!"}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedMode("dual")}
                    className={`w-full text-left p-3 rounded-xl border-2 transition cursor-pointer ${
                      selectedMode === "dual"
                        ? "border-[#ffd000] bg-[#421c04]/90 shadow-md"
                        : "border-[#4f2808] bg-[#160800]/75 hover:border-[#7c4514]"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="text-[10px] font-black uppercase text-lime-400">
                        Đua tốc độ + BXH Realtime
                      </span>
                      {selectedMode === "dual" && (
                        <Check className="w-4 h-4 text-[#ffd000] stroke-[3]" />
                      )}
                    </div>
                    <div className="text-sm font-black text-white">
                      {selectedMaxPlayers === 4
                        ? "Nhiều Bảng Giống Hệt Nhau"
                        : "2 Bảng Giống Hệt Nhau"}
                    </div>
                    <p className="text-[11px] text-amber-200/75 mt-0.5 leading-snug">
                      {selectedMaxPlayers === 4
                        ? "Mỗi người 1 bảng giống nhau, đua Top 1–4 trên BXH % tiến độ trực tiếp!"
                        : "Mỗi người 1 bảng giống nhau kèm radar mini. Ai xóa sạch trước thắng!"}
                    </p>
                  </button>
                </div>
              </div>

              <div className="border-t border-[#4f2808] pt-2 space-y-1.5">
                <label className="text-xs font-extrabold uppercase tracking-wider text-[#c7953b] block">
                  2. Chọn Màn & Quy Luật Dồn Ô
                </label>
                <LevelSelector
                  value={selectedLevelOption}
                  onChange={setSelectedLevelOption}
                  compact
                />
              </div>
            </div>

            {/* ==================== COLUMN 3: REAL-TIME ONLINE PLAYERS & 1-CLICK INVITE ==================== */}
            <div className="lg:col-span-4 min-h-[280px] lg:min-h-0 flex flex-col">
              <OnlineUsersPanel
                users={onlineUsers}
                myToken={playerToken}
                myName={playerName}
                isConnected={isConnected}
                onInvite={handleInvitePlayer}
                fullHeight
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default App;
