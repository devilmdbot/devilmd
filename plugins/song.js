import fs from "fs";
import os from "os";
import path from "path";
import axios from "axios";
import yts from "yt-search";
import { Module } from "../lib/plugins.js";
import { fetchSongAudio } from "../lib/songFetch.js";

function ytUrl(input) {
  if (/^https?:\/\/(www\.)?(youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)/i.test(input)) return input;
  if (/^[A-Za-z0-9_-]{11}$/.test(input)) return `https://www.youtube.com/watch?v=${input}`;
  return null;
}

const getAudio = (youtubeUrl) => fetchSongAudio(youtubeUrl, { timeout: 45_000 });

async function resolveYouTube(input) {
  const direct = ytUrl(input);
  if (direct) return { url: direct, title: "song" };
  const found = await yts(input);
  const v = found?.videos?.[0];
  if (!v?.url) throw new Error("No YouTube result found");
  return { url: v.url, title: v.title || "song" };
}

for (const command of ["song", "play", "yta", "ytmp3"]) {
  Module({ command, package: "downloader", description: "YouTube audio downloader" })(async (message, match) => {
    const input = String(match || "").trim();
    if (!input) return message.send(`Usage: .${command} <song name or YouTube URL>`);
    try {
      // Show that the bot is searching/downloading; output remains audio-only.
      await message.react("🔎").catch(() => {});
      const target = await resolveYouTube(input);
      const result = await getAudio(target.url);
      const safe = String(result.title || target.title || "song").replace(/[\\/:*?"<>|]/g, "_").slice(0, 90) || "song";
      const tmp = path.join(os.tmpdir(), `xmd_audio_${Date.now()}.mp3`);
      fs.writeFileSync(tmp, result.buffer);
      try {
        // ONLY audio is sent. No thumbnail, buttons, text, or video.
        await message.conn.sendMessage(message.from, {
          audio: fs.readFileSync(tmp),
          mimetype: "audio/mpeg",
          ptt: false,
          fileName: `${safe}.mp3`,
        }, { quoted: message.raw });
      } finally { fs.promises.unlink(tmp).catch(() => {}); }
      await message.react("🎵").catch(() => {});
    } catch (e) {
      console.error(`[${command}]`, e);
      return message.send(`❌ ${command.toUpperCase()} failed: ${e?.message || e}`);
    }
  });
}

Module({ command: "yts", package: "search", description: "Search YouTube videos" })(async (message, match) => {
  const q = String(match || "").trim();
  if (!q) return message.send("Usage: .yts <search query>");
  try {
    const r = await yts(q);
    if (!r?.videos?.length) return message.send("❌ No results found");
    return message.send(r.videos.slice(0,8).map((v,i)=>`${i+1}. ${v.title}\n${v.url}`).join("\n\n"));
  } catch (e) { return message.send(`❌ Search failed: ${e?.message || e}`); }
});
