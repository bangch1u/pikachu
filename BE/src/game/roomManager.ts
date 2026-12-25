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
  OnlineUserStatus,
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
  private queues: Record<GameMode, QueueEntry[]> = {
    shared: [],
    dual: [],
  };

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
      queueShared: this.queues.shared.length,
      queueDual: this.queues.dual.length,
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
        this.queues.shared.some((q) => q.token === token) ||
        this.queues.dual.some((q) => q.token === token)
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

    const opponentOccupiedMask =
      room.mode === "dual" && opponent?.board
        ? this.getOccupiedMask(opponent.board)
        : undefined;

    return {
      roomId: room.roomId,
      isPrivate: room.isPrivate,
      hostToken: room.hostToken,
      mode: room.mode,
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
    seat: 1 | 2,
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
    this.queues.shared = this.queues.shared.filter((q) => q.token !== token);
    this.queues.dual = this.queues.dual.filter((q) => q.token !== token);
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

    for (const mode of ["shared", "dual"] as GameMode[]) {
      for (const q of this.queues[mode]) {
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
    preferredLevelOption?: number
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
        preferredLevelOption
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

    if (room.players.length >= 2) {
      socket.emit("action_error", {
        message: "Phòng hiện tại đã đủ 2 người chơi!",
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
    rawLevelOption?: number
  ) {
    this.leaveCurrentRoom(socket, token);
    this.removeFromQueues(token);
    this.socketToToken.set(socket.id, token);

    const roomId = this.generateRoomCode();
    const rows = DEFAULT_ROWS;
    const cols = DEFAULT_COLS;
    const totalTiles = rows * cols;
    const emptyBoard = Array.from({ length: rows + 2 }, () => Array(cols + 2).fill(0));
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

    if (room.players.length >= 2) {
      socket.emit("action_error", { message: "Phòng đã đủ 2 người chơi." });
      return;
    }

    this.leaveCurrentRoom(socket, token);
    this.removeFromQueues(token);
    this.socketToToken.set(socket.id, token);

    const seat: 1 | 2 = room.players[0]?.seat === 1 ? 2 : 1;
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

    if (room.players.length === 2 && room.players.every((p) => p.ready)) {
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
      socket.emit("action_error", { message: "Cần đủ 2 người chơi để bắt đầu trận đấu." });
      return;
    }

    for (const p of room.players) p.ready = true;
    this.startCountdown(room);
  }

  public findMatch(
    socket: Socket,
    token: string,
    name: string,
    mode: GameMode,
    rawLevelOption?: number
  ) {
    const targetMode: GameMode = mode === "dual" ? "dual" : "shared";
    const levelOption = this.sanitizeLevelOption(rawLevelOption);
    this.leaveCurrentRoom(socket, token);
    this.removeFromQueues(token);
    this.socketToToken.set(socket.id, token);

    const queue = this.queues[targetMode];
    // Prune disconnected sockets in queue
    while (queue.length > 0) {
      const candidate = queue[0];
      const candidateSock = this.io.sockets.sockets.get(candidate.socketId);
      if (!candidateSock || candidate.token === token) {
        queue.shift();
        continue;
      }

      // Match found! Resolve level preference fairly between both players
      queue.shift();
      let resolvedOption = 0;
      if (candidate.levelOption === levelOption) {
        resolvedOption = levelOption;
      } else if (candidate.levelOption !== 0 && levelOption !== 0) {
        resolvedOption =
          Math.random() < 0.5 ? candidate.levelOption : levelOption;
      } else {
        resolvedOption =
          candidate.levelOption !== 0 ? candidate.levelOption : levelOption;
      }

      this.createMatchedRoom(
        { token: candidate.token, socket: candidateSock, name: candidate.name },
        { token, socket, name },
        targetMode,
        resolvedOption
      );
      return;
    }

    const cleanName = this.upsertOnlineUser(token, socket.id, name);
    queue.push({
      token,
      socketId: socket.id,
      name: cleanName,
      levelOption,
    });
    socket.emit("matchmaking_status", { searching: true, mode: targetMode });
    this.broadcastOnlineUsers();
  }

  public cancelFindMatch(socket: Socket, token: string) {
    this.removeFromQueues(token);
    socket.emit("matchmaking_status", { searching: false, mode: null });
    this.broadcastOnlineUsers();
  }

  private createMatchedRoom(
    p1Info: { token: string; socket: Socket; name: string },
    p2Info: { token: string; socket: Socket; name: string },
    mode: GameMode,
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

    const p1 = this.createFreshPlayer(
      p1Info.token,
      p1Info.socket.id,
      p1Info.name,
      1,
      true,
      totalTiles
    );
    const p2 = this.createFreshPlayer(
      p2Info.token,
      p2Info.socket.id,
      p2Info.name,
      2,
      true,
      totalTiles
    );

    const room: RoomState = {
      roomId,
      isPrivate: false,
      hostToken: p1.token,
      mode,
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
      players: [p1, p2],
      winnerToken: null,
      winReason: null,
      createdAt: Date.now(),
    };

    this.rooms.set(roomId, room);
    this.playerToRoom.set(p1.token, roomId);
    this.playerToRoom.set(p2.token, roomId);

    p1Info.socket.join(roomId);
    p2Info.socket.join(roomId);

    p1Info.socket.emit("matchmaking_status", { searching: false, mode: null });
    p2Info.socket.emit("matchmaking_status", { searching: false, mode: null });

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
      // Dual racing boards mode
      actor.remainingTiles = remaining;
      if (remaining === 0) {
        // Speed clear bonus
        actor.score += 500;
      }

      const publicPlayers = this.toPublicPlayers(room);
      const actorMask = this.getOccupiedMask(targetBoard);

      for (const recipient of room.players) {
        const recSock = this.io.sockets.sockets.get(recipient.socketId);
        if (!recSock) continue;

        const isActor = recipient.token === actor.token;
        const payload: MatchSuccessPayload = {
          actorToken: actor.token,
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

    if (room.players.length === 2 && room.players.every((p) => p.ready && p.connected)) {
      const shouldAdvance = Boolean(room.pendingNextLevel);
      room.pendingNextLevel = false;
      this.startCountdown(room, shouldAdvance);
    }
  }

  private finishSharedBoardCleared(room: RoomState) {
    const [p1, p2] = room.players;
    if (!p1 || !p2) {
      this.endRoomGame(room, p1?.token ?? null, "board_cleared");
      return;
    }
    if (p1.score > p2.score) {
      this.endRoomGame(room, p1.token, "board_cleared");
    } else if (p2.score > p1.score) {
      this.endRoomGame(room, p2.token, "board_cleared");
    } else if (p1.pairsMatched !== p2.pairsMatched) {
      this.endRoomGame(
        room,
        p1.pairsMatched > p2.pairsMatched ? p1.token : p2.token,
        "board_cleared"
      );
    } else {
      this.endRoomGame(room, "draw", "board_cleared");
    }
  }

  private finishMatchByTimeout(room: RoomState) {
    const [p1, p2] = room.players;
    if (!p1 || !p2) {
      this.endRoomGame(room, p1?.token ?? null, "timeout");
      return;
    }

    if (p1.score !== p2.score) {
      this.endRoomGame(room, p1.score > p2.score ? p1.token : p2.token, "timeout");
    } else if (p1.remainingTiles !== p2.remainingTiles) {
      this.endRoomGame(
        room,
        p1.remainingTiles < p2.remainingTiles ? p1.token : p2.token,
        "timeout"
      );
    } else if (p1.maxCombo !== p2.maxCombo) {
      this.endRoomGame(room, p1.maxCombo > p2.maxCombo ? p1.token : p2.token, "timeout");
    } else {
      this.endRoomGame(room, "draw", "timeout");
    }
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
      const survivor = room.players.find((p) => p.token !== token);
      room.players = room.players.filter((p) => p.token !== token);
      if (survivor) {
        this.endRoomGame(room, survivor.token, "opponent_left");
      } else {
        this.destroyRoom(roomId);
      }
      return;
    }

    room.players = room.players.filter((p) => p.token !== token);
    if (room.players.length === 0) {
      this.destroyRoom(roomId);
      this.broadcastOnlineUsers();
      return;
    }

    // Transfer host to remaining player if waiting/finished
    room.hostToken = room.players[0].token;
    room.players[0].seat = 1;
    if (room.status === "waiting") {
      room.players[0].ready = true;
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
        const opponent = activeRoom.players.find((p) => p.token !== token && p.connected);
        if (opponent) {
          this.endRoomGame(activeRoom, opponent.token, "opponent_disconnected");
        } else {
          this.destroyRoom(roomId);
        }
      } else {
        activeRoom.players = activeRoom.players.filter((p) => p.token !== token);
        if (activeRoom.players.length === 0) {
          this.destroyRoom(roomId);
        } else {
          activeRoom.hostToken = activeRoom.players[0].token;
          activeRoom.players[0].seat = 1;
          activeRoom.players[0].ready = true;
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
}
