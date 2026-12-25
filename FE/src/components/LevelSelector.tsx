import React from "react";
import { ListOrdered, Shuffle } from "lucide-react";
import { getLevelInfo, LEVEL_CONFIGS } from "../engine/pikachu";

interface LevelSelectorProps {
  /** -1 = Sequential (1 -> 9), 0 = Random (1..9), 1..9 = Specific level */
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
    value <= 0
      ? activePreviewLevel
        ? getLevelInfo(activePreviewLevel)
        : getLevelInfo(1)
      : getLevelInfo(value);

  return (
    <div className="space-y-2">
      {/* Row 1: Progression / Random Mode Buttons */}
      {allowRandom && (
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(-1)}
            title="Đi tuần tự từ Màn 1 lên Màn 9 qua từng ván đấu"
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
              value === -1
                ? "border-[#ffd000] bg-[#ffd000] text-[#2b1102] shadow"
                : "border-[#5c3110] bg-[#160800]/80 text-[#d4a048] hover:border-[#9e621e]"
            } ${disabled ? "opacity-60 cursor-default" : "cursor-pointer"}`}
          >
            <ListOrdered className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Đi từ 1 → 9</span>
          </button>

          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(0)}
            title="Xoay tua ngẫu nhiên 1 trong 9 màn chơi mỗi ván"
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-extrabold flex items-center justify-center gap-1.5 transition ${
              value === 0
                ? "border-[#ffd000] bg-[#ffd000] text-[#2b1102] shadow"
                : "border-[#5c3110] bg-[#160800]/80 text-[#d4a048] hover:border-[#9e621e]"
            } ${disabled ? "opacity-60 cursor-default" : "cursor-pointer"}`}
          >
            <Shuffle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Ngẫu nhiên (1–9)</span>
          </button>
        </div>
      )}

      {/* Row 2: Individual Levels 1..9 */}
      <div className="grid grid-cols-9 gap-1">
        {LEVEL_CONFIGS.map((lv) => {
          const selected = value === lv.level;
          return (
            <button
              key={lv.level}
              type="button"
              disabled={disabled}
              onClick={() => onChange(lv.level)}
              title={`${lv.name}: ${lv.shortRule} — ${lv.description}`}
              className={`py-1.5 rounded-lg border text-[11px] sm:text-xs font-extrabold text-center transition ${
                selected
                  ? "border-[#ffd000] bg-[#ffd000] text-[#2b1102] shadow"
                  : "border-[#5c3110] bg-[#160800]/80 text-amber-100/90 hover:border-[#9e621e]"
              } ${disabled ? "opacity-60 cursor-default" : "cursor-pointer"}`}
            >
              <span>{lv.level}</span>
              <span className="hidden xl:inline ml-0.5 opacity-85 font-mono text-[10px]">
                {lv.symbol}
              </span>
            </button>
          );
        })}
      </div>

      {/* Rule description bar */}
      <div
        className={`rounded-xl bg-[#160800]/85 border border-[#4f2808] px-3 ${
          compact ? "py-1.5" : "py-2"
        } text-[11px] sm:text-xs leading-snug`}
      >
        {value === -1 ? (
          <div className="text-amber-200/90">
            <strong className="text-[#ffd000]">Đi tuần tự 1 → 9:</strong>{" "}
            Bắt đầu từ Màn 1 và tiến dần lên Màn 9 qua từng ván đấu.
            {activePreviewLevel && (
              <span className="ml-1 text-lime-300 font-bold">
                (Sắp đấu: Màn {previewInfo.level} — {previewInfo.shortRule} {previewInfo.symbol})
              </span>
            )}
          </div>
        ) : value === 0 ? (
          <div className="text-amber-200/90">
            <strong className="text-[#ffd000]">Ngẫu nhiên 1–9:</strong>{" "}
            Tự bốc ngẫu nhiên 1 trong 9 quy luật dồn ô mỗi ván.
            {activePreviewLevel && (
              <span className="ml-1 text-lime-300 font-bold">
                (Ván này: Màn {previewInfo.level} — {previewInfo.shortRule} {previewInfo.symbol})
              </span>
            )}
          </div>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <div className="text-amber-100">
              <strong className="text-[#ffd000]">
                {previewInfo.name} • {previewInfo.shortRule} ({previewInfo.symbol}):
              </strong>{" "}
              <span className="text-amber-200/85">{previewInfo.description}</span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border shrink-0 ${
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
          </div>
        )}
      </div>
    </div>
  );
};
