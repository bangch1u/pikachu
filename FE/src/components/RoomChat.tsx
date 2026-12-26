import React, { memo, useEffect, useRef, useState } from "react";
import { Send, X } from "lucide-react";
import { RoomChatMessage } from "../types/game";
import { getSeatAccent } from "./LiveLeaderboard";

const QUICK_CHATS = [
  "⚡ Nhanh thế!",
  "🔥 Combo đỉnh!",
  "😅 Chờ xíu!",
  "👏 Hay quá!",
  "😂 Haha",
];

interface RoomChatProps {
  messages: RoomChatMessage[];
  myToken: string;
  onSendMessage: (message: string) => void;
  onClose?: () => void;
  compact?: boolean;
  title?: string;
  fullHeight?: boolean;
}

export const RoomChat: React.FC<RoomChatProps> = memo(
  ({
    messages,
    myToken,
    onSendMessage,
    onClose,
    compact = false,
    title,
    fullHeight = false,
  }) => {
    const [input, setInput] = useState("");
    const lastSentRef = useRef(0);
    const listEndRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      listEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages.length]);

    const handleSend = (text: string) => {
      const cleaned = text.trim().slice(0, 200);
      if (!cleaned) return;
      const now = Date.now();
      if (now - lastSentRef.current < 800) return;
      lastSentRef.current = now;
      onSendMessage(cleaned);
      if (text === input) {
        setInput("");
      }
    };

    const handleSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      handleSend(input);
    };

    return (
      <div
        className={`flex flex-col bg-[#1a0901]/95 border border-[#8c5219] rounded-2xl overflow-hidden shadow-xl ${
          fullHeight
            ? "h-80 lg:h-full min-h-[300px]"
            : compact
            ? "h-60"
            : "h-72 sm:h-80"
        }`}
      >
        {(onClose || title) && (
          <div className="flex items-center justify-between px-3 py-2 bg-[#2d1203] border-b border-[#61330e] shrink-0">
            <span className="text-xs font-black text-[#ffd000] uppercase tracking-wider">
              {title || "Chat Phòng Đấu"}
            </span>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-lg hover:bg-[#472006] text-amber-200 cursor-pointer"
                title="Đóng chat"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Message List */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5 text-left">
          {messages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center text-[11px] text-[#b88635] px-4">
              Chưa có tin nhắn nào. Hãy nhắn hoặc chọn câu chat nhanh bên dưới!
            </div>
          ) : (
            messages.map((m) => {
              const isMe = m.senderToken === myToken;
              const accent = getSeatAccent(m.seat, isMe);
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${
                    isMe ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-2.5 py-1 text-xs border ${
                      isMe
                        ? "bg-[#ffd000]/15 border-[#ffd000]/45 text-amber-50"
                        : "bg-[#2d1203]/90 border-[#5c3110] text-amber-100"
                    }`}
                  >
                    <span
                      className={`font-black text-[10px] mr-1.5 ${accent.text}`}
                    >
                      {isMe ? "Bạn" : m.senderName}:
                    </span>
                    <span className="break-words">{m.message}</span>
                  </div>
                </div>
              );
            })
          )}
          <div ref={listEndRef} />
        </div>

        {/* 1-Tap Quick Chats */}
        <div className="px-2 py-1 border-t border-[#5c3110]/70 bg-[#220d02] flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
          {QUICK_CHATS.map((qc) => (
            <button
              key={qc}
              type="button"
              onClick={() => handleSend(qc)}
              className="shrink-0 px-2 py-0.5 rounded-full bg-[#3b1a04] hover:bg-[#5c2a09] border border-[#8c5219]/70 text-[10px] font-bold text-amber-200 cursor-pointer active:scale-95 transition"
            >
              {qc}
            </button>
          ))}
        </div>

        {/* Input Form */}
        <form
          onSubmit={handleSubmit}
          className="p-1.5 bg-[#120600] border-t border-[#5c3110] flex items-center gap-1.5 shrink-0"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={200}
            placeholder="Nhập tin nhắn (tối đa 200 ký tự)..."
            className="flex-1 min-w-0 bg-[#220d02] border border-[#61330e] focus:border-[#ffd000] rounded-lg px-2.5 py-1.5 text-xs text-amber-100 placeholder:text-[#8c5f2b] outline-none"
          />
          <button
            type="submit"
            disabled={!input.trim()}
            className="px-2.5 py-1.5 rounded-lg bg-[#ffd000] hover:bg-[#ffe14d] text-[#2b1102] font-black text-xs flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0"
            title="Gửi"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    );
  }
);

RoomChat.displayName = "RoomChat";
