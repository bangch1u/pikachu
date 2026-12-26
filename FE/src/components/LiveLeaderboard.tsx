import React, { useMemo } from "react";
import { Crown, Mic, Trophy, VolumeX } from "lucide-react";
import { GameMode, PlayerSeat, PublicPlayerInfo } from "../types/game";

interface LiveLeaderboardProps {
  players: PublicPlayerInfo[];
  myToken: string;
  mode: GameMode;
  totalPairs?: number;
  compact?: boolean;
  speakingTokens?: Record<string, boolean>;
  peerMicStates?: Record<string, boolean>;
  mutedPeers?: Record<string, boolean>;
  onToggleMutePeer?: (token: string) => void;
}

export function sortPlayersByRank(players: PublicPlayerInfo[]): PublicPlayerInfo[] {
  return [...players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.remainingTiles !== b.remainingTiles) {
      return a.remainingTiles - b.remainingTiles;
    }
    if (b.pairsMatched !== a.pairsMatched) {
      return b.pairsMatched - a.pairsMatched;
    }
    if (b.maxCombo !== a.maxCombo) return b.maxCombo - a.maxCombo;
    return a.seat - b.seat;
  });
}

export function getSeatAccent(seat: PlayerSeat, isMe: boolean) {
  if (isMe) {
    return {
      dot: "bg-[#ffd000]",
      bar: "bg-[#ffd000]",
      text: "text-[#ffd000]",
      row: "bg-[#ffd000]/15 border-[#ffd000]/55",
    };
  }
  switch (seat) {
    case 1:
      return {
        dot: "bg-orange-400",
        bar: "bg-orange-400",
        text: "text-orange-300",
        row: "bg-[#190801]/85 border-[#5c3110]",
      };
    case 3:
      return {
        dot: "bg-emerald-400",
        bar: "bg-emerald-400",
        text: "text-emerald-300",
        row: "bg-[#190801]/85 border-[#5c3110]",
      };
    case 4:
      return {
        dot: "bg-fuchsia-400",
        bar: "bg-fuchsia-400",
        text: "text-fuchsia-300",
        row: "bg-[#190801]/85 border-[#5c3110]",
      };
    default:
      return {
        dot: "bg-sky-400",
        bar: "bg-sky-400",
        text: "text-sky-300",
        row: "bg-[#190801]/85 border-[#5c3110]",
      };
  }
}

export const LiveLeaderboard: React.FC<LiveLeaderboardProps> = ({
  players,
  myToken,
  mode,
  totalPairs = 72,
  compact = false,
  speakingTokens = {},
  peerMicStates = {},
  mutedPeers = {},
  onToggleMutePeer,
}) => {
  const ranked = useMemo(() => sortPlayersByRank(players), [players]);

  if (compact) {
    // Ultra-compact Live Leaderboard for Mobile Landscape Left Column
    return (
      <div className="w-full space-y-1 text-left">
        <div className="text-[9px] font-black uppercase tracking-wider text-[#c7953b] flex items-center justify-center gap-1">
          <Trophy className="w-2.5 h-2.5 text-[#ffd000]" />
          <span>BXH ({ranked.length})</span>
        </div>
        <div className="space-y-1">
          {ranked.map((p, idx) => {
            const isMe = p.token === myToken;
            const accent = getSeatAccent(p.seat, isMe);
            const pct =
              mode === "dual"
                ? p.completionPercent
                : Math.min(100, Math.round((p.pairsMatched / totalPairs) * 100));

            return (
              <div
                key={p.token}
                className={`px-1.5 py-0.5 rounded border ${accent.row}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[9px] font-black text-amber-100 truncate flex items-center gap-0.5">
                    <span className="text-[#ffd000]">#{idx + 1}</span>
                    <span className="truncate">{p.name}</span>
                    {speakingTokens[p.token] ? (
                      <Mic className="w-2.5 h-2.5 text-lime-400 animate-pulse shrink-0" />
                    ) : (
                      peerMicStates[p.token] && (
                        <Mic className="w-2.5 h-2.5 text-emerald-400/70 shrink-0" />
                      )
                    )}
                  </span>
                  <span
                    className={`font-arcade text-[11px] font-bold leading-none shrink-0 ${accent.text}`}
                  >
                    {p.score}
                  </span>
                </div>
                <div className="mt-0.5 w-full h-1 bg-[#0e0400] rounded-full overflow-hidden">
                  <div
                    className={`h-full ${accent.bar} transition-all duration-300`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full bg-[#1a0901]/80 border border-[#61330e] rounded-xl p-2 space-y-1.5 text-left shadow-inner">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] font-black uppercase tracking-wider text-[#ffd000] flex items-center gap-1">
          <Trophy className="w-3.5 h-3.5 text-[#ffd000]" />
          BXH Trực Tiếp
        </span>
        <span className="text-[10px] font-bold text-[#b88635]">
          {ranked.length} người
        </span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-1 gap-1.5">
        {ranked.map((p, idx) => {
          const isMe = p.token === myToken;
          const accent = getSeatAccent(p.seat, isMe);
          const pct =
            mode === "dual"
              ? p.completionPercent
              : Math.min(100, Math.round((p.pairsMatched / totalPairs) * 100));

          return (
            <div
              key={p.token}
              className={`px-2 py-1.5 rounded-lg border transition-all ${accent.row} ${
                !p.connected ? "opacity-55" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1 min-w-0">
                  {idx === 0 && p.score > 0 ? (
                    <Crown className="w-3.5 h-3.5 text-[#ffd000] shrink-0" />
                  ) : (
                    <span className="text-[10px] font-arcade font-bold text-[#c7953b] shrink-0">
                      #{idx + 1}
                    </span>
                  )}
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${accent.dot}`}
                  />
                  <span
                    className={`text-xs font-extrabold truncate ${
                      isMe ? "text-[#ffd000]" : "text-amber-100"
                    }`}
                  >
                    {p.name}
                  </span>
                  {speakingTokens[p.token] ? (
                    <Mic className="w-3 h-3 text-lime-400 animate-pulse shrink-0" />
                  ) : (
                    peerMicStates[p.token] && (
                      <Mic className="w-3 h-3 text-emerald-400/70 shrink-0" />
                    )
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {!isMe && onToggleMutePeer && (
                    <button
                      type="button"
                      onClick={() => onToggleMutePeer(p.token)}
                      title={
                        mutedPeers[p.token]
                          ? "Bật tiếng người chơi này"
                          : "Tắt tiếng người chơi này"
                      }
                      className={`p-0.5 rounded transition cursor-pointer ${
                        mutedPeers[p.token]
                          ? "text-red-400 bg-red-950/60"
                          : "text-[#b88635] hover:text-[#ffd000]"
                      }`}
                    >
                      <VolumeX className="w-3 h-3" />
                    </button>
                  )}
                  <span
                    className={`font-arcade text-sm font-bold leading-none ${accent.text}`}
                  >
                    {p.score}
                  </span>
                </div>
              </div>

              <div className="mt-1 flex items-center justify-between text-[10px] text-[#c7953b]">
                <span>
                  {p.pairsMatched} cặp
                  {mode === "dual" ? ` • ${p.completionPercent}%` : ""}
                </span>
                {p.combo >= 2 && (
                  <span className="font-black text-lime-400">x{p.combo}</span>
                )}
              </div>

              <div className="mt-1 w-full h-1.5 bg-[#0f0500] rounded-full overflow-hidden">
                <div
                  className={`h-full ${accent.bar} transition-all duration-300`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
