// npm i @whiskeysockets/baileys pino
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
} = require("@whiskeysockets/baileys");
const pino = require("pino");

const BOT_NAME = "꧁༒☬ 𝐃𝐞𝐯𝐢𝐥 𝐱𝐦𝐝 ☬༒꧂";
const PHONE = "919476448573"; // your number with country code, no +

// Small-caps converter for the styled look
const sc = (t) =>
  t.toLowerCase().replace(/[a-z]/g, (c) => "ᴀʙᴄᴅᴇғɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ"["abcdefghijklmnopqrstuvwxyz".indexOf(c)]);

// Fake "WhatsApp • Status / Contact" quoted vcard
const fakeVcard = {
  key: {
    fromMe: false,
    participant: "0@s.whatsapp.net",
    remoteJid: "status@broadcast",
  },
  message: {
    contactMessage: {
      displayName: "꧁༒☬ 𝐃𝐞𝐯𝐢𝐥 𝐱𝐦𝐝 ☬༒꧂",
      vcard:
        "BEGIN:VCARD\nVERSION:3.0\nN:;꧁༒☬ 𝐃𝐞𝐯𝐢𝐥 𝐱𝐦𝐝 ☬༒꧂;;;\nFN:꧁༒☬ 𝐃𝐞𝐯𝐢𝐥 𝐱𝐦𝐝 ☬༒꧂\n" +
        "item1.TEL;waid=0:0\nitem1.X-ABLabel:Mobile\nEND:VCARD",
    },
  },
};

const fmtUptime = (s) => {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${d}d ${h}h ${m}m`;
};

async function ping(sock, jid) {
  const start = Date.now();

  await sock.sendMessage(
    jid,
    {
      text:
        `┏━━━━━━━━━━━━━━━━━━┓\n` +
        `┃ 🏓 *Pɪɴɢ ➳ Pᴏɴɢ* ♡\n` +
        `┗━━━━━━━━━━━━━━━━━━┛\n\n` +
        `🖤 *Bot* ➳ *${BOT_NAME}* 👑\n` +
        `🍂 *Status* ➳ *ONLINE*\n\n` +
        `┃ ${sc("Wait for the pong...")}!! 💗🎧🌼`,
    },
    { quoted: fakeVcard }
  );

  const speed = Date.now() - start;
  const ram = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);

  await sock.sendMessage(
    jid,
    {
      text:
        `╔══════════════════╗\n` +
        `   ⚡ *PONG RESPONSE* ⚡\n` +
        `╚══════════════════╝\n\n` +
        `┏━━━━━━━━━━━━━━━━━┓\n` +
        `┃ 🚀 *Speed* ➳ ${speed} ${sc("ms")}\n` +
        `┃ 💎 *Status* ➳ ${sc("Super Fast")} ⚡\n` +
        `┃ 💾 *RAM* ➳ ${ram} MB\n` +
        `┃ ⏱️ *Uptime* ➳ ${fmtUptime(process.uptime())}\n` +
        `┗━━━━━━━━━━━━━━━━━┛`,
    },
    { quoted: fakeVcard }
  );
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState("./session");
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: "silent" }),
  });

  // First run: get a pairing code to link the bot number
  if (!sock.authState.creds.registered) {
    setTimeout(async () => {
      const code = await sock.requestPairingCode(PHONE);
      console.log("Pairing code:", code);
    }, 3000);
  }

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", ({ connection, lastDisconnect }) => {
    if (connection === "open") console.log("Bot connected ✅");
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code !== DisconnectReason.loggedOut) start();
    }
  });

  sock.ev.on("messages.upsert", async ({ messages }) => {
    const m = messages[0];
    if (!m.message) return;
    const text =
      m.message.conversation || m.message.extendedTextMessage?.text || "";
    if (text.trim().toLowerCase() === ".ping") {
      await ping(sock, m.key.remoteJid);
    }
  });
}

start();
