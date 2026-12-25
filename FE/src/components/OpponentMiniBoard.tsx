import React from "react";

interface OpponentMiniBoardProps {
  mask?: boolean[][];
  rows: number;
  cols: number;
  opponentName: string;
  completionPercent: number;
}

export const OpponentMiniBoard: React.FC<OpponentMiniBoardProps> = ({
  mask,
  rows,
  cols,
  opponentName,
  completionPercent,
}) => {
  const effectiveMask =
    mask ??
    Array.from({ length: rows }, () => Array.from({ length: cols }, () => true));

  return (
    <div className="bg-[#1e0b01]/85 border border-[#6e3b12] rounded-lg p-2 space-y-1.5 shadow-inner">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#d4a048] font-bold truncate max-w-[95px]">
          {opponentName}
        </span>
        <span className="font-arcade font-bold text-[#ffd000]">
          {completionPercent}%
        </span>
      </div>

      <div
        className="grid gap-[1px] bg-[#120600] p-1 rounded border border-[#4f2808] mx-auto w-fit"
        style={{
          gridTemplateColumns: `repeat(${cols}, 4px)`,
          gridTemplateRows: `repeat(${rows}, 5px)`,
        }}
        title="Tiến độ bảng của đối thủ"
      >
        {effectiveMask.map((row, rIdx) =>
          row.map((occupied, cIdx) => (
            <div
              key={`${rIdx}-${cIdx}`}
              className={`w-[4px] h-[5px] transition-colors duration-200 ${
                occupied ? "bg-[#e8d8be] border-[0.5px] border-[#1c9c49]" : "bg-transparent"
              }`}
            />
          ))
        )}
      </div>
    </div>
  );
};
