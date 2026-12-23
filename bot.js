const http = require('http');
const mineflayer = require('mineflayer');

// Render Web Service port scan timeout athkate HTTP server
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Bot AFK running');
}).listen(PORT, () => {
  console.log(`[HTTP] Listening on port ${PORT}`);
});

const CONFIG = {
  host: 'demonmc.mcsh.io',
  port: 25565,
  username: 'online',
  version: '1.21.11',
  auth: 'offline',
  authPassword: process.env.AUTH_PASSWORD || 'bishal123', // Render Env-e dile aro safe
  reconnectDelaySeconds: 15, // disconnect/kick hole koto sec por abar join korbe
};

let activeBot = null;
let reconnectTimer = null;
let isShuttingDown = false;

function clearTimers() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect(reason) {
  if (isShuttingDown || reconnectTimer) return;
  const delayMs = CONFIG.reconnectDelaySeconds * 1000;
  console.log(`[Scheduler] ${reason}. Reconnecting in ${CONFIG.reconnectDelaySeconds}s...`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startBot();
  }, delayMs);
}

function startBot() {
  if (isShuttingDown) return;
  clearTimers();

  if (activeBot) {
    const old = activeBot;
    activeBot = null;
    old.removeAllListeners();
    try { old.quit('Restart'); } catch (_) {}
    try { old.end(); } catch (_) {}
  }

  console.log(`[Bot] [${new Date().toISOString()}] Connecting to ${CONFIG.host}:${CONFIG.port} as ${CONFIG.username}...`);

  const bot = mineflayer.createBot({
    host: CONFIG.host,
    port: CONFIG.port,
    username: CONFIG.username,
    version: CONFIG.version,
    auth: CONFIG.auth,
  });
  activeBot = bot;

  let authHandled = false;
  let reconnecting = false;

  const triggerReconnect = (reason) => {
    if (reconnecting) return;
    reconnecting = true;
    if (activeBot === bot) activeBot = null;
    bot.removeAllListeners();
    try { bot.end(); } catch (_) {}
    scheduleReconnect(reason);
  };

  bot.on('messagestr', (message) => {
    const msg = (message || '').toLowerCase();
    if (!msg.trim()) return;

    // AuthMe prompts detect kore auto register / login
    if (!authHandled && (msg.includes('/register') || msg.includes('register '))) {
      authHandled = true;
      console.log('[AuthMe] Register prompt detected. Sending /register...');
      setTimeout(() => {
        if (activeBot === bot) {
          bot.chat(`/register ${CONFIG.authPassword} ${CONFIG.authPassword}`);
        }
      }, 1200);
      return;
    }

    if (!authHandled && (msg.includes('/login') || msg.includes('login '))) {
      authHandled = true;
      console.log('[AuthMe] Login prompt detected. Sending /login...');
      setTimeout(() => {
        if (activeBot === bot) {
          bot.chat(`/login ${CONFIG.authPassword}`);
        }
      }, 1200);
    }
  });

  bot.once('spawn', () => {
    console.log('[Bot] Spawned! Staying AFK until Render stops...');
  });

  bot.on('kicked', (reason) => {
    const text = typeof reason === 'string' ? reason : JSON.stringify(reason);
    console.log(`[Bot] Kicked: ${text.slice(0, 180)}`);
    triggerReconnect('Kicked by server');
  });

  bot.on('error', (err) => {
    console.error(`[Bot] Error: ${err.message}`);
    triggerReconnect('Connection error');
  });

  bot.on('end', (reason) => {
    console.log(`[Bot] Disconnected (${reason || 'end'}).`);
    triggerReconnect('Disconnected');
  });
}

process.on('SIGTERM', () => {
  isShuttingDown = true;
  clearTimers();
  if (activeBot) {
    try { activeBot.quit('Render shutdown'); } catch (_) {}
  }
  process.exit(0);
});

process.on('SIGINT', () => {
  isShuttingDown = true;
  clearTimers();
  if (activeBot) {
    try { activeBot.quit('SIGINT'); } catch (_) {}
  }
  process.exit(0);
});

startBot();
