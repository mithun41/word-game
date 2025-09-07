const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const axios = require("axios");

const app = express();
app.use(cors());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
});

let roomCounter = 1;
let rooms = {};

// Structure validation
function checkStructure(word, room) {
  word = word.toLowerCase();
  if (word.length < 4) return false;

  // duplicate check
  if (room.wordHistory.includes(word)) return false;

  // last letter check
  if (room.wordHistory.length > 0) {
    let lastChar = room.wordHistory[room.wordHistory.length - 1].slice(-1);
    if (word[0] !== lastChar) return false;
  }
  return true;
}

// DictionaryAPI validation
async function validateWord(word) {
  try {
    const res = await axios.get(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${word}`
    );
    return res.data && res.data.length > 0;
  } catch {
    return false;
  }
}

io.on("connection", (socket) => {
  console.log("🔌 User connected:", socket.id);

  // Join game
  socket.on("join_game", ({ player, name }, cb) => {
    let assignedRoom = null;
    for (const [id, room] of Object.entries(rooms)) {
      if (!room.players.player1 || !room.players.player2) {
        assignedRoom = id;
        break;
      }
    }

    if (!assignedRoom) {
      assignedRoom = "room" + roomCounter++;
      rooms[assignedRoom] = {
        players: { player1: null, player2: null },
        names: { player1: "Player 1", player2: "Player 2" },
        scores: { player1: 0, player2: 0 },
        wordHistory: [],
        turn: null,
        started: false,
      };
    }

    const room = rooms[assignedRoom];
    if (!room.players[player]) {
      room.players[player] = socket.id;
      room.names[player] = name || player;
      socket.join(assignedRoom);
      cb({ ok: true, roomId: assignedRoom });
      io.to(assignedRoom).emit("update", room);
    } else cb({ ok: false, message: "Slot already taken" });
  });

  // Start game
  socket.on("start_game", ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;
    if (room.players.player1 && room.players.player2) {
      room.started = true;
      room.turn = "player1";
      io.to(roomId).emit("update", room);
    }
  });

  // Submit word
  socket.on("submit_word", async ({ roomId, player, word }) => {
    const room = rooms[roomId];
    if (!room || !room.started) return;
    if (room.turn !== player) return;

    word = word.trim().toLowerCase();

    let isValid = false;

    // structure + dictionary validate
    if (checkStructure(word, room)) {
      const validInDict = await validateWord(word);
      if (validInDict) isValid = true;
    }

    if (isValid) {
      room.wordHistory.push(word);
      room.scores[player] += 1;
      // only change turn if valid
      room.turn = player === "player1" ? "player2" : "player1";
    } else {
      // invalid → minus score but SAME player will retry
      room.scores[player] -= 1;
    }

    io.to(roomId).emit("update", room);
  });

  // End game
  socket.on("end_game", ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;

    room.started = false;
    room.turn = null;

    let winner = null;
    if (room.scores.player1 > room.scores.player2) winner = room.names.player1;
    else if (room.scores.player2 > room.scores.player1)
      winner = room.names.player2;

    io.to(roomId).emit("game_ended", { room, winner });
  });

  // Reset
  socket.on("reset_game", ({ roomId }) => {
    const room = rooms[roomId];
    if (!room) return;
    room.wordHistory = [];
    room.scores = { player1: 0, player2: 0 };
    room.turn = null;
    room.started = false;
    io.to(roomId).emit("update", room);
  });

  socket.on("disconnect", () => {
    for (const [roomId, room] of Object.entries(rooms)) {
      if (room.players.player1 === socket.id) room.players.player1 = null;
      if (room.players.player2 === socket.id) room.players.player2 = null;
      io.to(roomId).emit("update", room);
    }
    console.log("❌ User disconnected:", socket.id);
  });
});

const PORT = process.env.PORT || 5000;
app.get("/", (req, res) => res.send("Shiritori Server Running ✅"));
server.listen(PORT, () => console.log("🚀 Server running on port", PORT));
