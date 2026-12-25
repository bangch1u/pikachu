import React, { useMemo } from "react";
import { Point } from "../engine/pikachu";
import { LightningEffect } from "../types/game";
import { getPokemonSpriteUrl } from "../utils/pokemon";

interface PikachuBoardProps {
  board: number[][];
  selected: Point | null;
  hintPair: { p1: Point; p2: Point } | null;
  rejectedPair: { p1: Point; p2: Point } | null;
  lightnings: LightningEffect[];
  disabled?: boolean;
  shaking?: boolean;
  onCellClick: (p: Point) => void;
}

// Exact original Kawai 2003 tile aspect ratio: 40 x 50 -> 80 x 100
export const CELL_W = 80;
export const CELL_H = 100;
export const GUTTER = 28;

function getCellCenterX(c: number, innerCols: number): number {
  if (c <= 0) return GUTTER / 2;
  if (c >= innerCols + 1) return GUTTER + innerCols * CELL_W + GUTTER / 2;
  return GUTTER + (c - 0.5) * CELL_W;
}

function getCellCenterY(r: number, innerRows: number): number {
  if (r <= 0) return GUTTER / 2;
  if (r >= innerRows + 1) return GUTTER + innerRows * CELL_H + GUTTER / 2;
  return GUTTER + (r - 0.5) * CELL_H;
}

function buildSvgPoints(path: Point[], innerRows: number, innerCols: number): string {
  return path
    .map((p) => `${getCellCenterX(p.c, innerCols)},${getCellCenterY(p.r, innerRows)}`)
    .join(" ");
}

export const PikachuBoard: React.FC<PikachuBoardProps> = ({
  board,
  selected,
  hintPair,
  rejectedPair,
  lightnings,
  disabled = false,
  shaking = false,
  onCellClick,
}) => {
  const totalRows = board.length;
  const totalCols = board[0]?.length ?? 18;
  const innerRows = totalRows - 2;
  const innerCols = totalCols - 2;

  const viewWidth = 2 * GUTTER + innerCols * CELL_W;
  const viewHeight = 2 * GUTTER + innerRows * CELL_H;

  const renderedLines = useMemo(
    () =>
      lightnings.map((item) => ({
        ...item,
        svgPoints: buildSvgPoints(item.path, innerRows, innerCols),
        startPt: item.path[0],
        endPt: item.path[item.path.length - 1],
      })),
    [lightnings, innerRows, innerCols]
  );

  if (totalRows < 3) return null;

  const gutterLeftPct = (GUTTER / viewWidth) * 100;
  const gutterTopPct = (GUTTER / viewHeight) * 100;

  return (
    <div
      className={`relative w-full select-none ${
        shaking ? "animate-board-shake" : ""
      }`}
    >
      <div
        className="relative w-full"
        style={{
          aspectRatio: `${viewWidth} / ${viewHeight}`,
        }}
      >
        {/* Crisp drop-shadow behind the inner 9x16 playable tile block */}
        <div
          className="absolute pointer-events-none shadow-[0_10px_32px_rgba(0,0,0,0.8)]"
          style={{
            left: `${gutterLeftPct}%`,
            right: `${gutterLeftPct}%`,
            top: `${gutterTopPct}%`,
            bottom: `${gutterTopPct}%`,
          }}
        />

        {/* Flush Classic Tile Grid with slim 28-unit outer routing gutter */}
        <div
          className="grid w-full h-full"
          style={{
            gridTemplateColumns: `${GUTTER}fr repeat(${innerCols}, ${CELL_W}fr) ${GUTTER}fr`,
            gridTemplateRows: `${GUTTER}fr repeat(${innerRows}, ${CELL_H}fr) ${GUTTER}fr`,
          }}
        >
          {board.map((row, r) =>
            row.map((tileId, c) => {
              const isBorder =
                r === 0 || r === innerRows + 1 || c === 0 || c === innerCols + 1;

              if (isBorder || tileId === 0) {
                return (
                  <div
                    key={`${r}-${c}`}
                    className="w-full h-full pointer-events-none"
                  />
                );
              }

              const isSelected = selected?.r === r && selected?.c === c;
              const isHinted =
                (hintPair?.p1.r === r && hintPair?.p1.c === c) ||
                (hintPair?.p2.r === r && hintPair?.p2.c === c);
              const isRejected =
                (rejectedPair?.p1.r === r && rejectedPair?.p1.c === c) ||
                (rejectedPair?.p2.r === r && rejectedPair?.p2.c === c);

              let stateClass = "";
              if (isRejected) {
                stateClass = "pikachu-classic-tile-reject";
              } else if (isSelected) {
                stateClass = "pikachu-classic-tile-selected";
              } else if (isHinted) {
                stateClass = "pikachu-classic-tile-hint";
              }

              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={disabled}
                  onClick={() => onCellClick({ r, c })}
                  className={`pikachu-classic-tile ${stateClass} relative w-full h-full p-0 flex items-center justify-center overflow-hidden cursor-pointer focus:outline-none`}
                >
                  <img
                    src={getPokemonSpriteUrl(tileId)}
                    alt={`Pokemon ${tileId}`}
                    draggable={false}
                    loading="eager"
                    decoding="async"
                    className="w-full h-full block object-fill pointer-events-none select-none"
                  />
                </button>
              );
            })
          )}
        </div>

        {/* Classic Red Connector Laser SVG Overlay (Multi-color for 2-4 players!) */}
        <svg
          viewBox={`0 0 ${viewWidth} ${viewHeight}`}
          className="absolute inset-0 w-full h-full pointer-events-none z-20"
        >
          {renderedLines.map((line) => {
            let outerColor = "#dc2626";
            let midColor = "#ff1f1f";
            let coreColor = "#ffe4e6";

            if (!line.isMe) {
              if (line.actorSeat === 1) {
                outerColor = "#d97706";
                midColor = "#fb923c";
                coreColor = "#ffedd5";
              } else if (line.actorSeat === 3) {
                outerColor = "#15803d";
                midColor = "#4ade80";
                coreColor = "#dcfce7";
              } else if (line.actorSeat === 4) {
                outerColor = "#a21caf";
                midColor = "#e879f9";
                coreColor = "#fae8ff";
              } else {
                outerColor = "#0284c7";
                midColor = "#38bdf8";
                coreColor = "#e0f2fe";
              }
            }

            return (
              <g key={line.id} className="animate-lightning">
                <polyline
                  points={line.svgPoints}
                  fill="none"
                  stroke={outerColor}
                  strokeWidth="15"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.45"
                />
                <polyline
                  points={line.svgPoints}
                  fill="none"
                  stroke={midColor}
                  strokeWidth="8.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <polyline
                  points={line.svgPoints}
                  fill="none"
                  stroke={coreColor}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {line.startPt && (
                  <circle
                    cx={getCellCenterX(line.startPt.c, innerCols)}
                    cy={getCellCenterY(line.startPt.r, innerRows)}
                    r="11"
                    fill={midColor}
                    stroke={coreColor}
                    strokeWidth="3"
                  />
                )}
                {line.endPt && (
                  <circle
                    cx={getCellCenterX(line.endPt.c, innerCols)}
                    cy={getCellCenterY(line.endPt.r, innerRows)}
                    r="11"
                    fill={midColor}
                    stroke={coreColor}
                    strokeWidth="3"
                  />
                )}
              </g>
            );
          })}
        </svg>

        {/* Floating Score & Combo Popup */}
        {lightnings.map((bolt) => {
          const leftPct = (getCellCenterX(bolt.target.c, innerCols) / viewWidth) * 100;
          const topPct = (getCellCenterY(bolt.target.r, innerRows) / viewHeight) * 100;

          let badgeClass = "bg-[#ffd000] text-[#2b1102] border-amber-100";
          if (!bolt.isMe) {
            if (bolt.actorSeat === 1) {
              badgeClass = "bg-orange-500 text-white border-orange-200";
            } else if (bolt.actorSeat === 3) {
              badgeClass = "bg-emerald-400 text-slate-950 border-emerald-100";
            } else if (bolt.actorSeat === 4) {
              badgeClass = "bg-fuchsia-500 text-white border-fuchsia-200";
            } else {
              badgeClass = "bg-sky-500 text-white border-sky-200";
            }
          }

          return (
            <div
              key={`score-${bolt.id}`}
              style={{ left: `${leftPct}%`, top: `${topPct}%` }}
              className="absolute z-30 pointer-events-none animate-float-score flex flex-col items-center"
            >
              <span
                className={`px-2 py-0.5 rounded text-xs sm:text-sm font-black shadow-md border whitespace-nowrap ${badgeClass}`}
              >
                {bolt.isMe
                  ? `+${bolt.points}`
                  : `${bolt.actorName} +${bolt.points}`}
              </span>
              {bolt.combo >= 2 && (
                <span className="text-[11px] font-black text-amber-300 drop-shadow-[0_2px_2px_rgba(0,0,0,0.9)]">
                  Combo x{bolt.combo}!
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
