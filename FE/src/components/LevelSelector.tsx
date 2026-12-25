import React from "react";
import { Shuffle } from "lucide-react";
import { getLevelInfo, LEVEL_CONFIGS } from "../engine/pikachu";

interface LevelSelectorProps {
  /** 0 = Random (1..9), 1..9 = Specific level */
  value: number;
  onChange: (levelOption: number) => void;
  allowRandom?: boolean;
  disabled?: boolean;
  activePreviewLevel?: number;
  compact?: boolean;
}

export const LevelSelector: React.FC<LevelSelectorProps> = ({
  value,
  onChange,
  allowRandom = true,
  disabled = false,
  activePreviewLevel,
  compact = false,
}) => {
  const previewInfo =
    value === 0
      ? activePreviewLevel
        ? getLevelInfo(activePreviewLevel)
        : null
      : getLevelInfo(value);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {allowRandom && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(0)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-extrabold flex items-center gap-1 transition ${
              value === 0
                ? "border-[#ffd000] bg-[#ffd000] text-[#2b1102] shadow"
                : "border-[#5c3110] bg-[#160800]/80 text-[#d4a048] hover:border-[#9e621e]"
            } ${disabled ? "opacity-60 cursor-default" : "cursor-pointer"}`}
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>Ngẫu nhiên (1–9)</span>
          </button>
        )}

        {LEVEL_CONFIGS.map((lv) => {
          const selected = value === lv.level;
          return (
            <button
              key={lv.level}
              type="button"
              disabled={disabled}
              onClick={() => onChange(lv.level)}
              title={`${lv.name}: ${lv.shortRule} — ${lv.description}`}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-extrabold transition ${
                selected
                  ? "border-[#ffd000] bg-[#ffd000] text-[#2b1102] shadow"
                  : "border-[#5c3110] bg-[#160800]/80 text-amber-100/90 hover:border-[#9e621e]"
              } ${disabled ? "opacity-60 cursor-default" : "cursor-pointer"}`}
            >
              <span>Màn {lv.level}</span>
              <span className="ml-1 opacity-85 font-mono">{lv.symbol}</span>
            </button>
          );
        })}
      </div>

      {/* Rule description bar */}
      <div
        className={`rounded-xl bg-[#160800]/85 border border-[#4f2808] px-3 ${
          compact ? "py-1.5" : "py-2"
        } text-xs flex flex-wrap items-center justify-between gap-2`}
      >
        {value === 0 ? (
          <div className="text-amber-200/90">
            <strong className="text-[#ffd000]">Chế độ Xoay tua Ngẫu nhiên 9 Màn:</strong>{" "}
            Mỗi ván hệ thống tự bốc ngẫu nhiên 1 trong 9 quy luật dồn ô cổ điển để trận đấu luôn kịch tính!
            {previewInfo && (
              <span className="ml-1 text-lime-300 font-bold">
                (Ván này: {previewInfo.name} — {previewInfo.shortRule} {previewInfo.symbol})
              </span>
            )}
          </div>
        ) : (
          previewInfo && (
            <>
              <div className="text-amber-100">
                <strong className="text-[#ffd000]">
                  {previewInfo.name} ({previewInfo.shortRule} {previewInfo.symbol}):
                </strong>{" "}
                <span className="text-amber-200/85">{previewInfo.description}</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold border ${
                  previewInfo.difficulty === "Dễ"
                    ? "bg-lime-500/15 border-lime-500/40 text-lime-300"
                    : previewInfo.difficulty === "Trung bình"
                    ? "bg-amber-500/15 border-amber-500/40 text-amber-300"
                    : previewInfo.difficulty === "Khá khó"
                    ? "bg-orange-500/15 border-orange-500/40 text-orange-300"
                    : "bg-red-500/15 border-red-500/40 text-red-300"
                }`}
              >
                {previewInfo.difficulty}
              </span>
            </>
          )
        )}
      </div>
    </div>
  );
};
