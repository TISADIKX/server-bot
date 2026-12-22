const http = require('http');
const mineflayer = require('mineflayer');

const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Bot retry loop running');
}).listen(PORT, () => {
  console.log(`[HTTP] Listening on port ${PORT}`);
});

const CONFIG = {
  host: 'demonmc.mcsh.io',
  port: 25565,
  username: 'online',
  version: '1.21.11',
  auth: 'offline',
  staySeconds: 5,
  retryMinutes: 3,
  attemptTimeoutSeconds: 45, // hang hole force kill korar jonno
};

let activeBot = null;
let stayTimer = null;
let watchdogTimer = null;
let retryTimer = null;
let isShuttingDown = false;
let cycleScheduled = false;

function cleanupBot(reason) {
  clearTimeout(stayTimer);
  clearTimeout(watchdogTimer);
  stayTimer = null;
  watchdogTimer = null;

  if (activeBot) {
    const current = activeBot;
    activeBot = null;
    current.removeAllListeners();
    try { current.quit(reason || 'Cleanup'); } catch (_) {}
    try { current.end(); } catch (_) {}
  }
}

function scheduleNextAttempt(reason) {
  if (isShuttingDown || cycleScheduled) return;
  cycleScheduled = true;
  clearTimeout(retryTimer);

  const delayMs = CONFIG.retryMinutes * 60 * 1000;
  console.log(`[Scheduler] ${reason}. Next attempt in ${CONFIG.retryMinutes} min...`);

  retryTimer = setTimeout(() => {
    cycleScheduled = false;
    attemptJoin();
  }, delayMs);
}

function attemptJoin() {
  if (isShuttingDown) return;
  cycleScheduled = false;
  clearTimeout(retryTimer);
  cleanupBot('Restarting cycle');

  console.log(`[Bot] [${new Date().toISOString()}] Joining ${CONFIG.host}:${CONFIG.port}...`);

  const bot = mineflayer.createBot({
    host: CONFIG.host,
    port: CONFIG.port,
    username: CONFIG.username,
    version: CONFIG.version,
    auth: CONFIG.auth,
  });
  activeBot = bot;

  // Socket hang hole 45s por force close + retry
  watchdogTimer = setTimeout(() => {
    console.log('[Bot] Attempt timed out. Forcing cleanup...');
    cleanupBot('Timeout');
    scheduleNextAttempt('Attempt timed out');
  }, CONFIG.attemptTimeoutSeconds * 1000);

  bot.once('spawn', () => {
    console.log(`[Bot] Spawned! Standing for ${CONFIG.staySeconds}s...`);
    stayTimer = setTimeout(() => {
      cleanupBot('Cycle complete');
      scheduleNextAttempt('5s stay complete');
    }, CONFIG.staySeconds * 1000);
  });

  bot.on('kicked', (reason) => {
    const text = typeof reason === 'string' ? reason : JSON.stringify(reason);
    console.log(`[Bot] Kicked: ${text.slice(0, 160)}`);
    cleanupBot('Kicked');
    scheduleNextAttempt('Kicked by server');
  });

  bot.on('error', (err) => {
    console.error(`[Bot] Error: ${err.message}`);
    cleanupBot('Error');
    scheduleNextAttempt('Connection error');
  });

  bot.on('end', (reason) => {
    console.log(`[Bot] Ended (${reason || 'closed'}).`);
    cleanupBot('Ended');
    scheduleNextAttempt('Disconnected');
  });
}

process.on('SIGINT', () => {
  isShuttingDown = true;
  clearTimeout(retryTimer);
  cleanupBot('Shutdown');
  process.exit(0);
});

attemptJoin();
