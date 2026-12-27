require("dotenv").config();
const http = require("http");
const mineflayer = require("mineflayer");

// Render Web Service port check pass করার জন্য minimal HTTP server
const port = Number(process.env.PORT || 10000);
http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("OK");
  })
  .listen(port, () => {
    console.log(`[HTTP] Listening on port ${port}`);
  });

const config = {
  host: process.env.MC_HOST || "demonmc.mcsh.io",
  port: Number(process.env.MC_PORT || 25565),
  version: process.env.MC_VERSION || "1.21.11",
  username: process.env.MC_USERNAME || "DEMON",
  password: process.env.AUTH_PASSWORD || "demon123",
  baseDelay: Number(process.env.RECONNECT_DELAY_MS || 15000),
  maxDelay: Number(process.env.MAX_RECONNECT_DELAY_MS || 120000),
};

if (!config.host || !config.password) {
  console.error("MC_HOST and AUTH_PASSWORD must be set.");
  process.exit(1);
}

let bot = null;
let reconnectTimer = null;
let attempt = 0;
let authDone = false;
let isShuttingDown = false;

function scheduleReconnect(reason) {
  if (isShuttingDown || reconnectTimer) return;

  attempt += 1;
  const delay = Math.min(config.baseDelay * 2 ** (attempt - 1), config.maxDelay);
  console.log(
    `[RECONNECT] ${reason} — reconnecting in ${Math.round(delay / 1000)}s (attempt #${attempt})`
  );

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startBot();
  }, delay);
}

function handleAuthMessage(rawText) {
  if (authDone) return;
  const msg = rawText.toLowerCase();

  const needsRegister =
    msg.includes("/register") ||
    msg.includes("register your account") ||
    msg.includes("রেজিস্টার");

  const needsLogin =
    msg.includes("/login") ||
    msg.includes("login to your account") ||
    msg.includes("লগইন");

  if (needsRegister) {
    console.log("[AUTH] Sending /register...");
    bot.chat(`/register ${config.password} ${config.password}`);
    authDone = true;
  } else if (needsLogin) {
    console.log("[AUTH] Sending /login...");
    bot.chat(`/login ${config.password}`);
    authDone = true;
  }
}

function startBot() {
  authDone = false;

  bot = mineflayer.createBot({
    host: config.host,
    port: config.port,
    username: config.username,
    version: config.version || false,
    auth: "offline",
  });

  bot.once("login", () => {
    attempt = 0;
    console.log(`[BOT] ${config.username} joined the server.`);
  });

  bot.on("message", (jsonMsg) => {
    const text = jsonMsg.toString().trim();
    if (!text) return;
    console.log(`[CHAT] ${text}`);
    handleAuthMessage(text);
  });

  bot.on("spawn", () => {
    console.log("[BOT] Spawned and staying idle.");
    bot.clearControlStates();
  });

  bot.on("kicked", (reason) => {
    console.log("[KICKED]", reason);
    scheduleReconnect("Kicked from server");
  });

  bot.on("end", (reason) => {
    console.log("[END]", reason || "connection closed");
    scheduleReconnect("Connection closed");
  });

  bot.on("error", (err) => {
    console.error("[ERROR]", err.message);
  });
}

function shutdown(signal) {
  console.log(`[SHUTDOWN] Received ${signal}, closing bot...`);
  isShuttingDown = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (bot) {
    try {
      bot.quit("Shutting down");
    } catch (_) {}
  }
  setTimeout(() => process.exit(0), 1000);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

startBot();
