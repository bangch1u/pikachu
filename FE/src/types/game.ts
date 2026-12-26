import { Point } from "../engine/pikachu";

export type GameMode = "shared" | "dual";
export type PlayerSeat = 1 | 2 | 3 | 4;
export type MaxPlayersOption = 2 | 4;
export type RoomStatus = "waiting" | "countdown" | "playing" | "finished";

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
  updatedBoard?: number[][];
  opponentOccupiedMask?: boolean[][];
  players: PublicPlayerInfo[];
}

export interface LightningEffect {
  id: string;
  path: Point[];
  isMe: boolean;
  actorSeat: PlayerSeat;
  actorName: string;
  points: number;
  combo: number;
  target: Point;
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

export interface RoomChatMessage {
  id: string;
  senderToken: string;
  senderName: string;
  seat: PlayerSeat;
  message: string;
  timestamp: number;
}
