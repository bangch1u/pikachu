import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import http from "http";
import { Server } from "socket.io";
import { Point } from "./engine/pikachu";
import { RoomManager } from "./game/roomManager";
import { GameMode } from "./game/types";

dotenv.config();

const PORT = Number(process.env.PORT || 4000);
const rawOrigins = process.env.FRONTEND_URL || "*";
const allowedOrigins =
  rawOrigins.trim() === "*"
    ? "*"
    : rawOrigins
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean);

const app = express();
app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST"],
  })
);
app.use(express.json());

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
  },
  pingInterval: 8000,
  pingTimeout: 6000,
});

const roomManager = new RoomManager(io);

app.get("/", (_req, res) => {
  res.json({
    service: "Pikachu 1v1 Online Backend",
    status: "ok",
    stats: roomManager.getStats(),
    timestamp: new Date().toISOString(),
  });
});

app.get("/health", (_req, res) => {
  res.status(200).json({
    ok: true,
    uptime: Math.round(process.uptime()),
    ...roomManager.getStats(),
  });
});

io.on("connection", (socket) => {
  socket.on(
    "register_session",
    (payload: { token: string; name?: string; isBot?: boolean }) => {
      if (!payload?.token || payload.isBot) return;
      roomManager.registerSession(socket, payload.token, payload.name);
    }
  );

  socket.on("presence_ping", (payload: { token: string }) => {
    if (!payload?.token) return;
    roomManager.recordHeartbeat(socket, payload.token);
  });

  socket.on("client_closing", (payload?: { token?: string }) => {
    roomManager.handleClientClosing(socket, payload?.token);
  });

  socket.on(
    "update_name",
    (payload: { token: string; name: string }) => {
      if (!payload?.token) return;
      roomManager.updatePlayerName(socket, payload.token, payload.name);
    }
  );

  socket.on(
    "invite_player",
    (payload: {
      token: string;
      name: string;
      targetToken: string;
      mode?: GameMode;
      levelOption?: number;
      maxPlayers?: number;
    }) => {
      if (!payload?.token || !payload?.targetToken) return;
      roomManager.invitePlayer(
        socket,
        payload.token,
        payload.name,
        payload.targetToken,
        payload.mode,
        payload.levelOption,
        payload.maxPlayers
      );
    }
  );

  socket.on(
    "decline_invite",
    (payload: { token: string; fromToken: string }) => {
      if (!payload?.token || !payload?.fromToken) return;
      roomManager.declineInvite(socket, payload.fromToken, payload.token);
    }
  );

  socket.on(
    "create_room",
    (payload: {
      token: string;
      name: string;
      mode: GameMode;
      levelOption?: number;
      maxPlayers?: number;
    }) => {
      if (!payload?.token) return;
      roomManager.createPrivateRoom(
        socket,
        payload.token,
        payload.name,
        payload.mode,
        payload.levelOption,
        payload.maxPlayers
      );
    }
  );

  socket.on(
    "join_room",
    (payload: { token: string; name: string; roomId: string }) => {
      if (!payload?.token) return;
      roomManager.joinPrivateRoom(
        socket,
        payload.token,
        payload.name,
        payload.roomId
      );
    }
  );

  socket.on(
    "set_room_mode",
    (payload: { token: string; mode: GameMode }) => {
      if (!payload?.token) return;
      roomManager.setRoomMode(socket, payload.token, payload.mode);
    }
  );

  socket.on(
    "set_room_max_players",
    (payload: { token: string; maxPlayers: number }) => {
      if (!payload?.token) return;
      roomManager.setRoomMaxPlayers(socket, payload.token, payload.maxPlayers);
    }
  );

  socket.on(
    "set_room_level",
    (payload: { token: string; levelOption: number }) => {
      if (!payload?.token) return;
      roomManager.setRoomLevel(socket, payload.token, payload.levelOption);
    }
  );

  socket.on("toggle_ready", (payload: { token: string }) => {
    if (!payload?.token) return;
    roomManager.toggleReady(socket, payload.token);
  });

  socket.on("start_game", (payload: { token: string }) => {
    if (!payload?.token) return;
    roomManager.hostStartGame(socket, payload.token);
  });

  socket.on(
    "find_match",
    (payload: {
      token: string;
      name: string;
      mode: GameMode;
      levelOption?: number;
      maxPlayers?: number;
    }) => {
      if (!payload?.token) return;
      roomManager.findMatch(
        socket,
        payload.token,
        payload.name,
        payload.mode,
        payload.levelOption,
        payload.maxPlayers
      );
    }
  );

  socket.on("cancel_find_match", (payload: { token: string }) => {
    if (!payload?.token) return;
    roomManager.cancelFindMatch(socket, payload.token);
  });

  socket.on(
    "try_match",
    (payload: { token: string; p1: Point; p2: Point }) => {
      if (!payload?.token) return;
      roomManager.tryMatch(socket, payload.token, payload.p1, payload.p2);
    }
  );

  socket.on("request_hint", (payload: { token: string }) => {
    if (!payload?.token) return;
    roomManager.requestHint(socket, payload.token);
  });

  socket.on("request_shuffle", (payload: { token: string }) => {
    if (!payload?.token) return;
    roomManager.requestManualShuffle(socket, payload.token);
  });

  socket.on(
    "request_rematch",
    (payload: { token: string; nextLevel?: boolean }) => {
      if (!payload?.token) return;
      roomManager.requestRematch(socket, payload.token, Boolean(payload.nextLevel));
    }
  );

  socket.on("leave_room", (payload: { token: string }) => {
    if (!payload?.token) return;
    roomManager.leaveCurrentRoom(socket, payload.token);
  });

  socket.on(
    "voice_offer",
    (payload: {
      token: string;
      targetToken: string;
      sdp: unknown;
      offerId?: string;
    }) => {
      if (!payload?.token || !payload?.targetToken || !payload?.sdp) return;
      roomManager.relayVoiceSignal(
        payload.token,
        payload.targetToken,
        "voice_offer",
        { sdp: payload.sdp, offerId: payload.offerId }
      );
    }
  );

  socket.on(
    "voice_answer",
    (payload: {
      token: string;
      targetToken: string;
      sdp: unknown;
      offerId?: string;
    }) => {
      if (!payload?.token || !payload?.targetToken || !payload?.sdp) return;
      roomManager.relayVoiceSignal(
        payload.token,
        payload.targetToken,
        "voice_answer",
        { sdp: payload.sdp, offerId: payload.offerId }
      );
    }
  );

  socket.on(
    "voice_ice_candidate",
    (payload: {
      token: string;
      targetToken: string;
      candidate: unknown;
      offerId?: string;
    }) => {
      if (!payload?.token || !payload?.targetToken || !payload?.candidate) return;
      roomManager.relayVoiceSignal(
        payload.token,
        payload.targetToken,
        "voice_ice_candidate",
        { candidate: payload.candidate, offerId: payload.offerId }
      );
    }
  );

  socket.on(
    "voice_state",
    (payload: { token: string; micEnabled: boolean }) => {
      if (!payload?.token) return;
      roomManager.broadcastVoiceState(payload.token, payload.micEnabled);
    }
  );

  socket.on("voice_ready", (payload: { token: string }) => {
    if (!payload?.token) return;
    roomManager.broadcastVoiceReady(payload.token);
  });

  socket.on(
    "room_chat",
    (payload: { token: string; message: string }) => {
      if (!payload?.token || typeof payload?.message !== "string") return;
      roomManager.sendRoomChat(payload.token, payload.message);
    }
  );

  socket.on("disconnect", () => {
    roomManager.handleDisconnect(socket);
  });
});

httpServer.listen(PORT, () => {
  console.log(`[Pikachu BE] Server listening on http://localhost:${PORT}`);
});
