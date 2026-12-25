import { Point } from "../engine/pikachu";

export type GameMode = "shared" | "dual";

export type RoomStatus = "waiting" | "countdown" | "playing" | "finished";

export interface PlayerState {
  token: string;
  socketId: string;
  name: string;
  seat: 1 | 2;
  ready: boolean;
  connected: boolean;
  score: number;
  combo: number;
  maxCombo: number;
  pairsMatched: number;
  lastMatchAt: number;
  hintsLeft: number;
  shufflesLeft: number;
  remainingTiles: number;
  /** Used in 'dual' mode where each player owns an independent copy of the board */
  board?: number[][];
  disconnectTimer?: NodeJS.Timeout;
}

export interface RoomState {
  roomId: string;
  isPrivate: boolean;
  hostToken: string;
  mode: GameMode;
  status: RoomStatus;
  rows: number;
  cols: number;
  totalTiles: number;
  durationSeconds: number;
  timeRemaining: number;
  countdownRemaining: number;
  /** Used in 'shared' mode where both players compete on the same matrix */
  sharedBoard: number[][];
  players: PlayerState[];
  winnerToken: string | "draw" | null;
  winReason: string | null;
  intervalId?: NodeJS.Timeout;
  createdAt: number;
}

export interface PublicPlayerInfo {
  token: string;
  name: string;
  seat: 1 | 2;
  ready: boolean;
  connected: boolean;
  score: number;
  combo: number;
  maxCombo: number;
  pairsMatched: number;
  hintsLeft: number;
  shufflesLeft: number;
  remainingTiles: number;
  completionPercent: number;
}

export interface ClientRoomSnapshot {
  roomId: string;
  isPrivate: boolean;
  hostToken: string;
  mode: GameMode;
  status: RoomStatus;
  rows: number;
  cols: number;
  totalTiles: number;
  durationSeconds: number;
  timeRemaining: number;
  countdownRemaining: number;
  myToken: string;
  myBoard: number[][];
  opponentOccupiedMask?: boolean[][];
  players: PublicPlayerInfo[];
  winnerToken: string | "draw" | null;
  winReason: string | null;
}

export interface MatchSuccessPayload {
  actorToken: string;
  actorSeat: 1 | 2;
  p1: Point;
  p2: Point;
  pokemonId: number;
  path: Point[];
  pointsEarned: number;
  combo: number;
  shuffled: boolean;
  /** Updated board for the receiving client (only sent if their board changed) */
  updatedBoard?: number[][];
  opponentOccupiedMask?: boolean[][];
  players: PublicPlayerInfo[];
}
