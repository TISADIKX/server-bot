const http = require('http');
const mineflayer = require('mineflayer');
const { GoogleGenAI } = require('@google/genai');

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
  undergroundY: 52,
  inspectSeconds: 7,
  warningWindowMs: 60 * 1000,   // warning-er por 1 minute grace window
  geminiCooldownMs: 120 * 1000, // credit bachate per-player cooldown
  banCommandTemplate: 'tempban {player} 1d X-Ray detected after warning',
};

const ai = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;

let bot = null;
let authHandled = false;
let currentMode = 'IDLE'; // 'IDLE' | 'WATCHING'
let watchQueue = [];
let activeTarget = null;
let watchTimer = null;
let lastGeminiCall = 0;

// name -> { ores, stone, warnedAt, oresAtWarning, lastGemini }
const playerStats = new Map();

function setPowerMode(mode) {
  if (!bot || currentMode === mode) return;
  currentMode = mode;
  if (mode === 'IDLE') {
    activeTarget = null;
    clearTimeout(watchTimer);
    bot.chat(`/gamemode survival ${CONFIG.username}`);
    console.log('[Power] OFF -> IDLE');
  } else {
    bot.chat(`/gamemode spectator ${CONFIG.username}`);
    console.log('[Power] ON -> SPECTATOR');
  }
}

function getUndergroundPlayers() {
  if (!bot) return [];
  return Object.values(bot.players)
    .filter((p) => p.username && p.username !== CONFIG.username && p.entity)
    .filter((p) => p.entity.position.y < CONFIG.undergroundY)
    .map((p) => p.username);
}

function recordSignal(playerName, kind) {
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
  if (now - rec.lastGemini < CONFIG.geminiCooldownMs || now - lastGeminiCall < 15000) return false;
  rec.lastGemini = now;
  lastGeminiCall = now;

  if (!ai) {
    console.log(`[XRay] No GEMINI_API_KEY; skipping AI check for ${playerName}.`);
    return false;
  }

  try {
    const resp = await ai.models.generateContent({
      model: 'gemini-2.5-flash-lite',
      contents: `Reply ONLY JSON: {"ban":true/false}. Player ${playerName} kept mining ores 1 min after warning. ores=${rec.ores}, stone=${rec.stone}, ratio=${ratio.toFixed(2)}.`,
    });
    const cleaned = (resp.text || '').replace(/```json|```/g, '').trim();
    const verdict = JSON.parse(cleaned);
    return verdict.ban === true;
  } catch (err) {
    console.error('[Gemini] Error:', err.message);
    return false;
  }
}

async function evaluatePlayer(playerName) {
  const rec = playerStats.get(playerName);
  if (!rec) return;

  const total = rec.ores + rec.stone;
  const ratio = total > 0 ? rec.ores / total : 0;
  const suspicious = rec.ores >= 6 && ratio >= 0.35;
  if (!suspicious) return;

  const now = Date.now();

  // Step 1: Prothom warning
  if (!rec.warnedAt) {
    rec.warnedAt = now;
    rec.oresAtWarning = rec.ores;
    bot.chat(`/msg ${playerName} Warning: Suspicious X-Ray mining detected. Stop within 1 minute or you will be banned for 1 day.`);
    console.log(`[Warn] Sent 1-min warning to ${playerName} (ores=${rec.ores}).`);
    return;
  }

  // Step 2: 1 minute-er moddheo jodi abar ore bare
  const withinWindow = now - rec.warnedAt <= CONFIG.warningWindowMs;
  const keptMining = rec.ores > rec.oresAtWarning;

  if (withinWindow && keptMining) {
    const shouldBan = await askGeminiBan(playerName, rec, ratio);
    if (shouldBan) {
      const cmd = CONFIG.banCommandTemplate.replace('{player}', playerName);
      bot.chat(`/${cmd}`);
      console.log(`[Ban] Executed: /${cmd}`);
      playerStats.delete(playerName);
    }
  } else if (!withinWindow) {
    // 1 minute par hoye gele reset kore abar fresh warning cycle
    rec.warnedAt = 0;
    rec.oresAtWarning = 0;
  }
}

function stepWatcher() {
  if (!bot) return;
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
    clearTimeout(watchTimer);
  }

  if (!activeTarget) {
    activeTarget = watchQueue.shift();
    console.log(`[Watch] TP -> ${activeTarget}`);
    bot.chat(`/tp ${CONFIG.username} ${activeTarget}`);

    watchTimer = setTimeout(async () => {
      const done = activeTarget;
      activeTarget = null;
      if (done) await evaluatePlayer(done);
      stepWatcher();
    }, CONFIG.inspectSeconds * 1000);
  }
}

function startBot() {
  authHandled = false;
  currentMode = 'IDLE';
  bot = mineflayer.createBot({
    host: CONFIG.host,
    port: CONFIG.port,
    username: CONFIG.username,
    version: CONFIG.version,
    auth: CONFIG.auth,
  });

  bot.on('messagestr', (msg) => {
    const l = (msg || '').toLowerCase();
    if (!authHandled && l.includes('/register')) {
      authHandled = true;
      setTimeout(() => bot?.chat(`/register ${CONFIG.authPassword} ${CONFIG.authPassword}`), 1200);
    } else if (!authHandled && l.includes('/login')) {
      authHandled = true;
      setTimeout(() => bot?.chat(`/login ${CONFIG.authPassword}`), 1200);
    }
  });

  bot.once('spawn', () => {
    console.log('[Bot] Spawned in IDLE mode.');
    setInterval(stepWatcher, 3000);
  });

  bot.on('end', () => {
    clearTimeout(watchTimer);
    bot = null;
    setTimeout(startBot, 15000);
  });

  bot.on('error', (e) => console.error('[Bot] Error:', e.message));
}

startBot();
