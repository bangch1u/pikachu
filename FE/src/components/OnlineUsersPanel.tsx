import React, { useMemo, useState } from "react";
import { Check, Send, Swords, Users } from "lucide-react";
import { OnlineUserStatus, PublicOnlineUser } from "../types/game";

interface OnlineUsersPanelProps {
  users: PublicOnlineUser[];
  myToken: string;
  currentRoomId?: string;
  roomFull?: boolean;
  isConnected: boolean;
  onInvite: (targetToken: string) => void;
  compact?: boolean;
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
        text: "Đang ở sảnh",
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
  currentRoomId,
  roomFull = false,
  isConnected,
  onInvite,
  compact = false,
}) => {
  const [recentlyInvited, setRecentlyInvited] = useState<Record<string, boolean>>({});

  const otherUsers = useMemo(() => {
    return users
      .filter((u) => u.token !== myToken)
      .sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]);
  }, [users, myToken]);

  const handleClickInvite = (targetToken: string) => {
    onInvite(targetToken);
    setRecentlyInvited((prev) => ({ ...prev, [targetToken]: true }));
    setTimeout(() => {
      setRecentlyInvited((prev) => ({ ...prev, [targetToken]: false }));
    }, 4000);
  };

  return (
    <div className="bg-[#170801] border border-[#5c3110] rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-extrabold text-[#ffd000] text-sm">
          <Users className="w-4 h-4 text-lime-400" />
          <span>Người Chơi Đang Online ({users.length})</span>
        </div>
        <span className="text-[11px] text-[#c7953b] font-semibold">
          {otherUsers.length > 0
            ? `${otherUsers.length} người có thể thách đấu`
            : "Chỉ có mình bạn"}
        </span>
      </div>

      {!isConnected ? (
        <div className="text-xs text-amber-200/70 py-3 text-center">
          Đang kết nối danh sách người chơi online...
        </div>
      ) : otherUsers.length === 0 ? (
        <div className="rounded-xl bg-[#220d02]/80 border border-dashed border-[#5c3110] px-3.5 py-3 text-xs text-amber-200/75 text-center">
          Hiện chưa có người chơi khác đang online. Mở thêm 1 tab trình duyệt hoặc gửi link web cho bạn bè để thấy nhau ngay tại đây!
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 ${
            compact ? "" : "sm:grid-cols-2"
          } gap-2 max-h-52 overflow-y-auto pr-1`}
        >
          {otherUsers.map((u) => {
            const st = renderStatusLabel(u.status);
            const inSameRoom = Boolean(currentRoomId && u.roomId === currentRoomId);
            const invited = Boolean(recentlyInvited[u.token]);
            const canInvite =
              u.status !== "playing" && !inSameRoom && !roomFull && !invited;

            return (
              <div
                key={u.token}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#240e02] border border-[#4f2808] hover:border-[#7c4514] transition"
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
                  <span className="text-[11px] font-bold text-lime-300 px-2 py-1">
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
          })}
        </div>
      )}
    </div>
  );
};
