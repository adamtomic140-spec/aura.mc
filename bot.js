// ============================================
// AURA MC - Server Monitor Bot
// Joins the server, jumps randomly, reconnects
// on kick, and alerts Telegram if server is down
// ============================================

const mineflayer = require("mineflayer");
const TelegramBot = require("node-telegram-bot-api");

// ============ CONFIGURATION ============
const CONFIG = {
  // Minecraft Server
  server: {
    host: "node-fi-free-04.tickhosting.com",
    port: 40120,
    username: "AuraMC_Monitor", // Cracked account name
    version: "1.21",
  },

  // Reconnect Settings
  reconnect: {
    delay: 15000, // 15 seconds between reconnect attempts
    maxAttempts: 1, // After 1 fail -> start alerting Telegram
  },

  // Jump Settings
  jump: {
    minInterval: 5000, // Minimum 5 seconds between jumps
    maxInterval: 30000, // Maximum 30 seconds between jumps
  },

  // Telegram Settings
  telegram: {
    botToken: "8617385880:AAH-_RCfT4w7HDwV3Svb46YawnirusN47KQ",
    chatId: null, // Auto-detected when you send /start to the bot
  },
};

// ============ STATE ============
let bot = null;
let telegramBot = null;
let jumpInterval = null;
let failedAttempts = 0;
let isConnected = false;
let chatId = CONFIG.telegram.chatId;

// ============ TELEGRAM SETUP ============
function setupTelegram() {
  telegramBot = new TelegramBot(CONFIG.telegram.botToken, { polling: true });

  telegramBot.onText(/\/start/, (msg) => {
    chatId = msg.chat.id;
    console.log(`[TELEGRAM] Chat ID detected: ${chatId}`);
    telegramBot.sendMessage(
      chatId,
      `🟢 *AURA MC Monitor Bot Connected!*\n\n` +
        `Your Chat ID: \`${chatId}\`\n` +
        `Server: \`${CONFIG.server.host}:${CONFIG.server.port}\`\n` +
        `Bot Username: \`${CONFIG.server.username}\`\n\n` +
        `Commands:\n` +
        `/status - Check bot & server status\n` +
        `/reconnect - Force reconnect\n` +
        `/stop - Stop the bot`,
      { parse_mode: "Markdown" },
    );
  });

  telegramBot.onText(/\/status/, (msg) => {
    const status = isConnected ? "🟢 ONLINE" : "🔴 OFFLINE";
    const uptime =
      isConnected && bot ? "Connected" : `Failed attempts: ${failedAttempts}`;
    telegramBot.sendMessage(
      msg.chat.id,
      `📊 *AURA MC Status*\n\n` +
        `Server: ${status}\n` +
        `Bot: ${uptime}\n` +
        `Failed Reconnects: ${failedAttempts}`,
      { parse_mode: "Markdown" },
    );
  });

  telegramBot.onText(/\/reconnect/, (msg) => {
    telegramBot.sendMessage(msg.chat.id, "🔄 Force reconnecting...");
    failedAttempts = 0;
    if (bot) {
      try {
        bot.quit();
      } catch (e) {}
    }
    setTimeout(createBot, 2000);
  });

  telegramBot.onText(/\/stop/, (msg) => {
    telegramBot.sendMessage(msg.chat.id, "🛑 Bot stopping...");
    if (bot) {
      try {
        bot.quit();
      } catch (e) {}
    }
    if (jumpInterval) clearInterval(jumpInterval);
    process.exit(0);
  });

  console.log(
    "[TELEGRAM] Bot started! Send /start to @auramc_bot on Telegram to connect.",
  );
}

// ============ TELEGRAM ALERTS ============
async function sendAlert(message) {
  if (!chatId || !telegramBot) {
    console.log(
      `[TELEGRAM] No chat ID set! Send /start to your Telegram bot first.`,
    );
    return;
  }
  try {
    await telegramBot.sendMessage(chatId, message, { parse_mode: "Markdown" });
  } catch (err) {
    console.error("[TELEGRAM] Failed to send message:", err.message);
  }
}

let alertCount = 0;
const MAX_ALERTS = 100;
let alertInterval = null;

function startAlertSpam() {
  if (alertInterval) return; // Already spamming
  alertCount = 0;
  console.log("[ALERT] SERVER DOWN! Starting Telegram alerts (1 every 15s, up to 100)...");

  alertInterval = setInterval(async () => {
    if (alertCount >= MAX_ALERTS || isConnected) {
      clearInterval(alertInterval);
      alertInterval = null;
      if (alertCount >= MAX_ALERTS) {
        await sendAlert(`🛑 *Alert limit reached (100).* Bot will keep trying to reconnect silently.`);
      }
      return;
    }
    alertCount++;
    await sendAlert(
      `🚨 *SERVER DOWN!* (${alertCount}/${MAX_ALERTS})\n\n` +
        `🔴 Server: \`${CONFIG.server.host}:${CONFIG.server.port}\`\n` +
        `⏰ ${new Date().toLocaleString()}\n` +
        `🔄 Still trying to reconnect...`,
    );
    console.log(`[ALERT] Sent alert ${alertCount}/${MAX_ALERTS}`);
  }, 15000);
}

function stopAlertSpam() {
  if (alertInterval) {
    clearInterval(alertInterval);
    alertInterval = null;
    alertCount = 0;
  }
}

// ============ MINECRAFT BOT ============
function createBot() {
  console.log(
    `[MC] Connecting to ${CONFIG.server.host}:${CONFIG.server.port} as ${CONFIG.server.username}...`,
  );

  try {
    bot = mineflayer.createBot({
      host: CONFIG.server.host,
      port: CONFIG.server.port,
      username: CONFIG.server.username,
      version: CONFIG.server.version,
      auth: "offline", // Cracked account
      hideErrors: false,
    });
  } catch (err) {
    console.error("[MC] Failed to create bot:", err.message);
    handleDisconnect("Creation failed");
    return;
  }

  // === CONNECTED ===
  bot.once("spawn", () => {
    isConnected = true;
    failedAttempts = 0;
    stopAlertSpam();
    console.log("[MC] ✅ Bot spawned in server!");

    sendAlert(
      `🟢 *Bot Connected!*\n` +
        `Server: \`${CONFIG.server.host}:${CONFIG.server.port}\`\n` +
        `Time: ${new Date().toLocaleString()}`,
    );

    // Start random jumping
    startJumping();
  });

  // === KICKED ===
  bot.on("kicked", (reason) => {
    isConnected = false;
    const reasonText =
      typeof reason === "string" ? reason : JSON.stringify(reason);
    console.log(`[MC] ❌ Kicked: ${reasonText}`);

    sendAlert(
      `⚠️ *Bot Kicked!*\n` +
        `Reason: ${reasonText}\n` +
        `Reconnecting in 30s...`,
    );

    handleDisconnect("Kicked");
  });

  // === DISCONNECTED ===
  bot.on("end", (reason) => {
    if (isConnected) {
      isConnected = false;
      console.log(`[MC] ❌ Disconnected: ${reason}`);
      handleDisconnect("Disconnected");
    }
  });

  // === ERROR ===
  bot.on("error", (err) => {
    console.error(`[MC] Error: ${err.message}`);
  });
}

// ============ RANDOM JUMPING ============
function startJumping() {
  if (jumpInterval) clearInterval(jumpInterval);

  function scheduleJump() {
    const delay = Math.floor(
      Math.random() * (CONFIG.jump.maxInterval - CONFIG.jump.minInterval) +
        CONFIG.jump.minInterval,
    );

    jumpInterval = setTimeout(() => {
      if (bot && isConnected) {
        try {
          bot.setControlState("jump", true);
          setTimeout(() => {
            if (bot) bot.setControlState("jump", false);
          }, 200);
          console.log(
            `[MC] 🦘 Jumped! Next jump in ${Math.round(delay / 1000)}s`,
          );
        } catch (e) {
          console.error("[MC] Jump error:", e.message);
        }
      }
      scheduleJump();
    }, delay);
  }

  scheduleJump();
}

// ============ RECONNECT LOGIC ============
function handleDisconnect(reason) {
  if (jumpInterval) {
    clearTimeout(jumpInterval);
    jumpInterval = null;
  }

  failedAttempts++;
  console.log(
    `[MC] Reconnect attempt ${failedAttempts}/${CONFIG.reconnect.maxAttempts}...`,
  );

  if (failedAttempts >= CONFIG.reconnect.maxAttempts) {
    // START TELEGRAM ALERT SPAM (1 every 15s)
    startAlertSpam();
  }

  // Always try to reconnect
  console.log(
    `[MC] Reconnecting in ${CONFIG.reconnect.delay / 1000} seconds...`,
  );
  setTimeout(() => {
    createBot();
  }, CONFIG.reconnect.delay);
}

// ============ WEB SERVER (keeps Render.com alive) ============
const http = require('http');
const server = http.createServer((req, res) => {
  const status = isConnected ? 'ONLINE' : 'OFFLINE';
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(`<h1>AURA MC Monitor</h1><p>Server: ${status}</p><p>Failed: ${failedAttempts}</p>`);
});
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`[WEB] Health check server running on port ${PORT}`);
});

// ============ START EVERYTHING ============
console.log("");
console.log("  ╔═══════════════════════════════════╗");
console.log("  ║   AURA MC - Server Monitor Bot    ║");
console.log("  ╠═══════════════════════════════════╣");
console.log("  ║  1. Send /start to @auramc_bot    ║");
console.log("  ║  2. Bot connects to your server   ║");
console.log("  ║  3. Alerts you if server is down  ║");
console.log("  ╚═══════════════════════════════════╝");
console.log("");

setupTelegram();
createBot();

