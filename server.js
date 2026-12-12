const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

const PORT = process.env.PORT || 3000;
const INVITE_CODE = "584236815616";
const REGISTER_URL = `https://www.tashanwin8.com/#/register?invitationCode=${INVITE_CODE}`;
const ADMIN_PIN = process.env.ADMIN_PIN || "2026";

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Internal memory buffers for multi-timeframe trend analysis
const memory = {
  round10: [], // last 10 rounds
  hour1: [],   // 1H timeframe trend buffer
  min1: []     // 1M timeframe trend buffer
};

const COLORS = ["GREEN", "RED", "VIOLET"];

function numberToColor(num) {
  if (num === 0 || num === 5) return "VIOLET";
  return num % 2 === 0 ? "RED" : "GREEN";
}

function seedInitialMemory() {
  memory.round10 = [2, 7, 4, 9, 0, 6, 3, 8, 5, 1];
  memory.hour1 = [6, 2, 8, 4, 7, 1, 9, 3, 5, 6, 2, 8];
  memory.min1 = [1, 4, 7, 2, 9, 6, 3, 8, 0, 5, 2, 7];
}
seedInitialMemory();

let state = {
  periodNumber: 2026121201,
  secondsLeft: 30,
  roundDuration: 30,
  inviteCode: INVITE_CODE,
  registerUrl: REGISTER_URL,
  hudVisible: true,
  // Admin override mode: "AUTO" | "GREEN" | "RED" | "VIOLET"
  overrideMode: "AUTO",
  weights: {
    round10: 0.45,
    hour1: 0.30,
    min1: 0.25
  },
  latestPrediction: null,
  lastSettledOutcome: null
};

function analyzeTimeframe(arr) {
  if (!arr.length) {
    return { color: "GREEN", number: 7, score: 50 };
  }
  const scores = { GREEN: 0, RED: 0, VIOLET: 0 };
  const numFreq = Array(10).fill(0);

  arr.forEach((n, idx) => {
    const recencyWeight = (idx + 1) / arr.length;
    const c = numberToColor(n);
    scores[c] += recencyWeight;
    numFreq[n] += recencyWeight;
  });

  // Frequency gap / mean-reversion adjustment
  const sortedColors = Object.entries(scores).sort((a, b) => a[1] - b[1]);
  const pickedColor = sortedColors[0][0];

  let candidateNums = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter(
    (n) => numberToColor(n) === pickedColor
  );
  candidateNums.sort((a, b) => numFreq[a] - numFreq[b]);
  const pickedNumber = candidateNums[0] ?? 7;

  const total = scores.GREEN + scores.RED + scores.VIOLET || 1;
  const maxScore = Math.max(scores.GREEN, scores.RED, scores.VIOLET);
  const confidence = Math.min(96, Math.max(62, Math.round((maxScore / total) * 145)));

  return { color: pickedColor, number: pickedNumber, confidence };
}

function computeMultiTimeframePrediction() {
  const tf10 = analyzeTimeframe(memory.round10);
  const tf1H = analyzeTimeframe(memory.hour1);
  const tf1M = analyzeTimeframe(memory.min1);

  if (state.overrideMode !== "AUTO") {
    const forcedColor = state.overrideMode;
    const forcedNumPool = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter(
      (n) => numberToColor(n) === forcedColor
    );
    const forcedNum = forcedNumPool[state.periodNumber % forcedNumPool.length];
    return {
      period: state.periodNumber,
      color: forcedColor,
      number: forcedNum,
      confidence: 95,
      mode: "ADMIN_OVERRIDE",
      timeframes: {
        round10: tf10,
        hour1: tf1H,
        min1: tf1M
      }
    };
  }

  const weighted = { GREEN: 0, RED: 0, VIOLET: 0 };
  weighted[tf10.color] += state.weights.round10 * (tf10.confidence || 75);
  weighted[tf1H.color] += state.weights.hour1 * (tf1H.confidence || 75);
  weighted[tf1M.color] += state.weights.min1 * (tf1M.confidence || 75);

  const finalColor = Object.entries(weighted).sort((a, b) => b[1] - a[1])[0][0];
  const colorMap = {
    round10: tf10,
    hour1: tf1H,
    min1: tf1M
  };

  const matchingTf =
    [tf10, tf1H, tf1M].find((t) => t.color === finalColor) || tf10;

  const avgConfidence = Math.min(
    95,
    Math.max(
      68,
      Math.round(
        tf10.confidence * state.weights.round10 +
          tf1H.confidence * state.weights.hour1 +
          tf1M.confidence * state.weights.min1
      )
    )
  );

  return {
    period: state.periodNumber,
    color: finalColor,
    number: matchingTf.number,
    confidence: avgConfidence,
    mode: "MULTI_TF_AI",
    timeframes: colorMap
  };
}

function pushOutcomeToMemory(num) {
  memory.round10.push(num);
  if (memory.round10.length > 10) memory.round10.shift();

  memory.min1.push(num);
  if (memory.min1.length > 20) memory.min1.shift();

  if (state.periodNumber % 3 === 0) {
    memory.hour1.push(num);
    if (memory.hour1.length > 24) memory.hour1.shift();
  }
}

function settleRoundAndAdvance() {
  const pred = state.latestPrediction || computeMultiTimeframePrediction();
  const actualNum =
    state.overrideMode !== "AUTO"
      ? pred.number
      : (pred.number + (state.periodNumber % 2 === 0 ? 0 : 2)) % 10;
  const actualColor = numberToColor(actualNum);

  state.lastSettledOutcome = {
    period: state.periodNumber,
    predictedColor: pred.color,
    predictedNumber: pred.number,
    actualColor,
    actualNumber: actualNum,
    hit: pred.color === actualColor
  };

  pushOutcomeToMemory(actualNum);
  state.periodNumber += 1;
  state.secondsLeft = state.roundDuration;
  state.latestPrediction = computeMultiTimeframePrediction();
}

state.latestPrediction = computeMultiTimeframePrediction();

setInterval(() => {
  if (state.secondsLeft > 1) {
    state.secondsLeft -= 1;
  } else {
    settleRoundAndAdvance();
  }

  io.emit("hud:update", {
    period: state.periodNumber,
    secondsLeft: state.secondsLeft,
    hudVisible: state.hudVisible,
    inviteCode: state.inviteCode,
    registerUrl: state.registerUrl,
    prediction: state.latestPrediction,
    lastSettledOutcome: state.lastSettledOutcome,
    memoryCounts: {
      round10: memory.round10.length,
      hour1: memory.hour1.length,
      min1: memory.min1.length
    }
  });
}, 1000);

// REST endpoints for Admin & Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "signal-hud", period: state.periodNumber });
});

app.post("/api/admin/login", (req, res) => {
  const { pin } = req.body || {};
  if (String(pin) === String(ADMIN_PIN)) {
    return res.json({ authorized: true });
  }
  return res.status(401).json({ authorized: false, message: "Invalid Admin PIN" });
});

io.on("connection", (socket) => {
  socket.emit("hud:update", {
    period: state.periodNumber,
    secondsLeft: state.secondsLeft,
    hudVisible: state.hudVisible,
    inviteCode: state.inviteCode,
    registerUrl: state.registerUrl,
    prediction: state.latestPrediction,
    lastSettledOutcome: state.lastSettledOutcome,
    memoryCounts: {
      round10: memory.round10.length,
      hour1: memory.hour1.length,
      min1: memory.min1.length
    }
  });

  socket.on("admin:setOverride", ({ pin, mode }) => {
    if (String(pin) !== String(ADMIN_PIN)) return;
    if (["AUTO", "GREEN", "RED", "VIOLET"].includes(mode)) {
      state.overrideMode = mode;
      state.latestPrediction = computeMultiTimeframePrediction();
      io.emit("hud:overrideChanged", { overrideMode: state.overrideMode });
    }
  });

  socket.on("admin:setHudVisible", ({ pin, visible }) => {
    if (String(pin) !== String(ADMIN_PIN)) return;
    state.hudVisible = Boolean(visible);
    io.emit("hud:visibilityChanged", { hudVisible: state.hudVisible });
  });

  socket.on("admin:recalculate", ({ pin }) => {
    if (String(pin) !== String(ADMIN_PIN)) return;
    state.latestPrediction = computeMultiTimeframePrediction();
    io.emit("hud:update", {
      period: state.periodNumber,
      secondsLeft: state.secondsLeft,
      hudVisible: state.hudVisible,
      inviteCode: state.inviteCode,
      registerUrl: state.registerUrl,
      prediction: state.latestPrediction,
      lastSettledOutcome: state.lastSettledOutcome,
      memoryCounts: {
        round10: memory.round10.length,
        hour1: memory.hour1.length,
        min1: memory.min1.length
      }
    });
  });

  socket.on("admin:resetMemory", ({ pin }) => {
    if (String(pin) !== String(ADMIN_PIN)) return;
    seedInitialMemory();
    state.overrideMode = "AUTO";
    state.latestPrediction = computeMultiTimeframePrediction();
  });
});

server.listen(PORT, () => {
  console.log(`SIGNAL HUD Server running on port ${PORT}`);
});
