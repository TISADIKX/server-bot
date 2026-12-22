const http = require('http');
const mineflayer = require('mineflayer');

// Render Web Service port scan timeout ঠেকাতে HTTP server
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Bot is running');
}).listen(PORT, () => {
  console.log(`[HTTP] Listening on port ${PORT}`);
});

const CONFIG = {
  host: 'demonmc.mcsh.io', // আপনার server IP / domain
  port: 25565,
  username: 'online',      // এই নামটা আগে whitelist-এ add করে নেবেন
  version: '1.21.11',      // আপনার server-এর version অনুযায়ী বদলাতে পারেন
  auth: 'offline',         // cracked / offline server হলে 'offline'
  staySeconds: 5,          // ঢুকে কত সেকেন্ড দাঁড়িয়ে থাকবে
  waitMinutes: 3,          // leave করার পর কত মিনিট অপেক্ষা করবে
};

let bot = null;
let cycleTimer = null;
let reconnectTimer = null;
let isShuttingDown = false;

function scheduleNextJoin(delayMs, reason) {
  if (isShuttingDown) return;
  clearTimeout(reconnectTimer);
  console.log(`[Scheduler] ${reason}. Next join in ${Math.round(delayMs / 1000)}s...`);
  reconnectTimer = setTimeout(joinServer, delayMs);
}

function joinServer() {
  if (isShuttingDown) return;
  clearTimeout(cycleTimer);
  clearTimeout(reconnectTimer);

  console.log(`[Bot] Joining ${CONFIG.host}:${CONFIG.port} as ${CONFIG.username}...`);

  bot = mineflayer.createBot({
    host: CONFIG.host,
    port: CONFIG.port,
    username: CONFIG.username,
    version: CONFIG.version,
    auth: CONFIG.auth,
  });

  let leftBySchedule = false;

  bot.once('spawn', () => {
    console.log(`[Bot] Joined! Standing still for ${CONFIG.staySeconds}s...`);

    cycleTimer = setTimeout(() => {
      if (!bot) return;
      leftBySchedule = true;
      console.log(`[Bot] ${CONFIG.staySeconds}s done. Leaving server...`);
      bot.quit('Cycle complete');
    }, CONFIG.staySeconds * 1000);
  });

  bot.on('kicked', (reason) => {
    console.log('[Bot] Kicked:', reason);
  });

  bot.on('error', (err) => {
    console.error('[Bot] Error:', err.message);
  });

  bot.on('end', (reason) => {
    clearTimeout(cycleTimer);
    bot = null;
    console.log(`[Bot] Disconnected (${reason || 'end'}).`);

    if (!isShuttingDown) {
      const waitMs = CONFIG.waitMinutes * 60 * 1000;
      scheduleNextJoin(waitMs, leftBySchedule ? 'Cycle finished' : 'Connection closed');
    }
  });
}

process.on('SIGINT', () => {
  isShuttingDown = true;
  clearTimeout(cycleTimer);
  clearTimeout(reconnectTimer);
  if (bot) bot.quit('Shutdown');
  process.exit(0);
});

joinServer();
