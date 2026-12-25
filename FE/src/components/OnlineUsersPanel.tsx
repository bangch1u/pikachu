import React, { useMemo, useState } from "react";
import { Check, Send, Swords, UserCheck, Users } from "lucide-react";
import { OnlineUserStatus, PublicOnlineUser } from "../types/game";

interface OnlineUsersPanelProps {
  users: PublicOnlineUser[];
  myToken: string;
  myName: string;
  currentRoomId?: string;
  roomFull?: boolean;
  isConnected: boolean;
  onInvite: (targetToken: string) => void;
  fullHeight?: boolean;
}

const STATUS_PRIORITY: Record<OnlineUserStatus, number> = {
  lobby: 0,
  searching: 1,
  in_room: 2,
  playing: 3,
};

function renderStatusLabel(status: OnlineUserStatus) {
  switch (status) {
    case "lobby":
      return {
        text: "Đang rảnh ở sảnh",
        dot: "bg-lime-400",
        badge: "text-lime-300 bg-lime-500/15 border-lime-500/30",
      };
    case "searching":
      return {
        text: "Đang tìm trận",
        dot: "bg-cyan-400 animate-pulse",
        badge: "text-cyan-300 bg-cyan-500/15 border-cyan-500/30",
      };
    case "in_room":
      return {
        text: "Trong phòng chờ",
        dot: "bg-amber-400",
        badge: "text-amber-300 bg-amber-500/15 border-amber-500/30",
      };
    case "playing":
      return {
        text: "Đang thi đấu",
        dot: "bg-orange-500",
        badge: "text-orange-300 bg-orange-500/15 border-orange-500/30",
      };
  }
}

export const OnlineUsersPanel: React.FC<OnlineUsersPanelProps> = ({
  users,
  myToken,
  myName,
  currentRoomId,
  roomFull = false,
  isConnected,
  onInvite,
  fullHeight = false,
}) => {
  const [recentlyInvited, setRecentlyInvited] = useState<Record<string, boolean>>({});

  // Deduplicate strictly by token & separate self vs other online players
  const { meEntry, otherUsers, totalOnline } = useMemo(() => {
    const uniqueMap = new Map<string, PublicOnlineUser>();
    for (const u of users) {
      if (u?.token) uniqueMap.set(u.token, u);
    }

    const me = uniqueMap.get(myToken) ?? null;
    const others = Array.from(uniqueMap.values())
      .filter((u) => u.token !== myToken)
      .sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]);

    const count = me ? uniqueMap.size : uniqueMap.size + (isConnected && uniqueMap.size === 0 ? 1 : 0);

    return {
      meEntry: me,
      otherUsers: others,
      totalOnline: count,
    };
  }, [users, myToken, isConnected]);

  const handleClickInvite = (targetToken: string) => {
    if (targetToken === myToken) return;
    onInvite(targetToken);
    setRecentlyInvited((prev) => ({ ...prev, [targetToken]: true }));
    setTimeout(() => {
      setRecentlyInvited((prev) => ({ ...prev, [targetToken]: false }));
    }, 4000);
  };

  const myStatus = renderStatusLabel(meEntry?.status ?? "lobby");

  return (
    <div
      className={`bg-[#240e02]/90 border-2 border-[#7c4514] rounded-2xl p-3.5 sm:p-4 flex flex-col gap-2.5 shadow-xl ${
        fullHeight ? "h-full min-h-0" : ""
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#4f2808] shrink-0">
        <div className="flex items-center gap-2 font-black text-[#ffd000] text-sm">
          <Users className="w-4 h-4 text-lime-400" />
          <span>Đang Online ({totalOnline})</span>
        </div>
        <span className="text-[11px] text-[#c7953b] font-bold">
          {otherUsers.length > 0
            ? `${otherUsers.length} người chơi khác`
            : "0 đối thủ khác"}
        </span>
      </div>

      {/* Self Identity Row (Never shows an Invite button!) */}
      {isConnected && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#341604]/85 border border-[#8c5219]/70 shrink-0">
          <div className="min-w-0 flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${myStatus.dot}`} />
            <div className="min-w-0">
              <div className="font-extrabold text-xs sm:text-sm text-[#ffd000] truncate">
                {meEntry?.name || myName}
              </div>
              <div className="text-[10px] text-amber-200/75">{myStatus.text}</div>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-[#ffd000]/15 border border-[#ffd000]/40 text-[#ffd000] text-[11px] font-black flex items-center gap-1 shrink-0">
            <UserCheck className="w-3 h-3" />
            Bạn
          </span>
        </div>
      )}

      {/* Other Online Users Scrollable List */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
        {!isConnected ? (
          <div className="text-xs text-amber-200/70 py-6 text-center">
            Đang kết nối tới máy chủ để tải danh sách online...
          </div>
        ) : otherUsers.length === 0 ? (
          <div className="h-full min-h-[110px] rounded-xl bg-[#170801]/80 border border-dashed border-[#5c3110] px-3.5 py-4 text-xs text-amber-200/75 flex flex-col items-center justify-center text-center leading-relaxed">
            <p className="font-bold text-amber-200 mb-1">
              Chưa có người chơi khác trực tuyến
            </p>
            <p className="text-[11px] text-[#b88635]">
              Gửi link web cho bạn bè (hoặc mở 1 cửa sổ Ẩn danh Ctrl+Shift+N để giả lập người chơi thứ 2) — họ sẽ hiện ngay tại đây!
            </p>
          </div>
        ) : (
          otherUsers.map((u) => {
            const st = renderStatusLabel(u.status);
            const inSameRoom = Boolean(currentRoomId && u.roomId === currentRoomId);
            const invited = Boolean(recentlyInvited[u.token]);
            const canInvite =
              u.status !== "playing" && !inSameRoom && !roomFull && !invited;

            return (
              <div
                key={u.token}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#170801] border border-[#4f2808] hover:border-[#8c5219] transition"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${st.dot}`} />
                    <span className="font-extrabold text-xs sm:text-sm text-amber-100 truncate">
                      {u.name}
                    </span>
                  </div>
                  <span
                    className={`inline-block mt-0.5 text-[10px] font-bold px-1.5 py-0.2 rounded border ${st.badge}`}
                  >
                    {inSameRoom ? "Đang cùng phòng" : st.text}
                  </span>
                </div>

                {inSameRoom ? (
                  <span className="text-[11px] font-bold text-lime-300 px-2 py-1 shrink-0">
                    Đã vào
                  </span>
                ) : u.status === "playing" ? (
                  <span className="text-[11px] font-bold text-[#9e6a2b] px-2 py-1 shrink-0">
                    Đang đấu
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={!canInvite}
                    onClick={() => handleClickInvite(u.token)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-black flex items-center gap-1 shrink-0 transition ${
                      invited
                        ? "bg-lime-500/20 border border-lime-400/40 text-lime-300 cursor-default"
                        : "bg-[#ffd000] hover:bg-amber-300 disabled:opacity-40 text-[#2b1102] cursor-pointer shadow"
                    }`}
                  >
                    {invited ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Đã mời</span>
                      </>
                    ) : currentRoomId ? (
                      <>
                        <Send className="w-3 h-3" />
                        <span>Mời vào</span>
                      </>
                    ) : (
                      <>
                        <Swords className="w-3.5 h-3.5" />
                        <span>Mời đấu</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
