export interface Point {
  r: number;
  c: number;
}

export const DEFAULT_ROWS = 9;
export const DEFAULT_COLS = 16;
export const DEFAULT_POKEMON_TYPES = 36;

// Directions: 0 = Up, 1 = Right, 2 = Down, 3 = Left
const DR = [-1, 0, 1, 0];
const DC = [0, 1, 0, -1];

export function cloneBoard(board: number[][]): number[][] {
  return board.map((row) => [...row]);
}

export function countRemainingTiles(board: number[][]): number {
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

/**
 * Finds the optimal valid path between p1 and p2 with at most 2 turns (3 straight segments).
 * Board must be padded with a 0-border of size (ROWS + 2) x (COLS + 2).
 * Returns array of coordinates from p1 to p2 inclusive, or null if no valid path exists.
 */
export function findPath(board: number[][], p1: Point, p2: Point): Point[] | null {
  const totalRows = board.length;
  const totalCols = board[0]?.length ?? 0;
  if (totalRows < 3 || totalCols < 3) return null;

  const innerRows = totalRows - 2;
  const innerCols = totalCols - 2;

  // Bounds check (must be inside inner playable board)
  if (
    p1.r < 1 || p1.r > innerRows || p1.c < 1 || p1.c > innerCols ||
    p2.r < 1 || p2.r > innerRows || p2.c < 1 || p2.c > innerCols
  ) {
    return null;
  }

  // Cannot match a cell with itself
  if (p1.r === p2.r && p1.c === p2.c) return null;

  const id1 = board[p1.r][p1.c];
  const id2 = board[p2.r][p2.c];
  if (id1 <= 0 || id1 !== id2) return null;

  // bestTurns[r][c][dir] & bestSteps[r][c][dir] prevent suboptimal paths from pruning valid <=2-turn paths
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

  // 0-1 BFS deque: straight moves pushed to front, turns pushed to back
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

    // Prune if already worse than a found destination path
    if (
      bestSolution &&
      (curr.turns > bestSolution.turns ||
        (curr.turns === bestSolution.turns && curr.steps >= bestSolution.steps))
    ) {
      continue;
    }

    // Check if we reached target p2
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

    // Expand 4 neighbors
    for (let nd = 0; nd < 4; nd++) {
      // Never immediately reverse 180 degrees
      if ((curr.dir + 2) % 4 === nd) continue;

      const nturns = curr.dir === nd ? curr.turns : curr.turns + 1;
      if (nturns > 2) continue;

      const nr = curr.r + DR[nd];
      const nc = curr.c + DC[nd];
      if (nr < 0 || nr >= totalRows || nc < 0 || nc >= totalCols) continue;

      // Must be empty (0) or the destination p2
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

/**
 * Finds at least one valid connectable pair on the board (used for deadlock check & hints).
 */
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

/**
 * Shuffles remaining non-zero tiles on the board in place until at least one valid move exists.
 */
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

/**
 * Checks if the board has no valid moves left; if deadlocked, automatically shuffles remaining tiles.
 */
export function ensurePlayableBoard(board: number[][]): boolean {
  const remaining = countRemainingTiles(board);
  if (remaining === 0) return false;
  if (findAnyValidPair(board) !== null) return false;
  shuffleBoardInPlace(board);
  return true;
}

/**
 * Generates a new padded board of size (rows + 2) x (cols + 2) guaranteed to have valid moves.
 */
export function generateBoard(
  rows = DEFAULT_ROWS,
  cols = DEFAULT_COLS,
  numTypes = DEFAULT_POKEMON_TYPES
): number[][] {
  const totalCells = rows * cols;
  if (totalCells % 2 !== 0) {
    throw new Error("Board total cells (rows * cols) must be an even number.");
  }

  const totalPairs = totalCells / 2;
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
