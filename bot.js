const http = require('http');
const mineflayer = require('mineflayer');
const { GoogleGenAI } = require('@google/genai');

// Render Web Service HTTP port binding
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Bot watcher running');
}).listen(PORT, () => console.log(`[HTTP] Listening on ${PORT}`));

const CONFIG = {
  host: 'demonmc.mcsh.io',
  port: 25565,
  username: 'online',
  version: '1.21.11',
  auth: 'offline',
  authPassword: process.env.AUTH_PASSWORD || 'bishal123',
  reconnectDelaySeconds: 15,
  undergroundY: 52,
  inspectSeconds: 7,
  warningWindowMs: 60 * 1000,   // warning-er por 1 minute
  geminiCooldownMs: 120 * 1000, // per-player Gemini cooldown
  banCommandTemplate: 'tempban {player} 1d X-Ray detected after warning',
};

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null;

let activeBot = null;
let reconnectTimer = null;
let watchLoopTimer = null;
let isShuttingDown = false;
let lastGeminiCall = 0;

// name -> { ores, stone, warnedAt, oresAtWarning, lastGemini }
const playerStats = new Map();

function clearTimers() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (watchLoopTimer) {
    clearInterval(watchLoopTimer);
    watchLoopTimer = null;
  }
}

function recordSignal(playerName, kind) {
  if (!playerName) return;
  const rec = playerStats.get(playerName) || {
    ores: 0,
    stone: 0,
    warnedAt: 0,
    oresAtWarning: 0,
    lastGemini: 0,
  };
  if (kind === 'ore') rec.ores += 1;
  if (kind === 'stone') rec.stone += 1;
  playerStats.set(playerName, rec);
}

async function askGeminiBan(playerName, rec, ratio) {
  const now = Date.now();
  if (now - rec.lastGemini < CONFIG.geminiCooldownMs || now - lastGeminiCall < 15000) {
    return false;
  }
  rec.lastGemini = now;
  lastGeminiCall = now;

  if (!ai) {
    console.log(`[XRay] No GEMINI_API_KEY; skipping AI check for ${playerName}.`);
    return false;
  }

  try {
    const resp = await ai.models.generateContent({
      model: 'gemini-2.5-flash-lite',
      contents: `Reply ONLY JSON: {"ban":true/false}. Player ${playerName} reached 1 minute after warning. ores=${rec.ores}, stone=${rec.stone}, ratio=${ratio.toFixed(2)}.`,
    });
    const cleaned = (resp.text || '').replace(/```json|```/g, '').trim();
    const verdict = JSON.parse(cleaned);
    return verdict.ban === true;
  } catch (err) {
    console.error('[Gemini] Error:', err.message);
    return false;
  }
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
  let currentMode = 'IDLE'; // 'IDLE' | 'WATCHING'
  let watchQueue = [];
  let activeTarget = null;
  let inspectTimer = null;

  const setPowerMode = (mode) => {
    if (!activeBot || activeBot !== bot || currentMode === mode) return;
    currentMode = mode;
    if (mode === 'IDLE') {
      activeTarget = null;
      if (inspectTimer) {
        clearTimeout(inspectTimer);
        inspectTimer = null;
      }
      bot.chat(`/gamemode survival ${CONFIG.username}`);
      bot.chat(`/effect give ${CONFIG.username} minecraft:resistance infinite 255 true`);
      console.log('[Power] OFF -> IDLE (survival + resistance, no AI calls)');
    } else {
      bot.chat(`/gamemode spectator ${CONFIG.username}`);
      console.log('[Power] ON -> SPECTATOR watcher');
    }
  };

  const getUndergroundPlayers = () => {
    return Object.values(bot.players)
      .filter((p) => p.username && p.username !== CONFIG.username && p.entity)
      .filter((p) => p.entity.position.y < CONFIG.undergroundY)
      .map((p) => p.username);
  };

  const evaluatePlayer = async (playerName) => {
    const rec = playerStats.get(playerName);
    if (!rec) return;

    const total = rec.ores + rec.stone;
    const ratio = total > 0 ? rec.ores / total : 0;
    const suspicious = rec.ores >= 6 && ratio >= 0.35;
    const now = Date.now();

    // Step 1: First warning
    if (!rec.warnedAt) {
      if (!suspicious) return;
      rec.warnedAt = now;
      rec.oresAtWarning = rec.ores;
      bot.chat(`/msg ${playerName} Warning: Suspicious X-Ray mining detected. You will be banned for 1 day in 1 minute.`);
      console.log(`[Warn] Sent 1-min countdown warning to ${playerName} (ores=${rec.ores}).`);
      return;
    }

    // Step 2: 1 minute por mining koruk ba na koruk Gemini check -> 1d tempban
    if (now - rec.warnedAt >= CONFIG.warningWindowMs) {
      const shouldBan = await askGeminiBan(playerName, rec, ratio);
      if (shouldBan) {
        const cmd = CONFIG.banCommandTemplate.replace('{player}', playerName);
        bot.chat(`/${cmd}`);
        console.log(`[Ban] Executed after 1m: /${cmd}`);
        playerStats.delete(playerName);
      } else {
        rec.warnedAt = 0;
        rec.oresAtWarning = 0;
      }
    }
  };

  const stepWatcher = () => {
    if (!activeBot || activeBot !== bot) return;
    const targets = getUndergroundPlayers();

    if (targets.length === 0) {
      setPowerMode('IDLE');
      return;
    }

    setPowerMode('WATCHING');
    watchQueue = targets
      .filter((name) => watchQueue.includes(name))
      .concat(targets.filter((name) => !watchQueue.includes(name)));

    if (activeTarget && !targets.includes(activeTarget)) {
      activeTarget = null;
      if (inspectTimer) {
        clearTimeout(inspectTimer);
        inspectTimer = null;
      }
    }

    if (!activeTarget) {
      activeTarget = watchQueue.shift();
      console.log(`[Watch] TP -> ${activeTarget}`);
      bot.chat(`/tp ${CONFIG.username} ${activeTarget}`);

      inspectTimer = setTimeout(async () => {
        const done = activeTarget;
        activeTarget = null;
        inspectTimer = null;
        if (done) await evaluatePlayer(done);
        stepWatcher();
      }, CONFIG.inspectSeconds * 1000);
    }
  };

  const triggerReconnect = (reason) => {
    if (reconnecting) return;
    reconnecting = true;
    if (inspectTimer) {
      clearTimeout(inspectTimer);
      inspectTimer = null;
    }
    if (watchLoopTimer) {
      clearInterval(watchLoopTimer);
      watchLoopTimer = null;
    }
    if (activeBot === bot) activeBot = null;
    bot.removeAllListeners();
    try { bot.end(); } catch (_) {}

    if (!isShuttingDown && !reconnectTimer) {
      console.log(`[Scheduler] ${reason}. Reconnecting in ${CONFIG.reconnectDelaySeconds}s...`);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        startBot();
      }, CONFIG.reconnectDelaySeconds * 1000);
    }
  };

  bot.on('messagestr', (message) => {
    const raw = message || '';
    const l = raw.toLowerCase();
    if (!l.trim()) return;

    if (!authHandled && (l.includes('/register') || l.includes('register '))) {
      authHandled = true;
      console.log('[AuthMe] Register prompt detected.');
      setTimeout(() => {
        if (activeBot === bot) {
          bot.chat(`/register ${CONFIG.authPassword} ${CONFIG.authPassword}`);
        }
      }, 1200);
      return;
    }

    if (!authHandled && (l.includes('/login') || l.includes('login '))) {
      authHandled = true;
      console.log('[AuthMe] Login prompt detected.');
      setTimeout(() => {
        if (activeBot === bot) {
          bot.chat(`/login ${CONFIG.authPassword}`);
        }
      }, 1200);
    }

    // Optional: server-side ore alert parse korte chaile recordSignal(name, 'ore') call korun
  });

  bot.once('spawn', () => {
    console.log('[Bot] Spawned in IDLE mode. Staying AFK until Render stops...');
    bot.chat(`/effect give ${CONFIG.username} minecraft:resistance infinite 255 true`);
    watchLoopTimer = setInterval(stepWatcher, 3000);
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
