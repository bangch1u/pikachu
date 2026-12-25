export interface Point {
  r: number;
  c: number;
}

export const DEFAULT_ROWS = 9;
export const DEFAULT_COLS = 16;
export const DEFAULT_POKEMON_TYPES = 36;
export const TOTAL_LEVELS = 9;

export interface LevelInfo {
  level: number;
  name: string;
  shortRule: string;
  description: string;
  difficulty: string;
  symbol: string;
}

export const LEVEL_CONFIGS: LevelInfo[] = [
  {
    level: 1,
    name: "Màn 1",
    shortRule: "Đứng yên",
    description: "Ô ăn xong biến mất, các ô còn lại giữ nguyên vị trí.",
    difficulty: "Dễ",
    symbol: "•",
  },
  {
    level: 2,
    name: "Màn 2",
    shortRule: "Rơi xuống dưới",
    description: "Các ô phía trên tụt xuống lấp chỗ trống.",
    difficulty: "Trung bình",
    symbol: "↓",
  },
  {
    level: 3,
    name: "Màn 3",
    shortRule: "Trượt lên trên",
    description: "Các ô phía dưới đẩy lên trên.",
    difficulty: "Trung bình",
    symbol: "↑",
  },
  {
    level: 4,
    name: "Màn 4",
    shortRule: "Trượt sang trái",
    description: "Các ô bên phải dồn sang trái.",
    difficulty: "Trung bình",
    symbol: "←",
  },
  {
    level: 5,
    name: "Màn 5",
    shortRule: "Trượt sang phải",
    description: "Các ô bên trái dồn sang phải.",
    difficulty: "Trung bình",
    symbol: "→",
  },
  {
    level: 6,
    name: "Màn 6",
    shortRule: "Dồn vào giữa (ngang)",
    description: "Nửa trái trượt sang phải, nửa phải trượt sang trái.",
    difficulty: "Khá khó",
    symbol: "→←",
  },
  {
    level: 7,
    name: "Màn 7",
    shortRule: "Tách hai bên (ngang)",
    description: "Nửa trái trượt sát mép trái, nửa phải sát mép phải.",
    difficulty: "Khá khó",
    symbol: "←→",
  },
  {
    level: 8,
    name: "Màn 8",
    shortRule: "Dồn vào giữa (dọc)",
    description: "Nửa trên rơi xuống, nửa dưới đẩy lên.",
    difficulty: "Khó",
    symbol: "↓↑",
  },
  {
    level: 9,
    name: "Màn 9",
    shortRule: "Tách trên – dưới (dọc)",
    description: "Nửa trên đẩy sát mép trên, nửa dưới tụt sát mép dưới.",
    difficulty: "Khó",
    symbol: "↑↓",
  },
];

export function getLevelInfo(level: number): LevelInfo {
  const idx = clampLevel(level) - 1;
  return LEVEL_CONFIGS[idx] ?? LEVEL_CONFIGS[0];
}

export function clampLevel(level?: number): number {
  if (!level || !Number.isFinite(level)) return 1;
  const rounded = Math.round(level);
  if (rounded < 1) return 1;
  if (rounded > TOTAL_LEVELS) return ((rounded - 1) % TOTAL_LEVELS) + 1;
  return rounded;
}

function packColDown(board: number[][], c: number, rStart: number, rEnd: number) {
  const vals: number[] = [];
  for (let r = rStart; r <= rEnd; r++) {
    if (board[r][c] > 0) vals.push(board[r][c]);
    board[r][c] = 0;
  }
  let writeRow = rEnd;
  for (let i = vals.length - 1; i >= 0; i--) {
    board[writeRow--][c] = vals[i];
  }
}

function packColUp(board: number[][], c: number, rStart: number, rEnd: number) {
  const vals: number[] = [];
  for (let r = rStart; r <= rEnd; r++) {
    if (board[r][c] > 0) vals.push(board[r][c]);
    board[r][c] = 0;
  }
  let writeRow = rStart;
  for (let i = 0; i < vals.length; i++) {
    board[writeRow++][c] = vals[i];
  }
}

function packRowLeft(board: number[][], r: number, cStart: number, cEnd: number) {
  const vals: number[] = [];
  for (let c = cStart; c <= cEnd; c++) {
    if (board[r][c] > 0) vals.push(board[r][c]);
    board[r][c] = 0;
  }
  let writeCol = cStart;
  for (let i = 0; i < vals.length; i++) {
    board[r][writeCol++] = vals[i];
  }
}

function packRowRight(board: number[][], r: number, cStart: number, cEnd: number) {
  const vals: number[] = [];
  for (let c = cStart; c <= cEnd; c++) {
    if (board[r][c] > 0) vals.push(board[r][c]);
    board[r][c] = 0;
  }
  let writeCol = cEnd;
  for (let i = vals.length - 1; i >= 0; i--) {
    board[r][writeCol--] = vals[i];
  }
}

export function applyLevelGravity(board: number[][], rawLevel: number): void {
  const level = clampLevel(rawLevel);
  if (level === 1) return;

  const rows = board.length - 2;
  const cols = (board[0]?.length ?? 0) - 2;
  if (rows < 1 || cols < 1) return;

  const midCol = Math.floor(cols / 2);
  const midRow = Math.ceil(rows / 2);

  switch (level) {
    case 2:
      for (let c = 1; c <= cols; c++) packColDown(board, c, 1, rows);
      break;
    case 3:
      for (let c = 1; c <= cols; c++) packColUp(board, c, 1, rows);
      break;
    case 4:
      for (let r = 1; r <= rows; r++) packRowLeft(board, r, 1, cols);
      break;
    case 5:
      for (let r = 1; r <= rows; r++) packRowRight(board, r, 1, cols);
      break;
    case 6:
      for (let r = 1; r <= rows; r++) {
        packRowRight(board, r, 1, midCol);
        packRowLeft(board, r, midCol + 1, cols);
      }
      break;
    case 7:
      for (let r = 1; r <= rows; r++) {
        packRowLeft(board, r, 1, midCol);
        packRowRight(board, r, midCol + 1, cols);
      }
      break;
    case 8:
      for (let c = 1; c <= cols; c++) {
        packColDown(board, c, 1, midRow);
        packColUp(board, c, midRow + 1, rows);
      }
      break;
    case 9:
      for (let c = 1; c <= cols; c++) {
        packColUp(board, c, 1, midRow);
        packColDown(board, c, midRow + 1, rows);
      }
      break;
  }
}

const DR = [-1, 0, 1, 0];
const DC = [0, 1, 0, -1];

export function cloneBoard(board: number[][]): number[][] {
  return board.map((row) => [...row]);
}

export function countRemainingTiles(board: number[][]): number {
  if (!board.length) return 0;
  let count = 0;
  const rows = board.length - 2;
  const cols = board[0].length - 2;
  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= cols; c++) {
      if (board[r][c] > 0) count++;
    }
  }
  return count;
}

export function findPath(board: number[][], p1: Point, p2: Point): Point[] | null {
  const totalRows = board.length;
  const totalCols = board[0]?.length ?? 0;
  if (totalRows < 3 || totalCols < 3) return null;

  const innerRows = totalRows - 2;
  const innerCols = totalCols - 2;

  if (
    p1.r < 1 || p1.r > innerRows || p1.c < 1 || p1.c > innerCols ||
    p2.r < 1 || p2.r > innerRows || p2.c < 1 || p2.c > innerCols
  ) {
    return null;
  }

  if (p1.r === p2.r && p1.c === p2.c) return null;

  const id1 = board[p1.r][p1.c];
  const id2 = board[p2.r][p2.c];
  if (id1 <= 0 || id1 !== id2) return null;

  const bestTurns: number[][][] = Array.from({ length: totalRows }, () =>
    Array.from({ length: totalCols }, () => [Infinity, Infinity, Infinity, Infinity])
  );
  const bestSteps: number[][][] = Array.from({ length: totalRows }, () =>
    Array.from({ length: totalCols }, () => [Infinity, Infinity, Infinity, Infinity])
  );

  interface QueueNode {
    r: number;
    c: number;
    dir: number;
    turns: number;
    steps: number;
    path: Point[];
  }

  const deque: QueueNode[] = [];

  for (let d = 0; d < 4; d++) {
    const nr = p1.r + DR[d];
    const nc = p1.c + DC[d];
    if (nr < 0 || nr >= totalRows || nc < 0 || nc >= totalCols) continue;

    if ((nr === p2.r && nc === p2.c) || board[nr][nc] === 0) {
      bestTurns[nr][nc][d] = 0;
      bestSteps[nr][nc][d] = 1;
      deque.push({
        r: nr,
        c: nc,
        dir: d,
        turns: 0,
        steps: 1,
        path: [p1, { r: nr, c: nc }],
      });
    }
  }

  let bestSolution: { turns: number; steps: number; path: Point[] } | null = null;

  while (deque.length > 0) {
    const curr = deque.shift()!;

    if (
      bestSolution &&
      (curr.turns > bestSolution.turns ||
        (curr.turns === bestSolution.turns && curr.steps >= bestSolution.steps))
    ) {
      continue;
    }

    if (curr.r === p2.r && curr.c === p2.c) {
      if (
        !bestSolution ||
        curr.turns < bestSolution.turns ||
        (curr.turns === bestSolution.turns && curr.steps < bestSolution.steps)
      ) {
        bestSolution = {
          turns: curr.turns,
          steps: curr.steps,
          path: curr.path,
        };
      }
      continue;
    }

    for (let nd = 0; nd < 4; nd++) {
      if ((curr.dir + 2) % 4 === nd) continue;

      const nturns = curr.dir === nd ? curr.turns : curr.turns + 1;
      if (nturns > 2) continue;

      const nr = curr.r + DR[nd];
      const nc = curr.c + DC[nd];
      if (nr < 0 || nr >= totalRows || nc < 0 || nc >= totalCols) continue;

      const isTarget = nr === p2.r && nc === p2.c;
      if (!isTarget && board[nr][nc] !== 0) continue;

      const nsteps = curr.steps + 1;
      const prevTurns = bestTurns[nr][nc][nd];
      const prevSteps = bestSteps[nr][nc][nd];

      if (nturns < prevTurns || (nturns === prevTurns && nsteps < prevSteps)) {
        bestTurns[nr][nc][nd] = nturns;
        bestSteps[nr][nc][nd] = nsteps;

        const nextNode: QueueNode = {
          r: nr,
          c: nc,
          dir: nd,
          turns: nturns,
          steps: nsteps,
          path: [...curr.path, { r: nr, c: nc }],
        };

        if (curr.dir === nd) {
          deque.unshift(nextNode);
        } else {
          deque.push(nextNode);
        }
      }
    }
  }

  return bestSolution ? bestSolution.path : null;
}

export function findAnyValidPair(
  board: number[][]
): { p1: Point; p2: Point; path: Point[] } | null {
  const innerRows = board.length - 2;
  const innerCols = board[0].length - 2;
  const byType = new Map<number, Point[]>();

  for (let r = 1; r <= innerRows; r++) {
    for (let c = 1; c <= innerCols; c++) {
      const id = board[r][c];
      if (id > 0) {
        let list = byType.get(id);
        if (!list) {
          list = [];
          byType.set(id, list);
        }
        list.push({ r, c });
      }
    }
  }

  for (const cells of byType.values()) {
    for (let i = 0; i < cells.length; i++) {
      for (let j = i + 1; j < cells.length; j++) {
        const path = findPath(board, cells[i], cells[j]);
        if (path) {
          return { p1: cells[i], p2: cells[j], path };
        }
      }
    }
  }

  return null;
}

function fisherYatesShuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function shuffleBoardInPlace(board: number[][]): boolean {
  const innerRows = board.length - 2;
  const innerCols = board[0].length - 2;
  const positions: Point[] = [];
  const values: number[] = [];

  for (let r = 1; r <= innerRows; r++) {
    for (let c = 1; c <= innerCols; c++) {
      if (board[r][c] > 0) {
        positions.push({ r, c });
        values.push(board[r][c]);
      }
    }
  }

  if (values.length < 2) return false;

  for (let attempt = 0; attempt < 60; attempt++) {
    fisherYatesShuffle(values);
    for (let i = 0; i < positions.length; i++) {
      board[positions[i].r][positions[i].c] = values[i];
    }
    if (findAnyValidPair(board) !== null) {
      return true;
    }
  }

  return true;
}

export function ensurePlayableBoard(board: number[][]): boolean {
  const remaining = countRemainingTiles(board);
  if (remaining === 0) return false;
  if (findAnyValidPair(board) !== null) return false;
  shuffleBoardInPlace(board);
  return true;
}

export function generateBoard(
  rows = DEFAULT_ROWS,
  cols = DEFAULT_COLS,
  numTypes = DEFAULT_POKEMON_TYPES
): number[][] {
  const totalPairs = (rows * cols) / 2;
  const deck: number[] = [];

  for (let i = 0; i < totalPairs; i++) {
    const pokemonId = (i % numTypes) + 1;
    deck.push(pokemonId, pokemonId);
  }

  const board: number[][] = Array.from({ length: rows + 2 }, () =>
    Array(cols + 2).fill(0)
  );

  do {
    fisherYatesShuffle(deck);
    let idx = 0;
    for (let r = 1; r <= rows; r++) {
      for (let c = 1; c <= cols; c++) {
        board[r][c] = deck[idx++];
      }
    }
  } while (findAnyValidPair(board) === null);

  return board;
}
