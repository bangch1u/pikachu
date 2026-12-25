import { Point } from "../engine/pikachu";

export type GameMode = "shared" | "dual";
export type PlayerSeat = 1 | 2 | 3 | 4;
export type MaxPlayersOption = 2 | 4;

export type RoomStatus = "waiting" | "countdown" | "playing" | "finished";

export interface PlayerState {
  token: string;
  socketId: string;
  name: string;
  seat: PlayerSeat;
  ready: boolean;
  connected: boolean;
  wins: number;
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
  maxPlayers: MaxPlayersOption;
  /** -1 = Sequential 1..9, 0 = Random (1..9), 1..9 = Specific chosen level */
  levelOption: number;
  /** Active level (1..9) for the current/upcoming match */
  level: number;
  matchesPlayed: number;
  status: RoomStatus;
  rows: number;
  cols: number;
  totalTiles: number;
  durationSeconds: number;
  timeRemaining: number;
  countdownRemaining: number;
  /** Used in 'shared' mode where all players compete on the same matrix */
  sharedBoard: number[][];
  players: PlayerState[];
  winnerToken: string | "draw" | null;
  winReason: string | null;
  pendingNextLevel?: boolean;
  intervalId?: NodeJS.Timeout;
  createdAt: number;
}

export interface PublicPlayerInfo {
  token: string;
  name: string;
  seat: PlayerSeat;
  ready: boolean;
  connected: boolean;
  wins: number;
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
  maxPlayers: MaxPlayersOption;
  levelOption: number;
  level: number;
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
  actorName: string;
  actorSeat: PlayerSeat;
  p1: Point;
  p2: Point;
  pokemonId: number;
  path: Point[];
  pointsEarned: number;
  combo: number;
  shuffled: boolean;
  level: number;
  /** Updated board for the receiving client (only sent if their board changed) */
  updatedBoard?: number[][];
  opponentOccupiedMask?: boolean[][];
  players: PublicPlayerInfo[];
}

export type OnlineUserStatus = "lobby" | "searching" | "in_room" | "playing";

export interface PublicOnlineUser {
  token: string;
  name: string;
  status: OnlineUserStatus;
  roomId?: string;
}

export interface RoomInvitePayload {
  inviteId: string;
  fromToken: string;
  fromName: string;
  roomId: string;
  mode: GameMode;
  maxPlayers: MaxPlayersOption;
  currentPlayers: number;
  levelOption: number;
  level: number;
  sentAt: number;
}
