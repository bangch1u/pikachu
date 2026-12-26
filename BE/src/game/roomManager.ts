import { Server, Socket } from "socket.io";
import {
  applyLevelGravity,
  clampLevel,
  cloneBoard,
  countRemainingTiles,
  DEFAULT_COLS,
  DEFAULT_POKEMON_TYPES,
  DEFAULT_ROWS,
  ensurePlayableBoard,
  findAnyValidPair,
  findPath,
  generateBoard,
  Point,
  shuffleBoardInPlace,
  TOTAL_LEVELS,
} from "../engine/pikachu";
import {
  ClientRoomSnapshot,
  GameMode,
  MatchSuccessPayload,
  MaxPlayersOption,
  OnlineUserStatus,
  PlayerSeat,
  PlayerState,
  PublicOnlineUser,
  PublicPlayerInfo,
  RoomInvitePayload,
  RoomState,
} from "./types";

const MATCH_DURATION_SECONDS = 300; // 5 minutes
const COUNTDOWN_SECONDS = 3;
const COMBO_WINDOW_MS = 4000;
const RECONNECT_GRACE_MS = 15000;
const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BOT_UA_REGEX =
  /headlesschrome|bot|crawler|spider|crawling|prerender|vercel|lighthouse|facebookexternalhit|discordbot|telegrambot|slackbot|whatsapp|curl|python-urllib|go-http-client/i;

interface QueueEntry {
  token: string;
  socketId: string;
  name: string;
  levelOption: number;
}

type QueueKey = "shared_2" | "dual_2" | "shared_4" | "dual_4";
const ALL_QUEUE_KEYS: QueueKey[] = ["shared_2", "dual_2", "shared_4", "dual_4"];
const MULTIPLAYER_QUEUE_WAIT_MS = 10000;

export class RoomManager {
  private io: Server;
  private rooms = new Map<string, RoomState>();
  private playerToRoom = new Map<string, string>();
  private socketToToken = new Map<string, string>();
  private socketLastSeen = new Map<string, number>();
  private onlineUsers = new Map<
    string,
    {
      token: string;
      socketIds: Set<string>;
      primarySocketId: string;
      name: string;
    }
  >();
  private inviteCooldowns = new Map<string, number>();
  private queues: Record<QueueKey, QueueEntry[]> = {
    shared_2: [],
    dual_2: [],
    shared_4: [],
    dual_4: [],
  };
  private queueTimers: Partial<Record<QueueKey, NodeJS.Timeout>> = {};

  constructor(io: Server) {
    this.io = io;
    // Periodically sweep dead/zombie sockets so online count is always 100% exact
    setInterval(() => {
      const before = this.onlineUsers.size;
      const users = this.getOnlineUsersSnapshot();
      if (users.length !== before) {
        this.io.emit("online_users", { users });
      }
    }, 8000);
  }

  public getStats() {
    return {
      onlineUsers: this.onlineUsers.size,
      activeRooms: this.rooms.size,
      queueShared1v1: this.queues.shared_2.length,
      queueDual1v1: this.queues.dual_2.length,
      queueShared4p: this.queues.shared_4.length,
      queueDual4p: this.queues.dual_4.length,
    };
  }

  private isBotSocket(socket: Socket): boolean {
    const ua = String(socket.handshake.headers["user-agent"] || "");
    if (!ua) return false;
    return BOT_UA_REGEX.test(ua);
  }

  private upsertOnlineUser(
    token: string,
    socketId: string,
    rawName?: string
  ): string {
    const existing = this.onlineUsers.get(token);
    const cleanName =
      rawName && rawName.trim()
        ? this.sanitizeName(rawName)
        : existing?.name ?? this.sanitizeName(rawName);

    const currentSock = this.io.sockets.sockets.get(socketId);
    if (!currentSock || !currentSock.connected || this.isBotSocket(currentSock)) {
      return cleanName;
    }

    this.socketLastSeen.set(socketId, Date.now());
    const socketIds = existing?.socketIds ?? new Set<string>();
    const now = Date.now();
    for (const id of Array.from(socketIds)) {
      const s = this.io.sockets.sockets.get(id);
      const lastSeen = this.socketLastSeen.get(id) ?? now;
      if (!s || !s.connected || now - lastSeen > 25000) {
        socketIds.delete(id);
        this.socketLastSeen.delete(id);
      }
    }
    socketIds.add(socketId);
    this.onlineUsers.set(token, {
      token,
      socketIds,
      primarySocketId: socketId,
      name: cleanName,
    });
    return cleanName;
  }

  private getLiveSocketsForToken(token: string): Socket[] {
    const entry = this.onlineUsers.get(token);
    if (!entry) return [];
    const live: Socket[] = [];
    const now = Date.now();
    for (const id of Array.from(entry.socketIds)) {
      const s = this.io.sockets.sockets.get(id);
      const lastSeen = this.socketLastSeen.get(id) ?? now;
      if (s && s.connected && !this.isBotSocket(s) && now - lastSeen <= 25000) {
        live.push(s);
      } else {
        entry.socketIds.delete(id);
        this.socketLastSeen.delete(id);
      }
    }
    if (live.length === 0) {
      this.onlineUsers.delete(token);
      return [];
    }
    if (!entry.socketIds.has(entry.primarySocketId)) {
      entry.primarySocketId = live[live.length - 1].id;
    }
    return live;
  }

  private getOnlineUsersSnapshot(): PublicOnlineUser[] {
    const list: PublicOnlineUser[] = [];

    for (const [token, user] of Array.from(this.onlineUsers.entries())) {
      const liveSockets = this.getLiveSocketsForToken(token);
      if (liveSockets.length === 0) {
        continue;
      }

      let status: OnlineUserStatus = "lobby";
      const roomId = this.playerToRoom.get(token);
      const room = roomId ? this.rooms.get(roomId) : undefined;

      if (room) {
        if (room.status === "playing" || room.status === "countdown") {
          status = "playing";
        } else {
          status = "in_room";
        }
      } else if (
        ALL_QUEUE_KEYS.some((k) => this.queues[k].some((q) => q.token === token))
      ) {
        status = "searching";
      }

      list.push({
        token: user.token,
        name: user.name,
        status,
        roomId: room?.status === "waiting" ? room.roomId : undefined,
      });
    }

    return list;
  }

  public broadcastOnlineUsers() {
    const users = this.getOnlineUsersSnapshot();
    this.io.emit("online_users", { users });
  }

  private sanitizeName(rawName?: string): string {
    const cleaned = (rawName ?? "").trim().slice(0, 18);
    return cleaned || `Trainer_${Math.floor(100 + Math.random() * 900)}`;
  }

  private sanitizeLevelOption(raw?: number): number {
    if (raw === undefined || raw === null || !Number.isFinite(raw)) return 0;
    const n = Math.round(raw);
    if (n === -1) return -1; // -1 = Sequential 1 -> 9
    if (n <= 0) return 0; // 0 = Random (1..9)
    return clampLevel(n);
  }

  private sanitizeMaxPlayers(raw?: number): MaxPlayersOption {
    return raw === 4 ? 4 : 2;
  }

  private assignNextSeat(room: RoomState): PlayerSeat {
    const used = new Set(room.players.map((p) => p.seat));
    for (const s of [1, 2, 3, 4] as PlayerSeat[]) {
      if (!used.has(s)) return s;
    }
    return 1;
  }

  private pickRandomLevel(excludeLevel?: number): number {
    if (!excludeLevel || TOTAL_LEVELS <= 1) {
      return Math.floor(Math.random() * TOTAL_LEVELS) + 1;
    }
    const candidates: number[] = [];
    for (let lv = 1; lv <= TOTAL_LEVELS; lv++) {
      if (lv !== excludeLevel) candidates.push(lv);
    }
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  private generateRoomCode(): string {
    let code = "";
    do {
      code = "";
      for (let i = 0; i < 6; i++) {
        code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
      }
    } while (this.rooms.has(code));
    return code;
  }

  private getOccupiedMask(board: number[][]): boolean[][] {
    const rows = board.length - 2;
    const cols = board[0].length - 2;
    const mask: boolean[][] = [];
    for (let r = 1; r <= rows; r++) {
      const rowMask: boolean[] = [];
      for (let c = 1; c <= cols; c++) {
        rowMask.push(board[r][c] > 0);
      }
      mask.push(rowMask);
    }
    return mask;
  }

  private toPublicPlayers(room: RoomState): PublicPlayerInfo[] {
    return room.players.map((p) => {
      const completed = room.totalTiles - p.remainingTiles;
      const completionPercent =
        room.totalTiles > 0 ? Math.round((completed / room.totalTiles) * 100) : 0;
      return {
        token: p.token,
        name: p.name,
        seat: p.seat,
        ready: p.ready,
        connected: p.connected,
        wins: p.wins,
        score: p.score,
        combo: p.combo,
        maxCombo: p.maxCombo,
        pairsMatched: p.pairsMatched,
        hintsLeft: p.hintsLeft,
        shufflesLeft: p.shufflesLeft,
        remainingTiles: p.remainingTiles,
        completionPercent,
      };
    });
  }

  private buildSnapshotForPlayer(room: RoomState, token: string): ClientRoomSnapshot {
    const me = room.players.find((p) => p.token === token);
    const opponent = room.players.find((p) => p.token !== token);

    const myBoard =
      room.mode === "dual" && me?.board ? me.board : room.sharedBoard;

    // Only serialize 9x16 occupied mask for 1v1 Dual Mode (saves ~75% CPU/bandwidth in 3-4p rooms)
    const opponentOccupiedMask =
      room.mode === "dual" && room.players.length === 2 && opponent?.board
        ? this.getOccupiedMask(opponent.board)
        : undefined;

    return {
      roomId: room.roomId,
      isPrivate: room.isPrivate,
      hostToken: room.hostToken,
      mode: room.mode,
      maxPlayers: room.maxPlayers,
      levelOption: room.levelOption,
      level: room.level,
      status: room.status,
      rows: room.rows,
      cols: room.cols,
      totalTiles: room.totalTiles,
      durationSeconds: room.durationSeconds,
      timeRemaining: room.timeRemaining,
      countdownRemaining: room.countdownRemaining,
      myToken: token,
      myBoard,
      opponentOccupiedMask,
      players: this.toPublicPlayers(room),
      winnerToken: room.winnerToken,
      winReason: room.winReason,
    };
  }

  private emitRoomSnapshot(room: RoomState) {
    for (const player of room.players) {
      if (!player.connected) continue;
      const sock = this.io.sockets.sockets.get(player.socketId);
      if (sock) {
        sock.emit("room_snapshot", this.buildSnapshotForPlayer(room, player.token));
      }
    }
  }

  private createFreshPlayer(
    token: string,
    socketId: string,
    name: string,
    seat: PlayerSeat,
    ready: boolean,
    totalTiles: number
  ): PlayerState {
    return {
      token,
      socketId,
      name: this.sanitizeName(name),
      seat,
      ready,
      connected: true,
      wins: 0,
      score: 0,
      combo: 0,
      maxCombo: 0,
      pairsMatched: 0,
      lastMatchAt: 0,
      hintsLeft: 3,
      shufflesLeft: 2,
      remainingTiles: totalTiles,
    };
  }

  private removeFromQueues(token: string) {
    for (const k of ALL_QUEUE_KEYS) {
      this.queues[k] = this.queues[k].filter((q) => q.token !== token);
      if (this.queues[k].length < 2 && this.queueTimers[k]) {
        clearTimeout(this.queueTimers[k]!);
        delete this.queueTimers[k];
      }
    }
  }

  public registerSession(socket: Socket, token: string, name?: string) {
    if (!token || this.isBotSocket(socket)) return;
    this.socketToToken.set(socket.id, token);
    this.socketLastSeen.set(socket.id, Date.now());
    const cleanName = this.upsertOnlineUser(token, socket.id, name);

    const existingRoomId = this.playerToRoom.get(token);
    if (!existingRoomId) {
      this.broadcastOnlineUsers();
      return;
    }

    const room = this.rooms.get(existingRoomId);
    if (!room) {
      this.playerToRoom.delete(token);
      this.broadcastOnlineUsers();
      return;
    }

    const player = room.players.find((p) => p.token === token);
    if (!player) {
      this.broadcastOnlineUsers();
      return;
    }

    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
      player.disconnectTimer = undefined;
    }

    player.socketId = socket.id;
    player.connected = true;
    if (name && name.trim()) {
      player.name = cleanName;
    }

    socket.join(room.roomId);
    this.io.to(room.roomId).emit("opponent_connection", {
      token: player.token,
      connected: true,
    });
    this.emitRoomSnapshot(room);
    this.broadcastOnlineUsers();
  }

  public recordHeartbeat(socket: Socket, token: string) {
    if (!token || this.isBotSocket(socket)) return;
    this.socketLastSeen.set(socket.id, Date.now());
    if (!this.onlineUsers.has(token)) {
      this.upsertOnlineUser(token, socket.id);
      this.broadcastOnlineUsers();
    }
  }

  public handleClientClosing(socket: Socket, token?: string) {
    const resolvedToken = token || this.socketToToken.get(socket.id);
    this.socketLastSeen.delete(socket.id);
    if (!resolvedToken) return;
    const entry = this.onlineUsers.get(resolvedToken);
    if (entry) {
      entry.socketIds.delete(socket.id);
      this.getLiveSocketsForToken(resolvedToken);
      this.broadcastOnlineUsers();
    }
  }

  public updatePlayerName(socket: Socket, token: string, rawName: string) {
    if (!token) return;
    const cleanName = this.upsertOnlineUser(token, socket.id, rawName);

    const room = this.getRoomByToken(token);
    if (room && room.status === "waiting") {
      const player = room.players.find((p) => p.token === token);
      if (player) {
        player.name = cleanName;
        this.emitRoomSnapshot(room);
      }
    }

    for (const k of ALL_QUEUE_KEYS) {
      for (const q of this.queues[k]) {
        if (q.token === token) q.name = cleanName;
      }
    }

    this.broadcastOnlineUsers();
  }

  public invitePlayer(
    socket: Socket,
    fromToken: string,
    fromName: string,
    targetToken: string,
    preferredMode?: GameMode,
    preferredLevelOption?: number,
    preferredMaxPlayers?: number
  ) {
    if (!fromToken || !targetToken || fromToken === targetToken) return;

    const target = this.onlineUsers.get(targetToken);
    const targetSockets = this.getLiveSocketsForToken(targetToken);
    if (!target || targetSockets.length === 0) {
      socket.emit("action_error", {
        message: "Người chơi này hiện không còn online.",
      });
      this.broadcastOnlineUsers();
      return;
    }

    const targetRoom = this.getRoomByToken(targetToken);
    if (
      targetRoom &&
      (targetRoom.status === "playing" || targetRoom.status === "countdown")
    ) {
      socket.emit("action_error", {
        message: `${target.name} đang trong một trận đấu khác!`,
      });
      return;
    }

    const cooldownKey = `${fromToken}->${targetToken}`;
    const lastSent = this.inviteCooldowns.get(cooldownKey) ?? 0;
    if (Date.now() - lastSent < 4000) {
      socket.emit("action_error", {
        message: "Bạn vừa gửi lời mời, vui lòng đợi vài giây...",
      });
      return;
    }

    let room = this.getRoomByToken(fromToken);
    if (room && (room.status === "playing" || room.status === "countdown")) {
      return;
    }

    // Auto-create a private waiting room if inviter is currently in Lobby / Searching / Finished
    if (!room || room.status !== "waiting") {
      this.createPrivateRoom(
        socket,
        fromToken,
        fromName,
        preferredMode === "dual" ? "dual" : "shared",
        preferredLevelOption,
        preferredMaxPlayers
      );
      room = this.getRoomByToken(fromToken);
    }

    if (!room) return;

    if (room.players.some((p) => p.token === targetToken)) {
      socket.emit("action_error", {
        message: `${target.name} đã ở trong phòng của bạn!`,
      });
      return;
    }

    if (room.players.length >= room.maxPlayers) {
      socket.emit("action_error", {
        message: `Phòng hiện tại đã đủ ${room.maxPlayers} người chơi!`,
      });
      return;
    }

    this.inviteCooldowns.set(cooldownKey, Date.now());
    const cleanFromName = this.upsertOnlineUser(fromToken, socket.id, fromName);

    const invitePayload: RoomInvitePayload = {
      inviteId: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      fromToken,
      fromName: cleanFromName,
      roomId: room.roomId,
      mode: room.mode,
      maxPlayers: room.maxPlayers,
      currentPlayers: room.players.length,
      levelOption: room.levelOption,
      level: room.level,
      sentAt: Date.now(),
    };

    for (const s of targetSockets) {
      s.emit("room_invite", invitePayload);
    }
    socket.emit("invite_sent", {
      targetName: target.name,
      roomId: room.roomId,
    });
  }

  public declineInvite(
    _socket: Socket,
    fromToken: string,
    declinerToken: string
  ) {
    const inviterSockets = this.getLiveSocketsForToken(fromToken);
    if (inviterSockets.length === 0) return;

    const declinerName =
      this.onlineUsers.get(declinerToken)?.name ?? "Người chơi";
    for (const s of inviterSockets) {
      s.emit("invite_declined", { targetName: declinerName });
    }
  }

  public createPrivateRoom(
    socket: Socket,
    token: string,
    name: string,
    mode: GameMode,
    rawLevelOption?: number,
    rawMaxPlayers?: number
  ) {
    this.leaveCurrentRoom(socket, token);
    this.removeFromQueues(token);
    this.socketToToken.set(socket.id, token);

    const roomId = this.generateRoomCode();
    const rows = DEFAULT_ROWS;
    const cols = DEFAULT_COLS;
    const totalTiles = rows * cols;
    const emptyBoard = Array.from({ length: rows + 2 }, () => Array(cols + 2).fill(0));
    const maxPlayers = this.sanitizeMaxPlayers(rawMaxPlayers);
    const levelOption = this.sanitizeLevelOption(rawLevelOption);
    const initialLevel =
      levelOption === -1
        ? 1
        : levelOption === 0
        ? this.pickRandomLevel()
        : clampLevel(levelOption);

    const host = this.createFreshPlayer(token, socket.id, name, 1, true, totalTiles);

    const room: RoomState = {
      roomId,
      isPrivate: true,
      hostToken: token,
      mode: mode === "dual" ? "dual" : "shared",
      maxPlayers,
      levelOption,
      level: initialLevel,
      matchesPlayed: 0,
      status: "waiting",
      rows,
      cols,
      totalTiles,
      durationSeconds: MATCH_DURATION_SECONDS,
      timeRemaining: MATCH_DURATION_SECONDS,
      countdownRemaining: COUNTDOWN_SECONDS,
      sharedBoard: emptyBoard,
      players: [host],
      winnerToken: null,
      winReason: null,
      createdAt: Date.now(),
    };

    this.rooms.set(roomId, room);
    this.playerToRoom.set(token, roomId);
    this.upsertOnlineUser(token, socket.id, host.name);
    socket.join(roomId);
    this.emitRoomSnapshot(room);
    this.broadcastOnlineUsers();
  }

  public joinPrivateRoom(socket: Socket, token: string, name: string, rawCode: string) {
    const roomId = (rawCode ?? "").trim().toUpperCase();
    const room = this.rooms.get(roomId);

    if (!room) {
      socket.emit("action_error", { message: `Không tìm thấy phòng "${roomId}".` });
      return;
    }

    // Rejoin if already part of this room
    const existing = room.players.find((p) => p.token === token);
    if (existing) {
      this.registerSession(socket, token, name);
      return;
    }

    if (room.status !== "waiting") {
      socket.emit("action_error", { message: "Phòng này đã bắt đầu trận đấu." });
      return;
    }

    if (room.players.length >= room.maxPlayers) {
      socket.emit("action_error", {
        message: `Phòng đã đủ tối đa ${room.maxPlayers} người chơi.`,
      });
      return;
    }

    this.leaveCurrentRoom(socket, token);
    this.removeFromQueues(token);
    this.socketToToken.set(socket.id, token);

    const seat = this.assignNextSeat(room);
    const guest = this.createFreshPlayer(
      token,
      socket.id,
      name,
      seat,
      false,
      room.totalTiles
    );

    room.players.push(guest);
    room.players.sort((a, b) => a.seat - b.seat);
    this.playerToRoom.set(token, roomId);
    this.upsertOnlineUser(token, socket.id, guest.name);
    socket.join(roomId);

    this.emitRoomSnapshot(room);
    this.broadcastOnlineUsers();
  }

  public setRoomMode(socket: Socket, token: string, mode: GameMode) {
    const room = this.getRoomByToken(token);
    if (!room || (room.status !== "waiting" && room.status !== "finished")) return;
    if (room.hostToken !== token) {
      socket.emit("action_error", { message: "Chỉ chủ phòng mới được đổi chế độ chơi." });
      return;
    }
    room.mode = mode === "dual" ? "dual" : "shared";
    this.emitRoomSnapshot(room);
  }

  public setRoomMaxPlayers(socket: Socket, token: string, rawMaxPlayers: number) {
    const room = this.getRoomByToken(token);
    if (!room || (room.status !== "waiting" && room.status !== "finished")) return;
    if (room.hostToken !== token) {
      socket.emit("action_error", {
        message: "Chỉ chủ phòng mới được đổi số người tối đa.",
      });
      return;
    }
    const targetMax = this.sanitizeMaxPlayers(rawMaxPlayers);
    if (room.players.length > targetMax) {
      socket.emit("action_error", {
        message: `Phòng đang có ${room.players.length} người, không thể giảm xuống ${targetMax} người!`,
      });
      return;
    }
    room.maxPlayers = targetMax;
    this.emitRoomSnapshot(room);
  }

  public setRoomLevel(socket: Socket, token: string, rawLevelOption: number) {
    const room = this.getRoomByToken(token);
    if (!room || (room.status !== "waiting" && room.status !== "finished")) return;
    if (room.hostToken !== token) {
      socket.emit("action_error", { message: "Chỉ chủ phòng mới được đổi màn chơi." });
      return;
    }
    const levelOption = this.sanitizeLevelOption(rawLevelOption);
    room.levelOption = levelOption;
    if (levelOption === -1) {
      room.level = 1;
      room.matchesPlayed = 0;
    } else if (levelOption === 0) {
      room.level = this.pickRandomLevel(room.level);
    } else {
      room.level = clampLevel(levelOption);
    }
    this.emitRoomSnapshot(room);
  }

  public toggleReady(socket: Socket, token: string) {
    const room = this.getRoomByToken(token);
    if (!room || room.status !== "waiting") return;

    const player = room.players.find((p) => p.token === token);
    if (!player) return;

    player.ready = !player.ready;
    this.emitRoomSnapshot(room);

    // Auto-start when room reaches full capacity and everyone is ready (host can always start early at >=2)
    if (
      room.players.length === room.maxPlayers &&
      room.players.every((p) => p.ready)
    ) {
      this.startCountdown(room);
    }
  }

  public hostStartGame(socket: Socket, token: string) {
    const room = this.getRoomByToken(token);
    if (!room || room.status !== "waiting") return;

    if (room.hostToken !== token) {
      socket.emit("action_error", { message: "Chỉ chủ phòng mới có thể bắt đầu." });
      return;
    }
    if (room.players.length < 2) {
      socket.emit("action_error", { message: "Cần ít nhất 2 người chơi để bắt đầu trận đấu." });
      return;
    }

    for (const p of room.players) p.ready = true;
    this.startCountdown(room);
  }

  private pruneQueueAndTryPop(
    queueKey: QueueKey,
    mode: GameMode,
    maxPlayers: MaxPlayersOption,
    allowPartialStart: boolean
  ): boolean {
    const queue = this.queues[queueKey];
    // Remove stale/disconnected sockets
    const valid: QueueEntry[] = [];
    const seenTokens = new Set<string>();
    for (const entry of queue) {
      const s = this.io.sockets.sockets.get(entry.socketId);
      if (s && s.connected && !seenTokens.has(entry.token)) {
        seenTokens.add(entry.token);
        valid.push(entry);
      }
    }
    this.queues[queueKey] = valid;

    const minNeeded = allowPartialStart ? 2 : maxPlayers;
    if (valid.length < minNeeded) {
      return false;
    }

    if (this.queueTimers[queueKey]) {
      clearTimeout(this.queueTimers[queueKey]!);
      delete this.queueTimers[queueKey];
    }

    const picked = valid.splice(0, maxPlayers);
    this.queues[queueKey] = valid;

    // Pick level preference fairly among matched players who chose a non-zero option
    const explicitChoices = picked
      .map((p) => p.levelOption)
      .filter((opt) => opt !== 0);
    const resolvedOption =
      explicitChoices.length > 0
        ? explicitChoices[Math.floor(Math.random() * explicitChoices.length)]
        : 0;

    const participants = picked
      .map((p) => {
        const sock = this.io.sockets.sockets.get(p.socketId);
        return sock ? { token: p.token, socket: sock, name: p.name } : null;
      })
      .filter(
        (x): x is { token: string; socket: Socket; name: string } => x !== null
      );

    if (participants.length >= 2) {
      this.createMatchedRoom(participants, mode, maxPlayers, resolvedOption);
      return true;
    }
    return false;
  }

  public findMatch(
    socket: Socket,
    token: string,
    name: string,
    mode: GameMode,
    rawLevelOption?: number,
    rawMaxPlayers?: number
  ) {
    const targetMode: GameMode = mode === "dual" ? "dual" : "shared";
    const maxPlayers = this.sanitizeMaxPlayers(rawMaxPlayers);
    const levelOption = this.sanitizeLevelOption(rawLevelOption);
    const queueKey: QueueKey = `${targetMode}_${maxPlayers}`;

    this.leaveCurrentRoom(socket, token);
    this.removeFromQueues(token);
    this.socketToToken.set(socket.id, token);

    const cleanName = this.upsertOnlineUser(token, socket.id, name);
    this.queues[queueKey].push({
      token,
      socketId: socket.id,
      name: cleanName,
      levelOption,
    });

    // If queue hits full capacity (2 for 1v1, 4 for 4-player Arena), start immediately!
    if (this.pruneQueueAndTryPop(queueKey, targetMode, maxPlayers, false)) {
      return;
    }

    // For 4-player queue: once >=2 players are waiting, start a 10s smart timer so 2-3 players never get stuck!
    if (
      maxPlayers === 4 &&
      this.queues[queueKey].length >= 2 &&
      !this.queueTimers[queueKey]
    ) {
      this.queueTimers[queueKey] = setTimeout(() => {
        delete this.queueTimers[queueKey];
        this.pruneQueueAndTryPop(queueKey, targetMode, maxPlayers, true);
      }, MULTIPLAYER_QUEUE_WAIT_MS);
    }

    socket.emit("matchmaking_status", {
      searching: true,
      mode: targetMode,
      maxPlayers,
    });
    this.broadcastOnlineUsers();
  }

  public cancelFindMatch(socket: Socket, token: string) {
    this.removeFromQueues(token);
    socket.emit("matchmaking_status", {
      searching: false,
      mode: null,
      maxPlayers: null,
    });
    this.broadcastOnlineUsers();
  }

  private createMatchedRoom(
    participants: Array<{ token: string; socket: Socket; name: string }>,
    mode: GameMode,
    maxPlayers: MaxPlayersOption,
    levelOption: number
  ) {
    const roomId = this.generateRoomCode();
    const rows = DEFAULT_ROWS;
    const cols = DEFAULT_COLS;
    const totalTiles = rows * cols;
    const emptyBoard = Array.from({ length: rows + 2 }, () => Array(cols + 2).fill(0));
    const initialLevel =
      levelOption === -1
        ? 1
        : levelOption === 0
        ? this.pickRandomLevel()
        : clampLevel(levelOption);

    const seats: PlayerSeat[] = [1, 2, 3, 4];
    const players: PlayerState[] = participants.slice(0, 4).map((info, idx) =>
      this.createFreshPlayer(
        info.token,
        info.socket.id,
        info.name,
        seats[idx] ?? 1,
        true,
        totalTiles
      )
    );

    const room: RoomState = {
      roomId,
      isPrivate: false,
      hostToken: players[0].token,
      mode,
      maxPlayers,
      levelOption,
      level: initialLevel,
      matchesPlayed: 0,
      status: "waiting",
      rows,
      cols,
      totalTiles,
      durationSeconds: MATCH_DURATION_SECONDS,
      timeRemaining: MATCH_DURATION_SECONDS,
      countdownRemaining: COUNTDOWN_SECONDS,
      sharedBoard: emptyBoard,
      players,
      winnerToken: null,
      winReason: null,
      createdAt: Date.now(),
    };

    this.rooms.set(roomId, room);
    for (const info of participants) {
      this.playerToRoom.set(info.token, roomId);
      info.socket.join(roomId);
      info.socket.emit("matchmaking_status", {
        searching: false,
        mode: null,
        maxPlayers: null,
      });
    }

    this.startCountdown(room);
  }

  private prepareMatchBoards(room: RoomState, advanceNextLevel = false) {
    if (room.levelOption === -1) {
      // Sequential 1 -> 9 progression
      if (room.matchesPlayed === 0) {
        room.level = 1;
      } else if (advanceNextLevel) {
        room.level = clampLevel((room.level % TOTAL_LEVELS) + 1);
      }
    } else if (advanceNextLevel) {
      room.level = clampLevel((room.level % TOTAL_LEVELS) + 1);
      if (room.levelOption > 0) {
        room.levelOption = room.level;
      }
    } else if (room.levelOption === 0) {
      room.level = this.pickRandomLevel(room.winnerToken ? room.level : undefined);
    } else {
      room.level = clampLevel(room.levelOption);
    }
    room.matchesPlayed += 1;

    const initialBoard = generateBoard(room.rows, room.cols, DEFAULT_POKEMON_TYPES);
    room.sharedBoard = cloneBoard(initialBoard);
    room.timeRemaining = room.durationSeconds;
    room.winnerToken = null;
    room.winReason = null;

    for (const p of room.players) {
      p.score = 0;
      p.combo = 0;
      p.maxCombo = 0;
      p.pairsMatched = 0;
      p.lastMatchAt = 0;
      p.hintsLeft = 3;
      p.shufflesLeft = 2;
      p.remainingTiles = room.totalTiles;
      p.board = room.mode === "dual" ? cloneBoard(initialBoard) : undefined;
    }
  }

  private startCountdown(room: RoomState, advanceNextLevel = false) {
    if (room.intervalId) {
      clearInterval(room.intervalId);
      room.intervalId = undefined;
    }

    this.prepareMatchBoards(room, advanceNextLevel);
    room.status = "countdown";
    room.countdownRemaining = COUNTDOWN_SECONDS;
    this.emitRoomSnapshot(room);
    this.broadcastOnlineUsers();

    room.intervalId = setInterval(() => {
      if (room.status === "countdown") {
        room.countdownRemaining -= 1;
        if (room.countdownRemaining <= 0) {
          room.status = "playing";
          this.emitRoomSnapshot(room);
        } else {
          this.io.to(room.roomId).emit("countdown_tick", {
            countdownRemaining: room.countdownRemaining,
          });
        }
      } else if (room.status === "playing") {
        room.timeRemaining -= 1;
        this.io.to(room.roomId).emit("timer_tick", {
          timeRemaining: room.timeRemaining,
        });
        if (room.timeRemaining <= 0) {
          this.finishMatchByTimeout(room);
        }
      }
    }, 1000);
  }

  public tryMatch(socket: Socket, token: string, p1: Point, p2: Point) {
    const room = this.getRoomByToken(token);
    if (!room || room.status !== "playing") return;

    const actor = room.players.find((p) => p.token === token);
    if (!actor) return;

    const targetBoard = room.mode === "dual" ? actor.board! : room.sharedBoard;
    if (!p1 || !p2 || typeof p1.r !== "number" || typeof p2.r !== "number") return;

    const path = findPath(targetBoard, p1, p2);
    if (!path) {
      socket.emit("match_rejected", { p1, p2 });
      return;
    }

    const pokemonId = targetBoard[p1.r][p1.c];
    // Eliminate matched tiles immediately (atomic in single-threaded Node event loop)
    targetBoard[p1.r][p1.c] = 0;
    targetBoard[p2.r][p2.c] = 0;

    // Apply Classic Pikachu level gravity / shifting rule (Levels 1..9)
    applyLevelGravity(targetBoard, room.level);

    // Combo & Score calculation
    const now = Date.now();
    if (actor.lastMatchAt > 0 && now - actor.lastMatchAt <= COMBO_WINDOW_MS) {
      actor.combo = Math.min(actor.combo + 1, 10);
    } else {
      actor.combo = 1;
    }
    actor.lastMatchAt = now;
    actor.maxCombo = Math.max(actor.maxCombo, actor.combo);

    const pointsEarned = 100 + (actor.combo - 1) * 25;
    actor.score += pointsEarned;
    actor.pairsMatched += 1;

    const shuffled = ensurePlayableBoard(targetBoard);
    const remaining = countRemainingTiles(targetBoard);

    if (room.mode === "shared") {
      for (const p of room.players) {
        p.remainingTiles = remaining;
      }

      const publicPlayers = this.toPublicPlayers(room);
      const payload: MatchSuccessPayload = {
        actorToken: actor.token,
        actorName: actor.name,
        actorSeat: actor.seat,
        p1,
        p2,
        pokemonId,
        path,
        pointsEarned,
        combo: actor.combo,
        shuffled,
        level: room.level,
        updatedBoard: room.sharedBoard,
        players: publicPlayers,
      };

      this.io.to(room.roomId).emit("match_success", payload);

      if (remaining === 0) {
        this.finishSharedBoardCleared(room);
      }
    } else {
      // Multi-board racing mode (2..4 players)
      actor.remainingTiles = remaining;
      if (remaining === 0) {
        // Speed clear bonus
        actor.score += 500;
      }

      const publicPlayers = this.toPublicPlayers(room);
      const actorMask =
        room.players.length === 2 ? this.getOccupiedMask(targetBoard) : undefined;

      for (const recipient of room.players) {
        const recSock = this.io.sockets.sockets.get(recipient.socketId);
        if (!recSock) continue;

        const isActor = recipient.token === actor.token;
        const payload: MatchSuccessPayload = {
          actorToken: actor.token,
          actorName: actor.name,
          actorSeat: actor.seat,
          p1,
          p2,
          pokemonId,
          path,
          pointsEarned,
          combo: actor.combo,
          shuffled: isActor ? shuffled : false,
          level: room.level,
          updatedBoard: isActor ? targetBoard : undefined,
          opponentOccupiedMask: !isActor ? actorMask : undefined,
          players: publicPlayers,
        };
        recSock.emit("match_success", payload);
      }

      if (remaining === 0) {
        this.endRoomGame(room, actor.token, "cleared_first");
      }
    }
  }

  public requestHint(socket: Socket, token: string) {
    const room = this.getRoomByToken(token);
    if (!room || room.status !== "playing") return;

    const actor = room.players.find((p) => p.token === token);
    if (!actor || actor.hintsLeft <= 0) {
      socket.emit("action_error", { message: "Bạn đã hết lượt gợi ý!" });
      return;
    }

    const targetBoard = room.mode === "dual" ? actor.board! : room.sharedBoard;
    const hint = findAnyValidPair(targetBoard);
    if (!hint) return;

    actor.hintsLeft -= 1;
    socket.emit("hint_result", {
      p1: hint.p1,
      p2: hint.p2,
      path: hint.path,
      hintsLeft: actor.hintsLeft,
    });
    this.io.to(room.roomId).emit("players_updated", {
      players: this.toPublicPlayers(room),
    });
  }

  public requestManualShuffle(socket: Socket, token: string) {
    const room = this.getRoomByToken(token);
    if (!room || room.status !== "playing") return;

    if (room.mode === "shared") {
      socket.emit("action_error", {
        message: "Chế độ Chung 1 Bảng tự động đảo khi hết nước đi để tránh phá lượt đối thủ.",
      });
      return;
    }

    const actor = room.players.find((p) => p.token === token);
    if (!actor || !actor.board || actor.shufflesLeft <= 0) {
      socket.emit("action_error", { message: "Bạn đã hết lượt đảo bảng!" });
      return;
    }

    shuffleBoardInPlace(actor.board);
    actor.shufflesLeft -= 1;
    actor.score = Math.max(0, actor.score - 50);
    actor.combo = 0;

    socket.emit("manual_shuffle_done", {
      updatedBoard: actor.board,
      shufflesLeft: actor.shufflesLeft,
    });
    this.io.to(room.roomId).emit("players_updated", {
      players: this.toPublicPlayers(room),
    });
  }

  public requestRematch(socket: Socket, token: string, advanceNextLevel = false) {
    const room = this.getRoomByToken(token);
    if (!room || room.status !== "finished") return;

    const actor = room.players.find((p) => p.token === token);
    if (!actor) return;

    actor.ready = true;
    if (advanceNextLevel) {
      room.pendingNextLevel = true;
    }
    this.io.to(room.roomId).emit("players_updated", {
      players: this.toPublicPlayers(room),
    });

    const connectedPlayers = room.players.filter((p) => p.connected);
    if (
      connectedPlayers.length >= 2 &&
      connectedPlayers.every((p) => p.ready)
    ) {
      // Prune any offline players before starting rematch
      for (const p of room.players) {
        if (!p.connected) {
          if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
          this.playerToRoom.delete(p.token);
        }
      }
      room.players = connectedPlayers;
      if (!room.players.some((p) => p.token === room.hostToken)) {
        room.hostToken = room.players[0].token;
      }

      const shouldAdvance = Boolean(room.pendingNextLevel);
      room.pendingNextLevel = false;
      this.startCountdown(room, shouldAdvance);
    }
  }

  private determineRankedWinner(room: RoomState): string | "draw" | null {
    if (room.players.length === 0) return null;
    if (room.players.length === 1) return room.players[0].token;

    const sorted = [...room.players].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.remainingTiles !== b.remainingTiles) {
        return a.remainingTiles - b.remainingTiles;
      }
      if (b.pairsMatched !== a.pairsMatched) {
        return b.pairsMatched - a.pairsMatched;
      }
      return b.maxCombo - a.maxCombo;
    });

    const top1 = sorted[0];
    const top2 = sorted[1];
    if (
      top1.score === top2.score &&
      top1.remainingTiles === top2.remainingTiles &&
      top1.pairsMatched === top2.pairsMatched &&
      top1.maxCombo === top2.maxCombo
    ) {
      return "draw";
    }
    return top1.token;
  }

  private finishSharedBoardCleared(room: RoomState) {
    this.endRoomGame(room, this.determineRankedWinner(room), "board_cleared");
  }

  private finishMatchByTimeout(room: RoomState) {
    this.endRoomGame(room, this.determineRankedWinner(room), "timeout");
  }

  private endRoomGame(
    room: RoomState,
    winnerToken: string | "draw" | null,
    winReason: string
  ) {
    if (room.intervalId) {
      clearInterval(room.intervalId);
      room.intervalId = undefined;
    }

    room.status = "finished";
    room.winnerToken = winnerToken;
    room.winReason = winReason;
    room.pendingNextLevel = false;
    for (const p of room.players) {
      p.ready = false;
      if (winnerToken && winnerToken !== "draw" && p.token === winnerToken) {
        p.wins += 1;
      }
    }

    this.emitRoomSnapshot(room);
    this.io.to(room.roomId).emit("game_over", {
      winnerToken,
      winReason,
      players: this.toPublicPlayers(room),
    });
    this.broadcastOnlineUsers();
  }

  public leaveCurrentRoom(socket: Socket, token: string) {
    const roomId = this.playerToRoom.get(token);
    if (!roomId) return;

    this.playerToRoom.delete(token);
    socket.leave(roomId);

    const room = this.rooms.get(roomId);
    if (!room) return;

    const leavingPlayer = room.players.find((p) => p.token === token);
    if (leavingPlayer?.disconnectTimer) {
      clearTimeout(leavingPlayer.disconnectTimer);
      leavingPlayer.disconnectTimer = undefined;
    }

    if (room.status === "playing" || room.status === "countdown") {
      room.players = room.players.filter((p) => p.token !== token);
      if (room.players.length === 0) {
        this.destroyRoom(roomId);
        this.broadcastOnlineUsers();
        return;
      }
      if (!room.players.some((p) => p.token === room.hostToken)) {
        room.hostToken = room.players[0].token;
      }

      const activeConnected = room.players.filter((p) => p.connected);
      if (activeConnected.length >= 2) {
        // In 3-4 player matches, remaining players continue competing!
        this.io.to(room.roomId).emit("players_updated", {
          players: this.toPublicPlayers(room),
        });
        this.broadcastOnlineUsers();
      } else if (activeConnected.length === 1) {
        this.endRoomGame(room, activeConnected[0].token, "opponent_left");
      } else {
        this.destroyRoom(roomId);
        this.broadcastOnlineUsers();
      }
      return;
    }

    room.players = room.players.filter((p) => p.token !== token);
    if (room.players.length === 0) {
      this.destroyRoom(roomId);
      this.broadcastOnlineUsers();
      return;
    }

    // Transfer host to remaining player if host left while waiting/finished
    if (!room.players.some((p) => p.token === room.hostToken)) {
      room.hostToken = room.players[0].token;
      if (room.status === "waiting") {
        room.players[0].ready = true;
      }
    }
    this.emitRoomSnapshot(room);
    this.broadcastOnlineUsers();
  }

  public handleDisconnect(socket: Socket) {
    const token = this.socketToToken.get(socket.id);
    this.socketToToken.delete(socket.id);
    this.socketLastSeen.delete(socket.id);
    if (!token) return;

    const currentUser = this.onlineUsers.get(token);
    if (currentUser) {
      currentUser.socketIds.delete(socket.id);
      this.getLiveSocketsForToken(token);
    }

    // Only remove from matchmaking queue if user has no remaining open tabs
    if (!this.onlineUsers.has(token)) {
      this.removeFromQueues(token);
    }

    const roomId = this.playerToRoom.get(token);
    if (!roomId) {
      this.broadcastOnlineUsers();
      return;
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      this.broadcastOnlineUsers();
      return;
    }

    const player = room.players.find((p) => p.token === token);
    if (!player || player.socketId !== socket.id) {
      this.broadcastOnlineUsers();
      return;
    }

    player.connected = false;
    this.broadcastOnlineUsers();
    this.io.to(room.roomId).emit("opponent_connection", {
      token: player.token,
      connected: false,
      graceSeconds: RECONNECT_GRACE_MS / 1000,
    });

    player.disconnectTimer = setTimeout(() => {
      const activeRoom = this.rooms.get(roomId);
      if (!activeRoom) return;
      const stillDisconnected = activeRoom.players.find(
        (p) => p.token === token && !p.connected
      );
      if (!stillDisconnected) return;

      this.playerToRoom.delete(token);

      if (activeRoom.status === "playing" || activeRoom.status === "countdown") {
        activeRoom.players = activeRoom.players.filter((p) => p.token !== token);
        if (activeRoom.players.length === 0) {
          this.destroyRoom(roomId);
          return;
        }
        if (!activeRoom.players.some((p) => p.token === activeRoom.hostToken)) {
          activeRoom.hostToken = activeRoom.players[0].token;
        }
        const activeConnected = activeRoom.players.filter((p) => p.connected);
        if (activeConnected.length >= 2) {
          this.io.to(activeRoom.roomId).emit("players_updated", {
            players: this.toPublicPlayers(activeRoom),
          });
          this.broadcastOnlineUsers();
        } else if (activeConnected.length === 1) {
          this.endRoomGame(
            activeRoom,
            activeConnected[0].token,
            "opponent_disconnected"
          );
        } else {
          this.destroyRoom(roomId);
        }
      } else {
        activeRoom.players = activeRoom.players.filter((p) => p.token !== token);
        if (activeRoom.players.length === 0) {
          this.destroyRoom(roomId);
        } else {
          if (!activeRoom.players.some((p) => p.token === activeRoom.hostToken)) {
            activeRoom.hostToken = activeRoom.players[0].token;
            if (activeRoom.status === "waiting") {
              activeRoom.players[0].ready = true;
            }
          }
          this.emitRoomSnapshot(activeRoom);
        }
      }
    }, RECONNECT_GRACE_MS);
  }

  private destroyRoom(roomId: string) {
    const room = this.rooms.get(roomId);
    if (room?.intervalId) {
      clearInterval(room.intervalId);
    }
    if (room) {
      for (const p of room.players) {
        if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
        if (this.playerToRoom.get(p.token) === roomId) {
          this.playerToRoom.delete(p.token);
        }
      }
    }
    this.rooms.delete(roomId);
  }

  private getRoomByToken(token: string): RoomState | undefined {
    const roomId = this.playerToRoom.get(token);
    return roomId ? this.rooms.get(roomId) : undefined;
  }

  public relayVoiceSignal(
    fromToken: string,
    targetToken: string,
    event: "voice_offer" | "voice_answer" | "voice_ice_candidate",
    payload: Record<string, unknown>
  ) {
    const room = this.getRoomByToken(fromToken);
    if (!room) return;
    if (this.playerToRoom.get(targetToken) !== room.roomId) return;

    const targetPlayer = room.players.find((p) => p.token === targetToken);
    if (!targetPlayer || !targetPlayer.connected) return;

    this.io.to(targetPlayer.socketId).emit(event, {
      fromToken,
      ...payload,
    });
  }

  private chatCooldowns = new Map<string, number>();

  public sendRoomChat(fromToken: string, rawMessage: string) {
    const room = this.getRoomByToken(fromToken);
    if (!room) return;

    const sender = room.players.find((p) => p.token === fromToken);
    if (!sender) return;

    const message = String(rawMessage ?? "").trim().slice(0, 200);
    if (!message) return;

    const now = Date.now();
    const lastSent = this.chatCooldowns.get(fromToken) ?? 0;
    if (now - lastSent < 800) return;
    this.chatCooldowns.set(fromToken, now);

    // Stateless relay: emit directly to room without storing messages in server memory
    this.io.to(room.roomId).emit("room_chat", {
      id: `${now}_${Math.random().toString(36).slice(2, 7)}`,
      senderToken: sender.token,
      senderName: sender.name,
      seat: sender.seat,
      message,
      timestamp: now,
    });
  }

  public broadcastVoiceState(fromToken: string, micEnabled: boolean) {
    const room = this.getRoomByToken(fromToken);
    if (!room) return;

    this.io.to(room.roomId).emit("voice_peer_state", {
      token: fromToken,
      micEnabled: Boolean(micEnabled),
    });
  }

  public broadcastVoiceReady(fromToken: string) {
    const room = this.getRoomByToken(fromToken);
    if (!room) return;

    const sender = room.players.find((p) => p.token === fromToken);
    if (!sender) return;

    for (const p of room.players) {
      if (p.token !== fromToken && p.connected) {
        this.io.to(p.socketId).emit("voice_peer_ready", {
          fromToken,
        });
      }
    }
  }
}
