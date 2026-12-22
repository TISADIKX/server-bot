const http = require('http');
const mineflayer = require('mineflayer');

// Render Web Service port scan timeout athkate HTTP server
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
  staySeconds: 5,          // jodi kokhono whitelist bypass/open hoye jay tahole 5s thakbe
  retryMinutes: 3,         // protibar 3 minute por por join korar chesta korbe
};

let bot = null;
let stayTimer = null;
let retryTimer = null;
let isShuttingDown = false;
let isConnecting = false;

function scheduleRetry(reason) {
  if (isShuttingDown) return;
  clearTimeout(retryTimer);
  const delayMs = CONFIG.retryMinutes * 60 * 1000;
  console.log(`[Scheduler] ${reason}. Next join attempt in ${CONFIG.retryMinutes} minute(s)...`);
  retryTimer = setTimeout(attemptJoin, delayMs);
}

function attemptJoin() {
  if (isShuttingDown || isConnecting) return;
  isConnecting = true;
  clearTimeout(stayTimer);
  clearTimeout(retryTimer);

  console.log(`[Bot] Trying to join ${CONFIG.host}:${CONFIG.port} as ${CONFIG.username}...`);

  bot = mineflayer.createBot({
    host: CONFIG.host,
    port: CONFIG.port,
    username: CONFIG.username,
    version: CONFIG.version,
    auth: CONFIG.auth,
  });

  let finishedCleanly = false;

  bot.once('spawn', () => {
    console.log(`[Bot] Spawned! Standing still for ${CONFIG.staySeconds}s...`);
    stayTimer = setTimeout(() => {
      if (!bot) return;
      finishedCleanly = true;
      console.log(`[Bot] ${CONFIG.staySeconds}s done. Leaving...`);
      bot.quit('Cycle complete');
    }, CONFIG.staySeconds * 1000);
  });

  bot.on('kicked', (reason) => {
    const text = typeof reason === 'string' ? reason : JSON.stringify(reason);
    console.log(`[Bot] Kicked (likely whitelist): ${text.slice(0, 180)}`);
  });

  bot.on('error', (err) => {
    console.error(`[Bot] Connection error: ${err.message}`);
  });

  bot.on('end', (reason) => {
    clearTimeout(stayTimer);
    bot = null;
    isConnecting = false;
    console.log(`[Bot] Ended (${reason || 'disconnected'}).`);
    scheduleRetry(finishedCleanly ? 'Cycle finished' : 'Join attempt ended');
  });
}

process.on('SIGINT', () => {
  isShuttingDown = true;
  clearTimeout(stayTimer);
  clearTimeout(retryTimer);
  if (bot) bot.quit('Shutdown');
  process.exit(0);
});

attemptJoin();
