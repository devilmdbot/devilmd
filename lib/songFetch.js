import axios from "axios";
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import resolveFfmpegPath from "./resolveFfmpeg.js";

// Keep CSONG on the same working YouTube-audio provider chain used by
// This is the same provider chain already used by plugins/song.js.
// Extra providers can be added without editing code:
//   AUDIO_API_URLS=https://api.example.com/ytmp3?url={url},https://other.api/dl?u={url}
const ENV_BUILDERS = String(process.env.AUDIO_API_URLS || "")
  .split(",")
  .map((t) => t.trim())
  .filter((t) => t.includes("{url}"))
  .map((tpl) => (url) => tpl.replace("{url}", encodeURIComponent(url)));

const API_BUILDERS = [
  ...ENV_BUILDERS,
  (url) => `https://kiraxmd-api.vercel.app/api/play?query=${encodeURIComponent(url)}`,
  (url) => `https://xenoytdl-2.vercel.app/api/youtube?url=${encodeURIComponent(url)}`,
  (url) => `https://jerrycoder.oggyapi.workers.dev/down/ytmp3-v1?url=${encodeURIComponent(url)}`,
  (url) => `https://api.siputzx.my.id/api/d/ytmp3?url=${encodeURIComponent(url)}`,
  (url) => `https://eliteprotech-apis.zone.id/ytdown?format=mp3&url=${encodeURIComponent(url)}`,
];

const AUDIO_KEYS = [
  "downloadUrl", "download_url", "download", "audioUrl", "audio_url",
  "audio", "mp3", "mp3Url", "mp3_url", "url", "link", "resultUrl", "result_url",
];

function findAudioCandidate(value, depth = 0) {
  if (depth > 7 || value == null) return null;
  if (typeof value === "string") {
    const v = value.trim();
    if (/^https?:\/\//i.test(v) && /(?:\.mp3(?:\?|$)|audio|mp3|download|ytmp3)/i.test(v)) return v;
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findAudioCandidate(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === "object") {
    for (const key of AUDIO_KEYS) {
      if (value[key] != null) {
        const hit = findAudioCandidate(value[key], depth + 1);
        if (hit) return hit;
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if (/audio|mp3|download|result/i.test(key)) {
        const hit = findAudioCandidate(child, depth + 1);
        if (hit) return hit;
      }
    }
  }
  return null;
}

async function fetchProvider(endpoint, timeout) {
  const res = await axios.get(endpoint, {
    timeout,
    responseType: "arraybuffer",
    validateStatus: () => true,
    headers: { "User-Agent": "Mozilla/5.0", Accept: "*/*" },
  });

  const ct = String(res.headers?.["content-type"] || "").toLowerCase();
  if (res.status >= 200 && res.status < 300 &&
      (ct.includes("audio/") || ct.includes("mpeg") || ct.includes("octet-stream"))) {
    return { buffer: Buffer.from(res.data), title: "song" };
  }

  let data;
  try {
    data = JSON.parse(Buffer.from(res.data).toString("utf8"));
  } catch {
    throw new Error(`provider returned HTTP ${res.status} without JSON/audio`);
  }

  const audioUrl = findAudioCandidate(data);
  if (!audioUrl) throw new Error("provider response did not contain an audio URL");

  const media = await axios.get(audioUrl, {
    timeout: Math.max(timeout, 45_000),
    responseType: "arraybuffer",
    validateStatus: () => true,
    headers: { "User-Agent": "Mozilla/5.0", Accept: "audio/*,*/*;q=0.8" },
  });
  const mct = String(media.headers?.["content-type"] || "").toLowerCase();
  if (media.status < 200 || media.status >= 300) {
    throw new Error(`audio URL returned HTTP ${media.status}`);
  }
  if (!(mct.includes("audio") || mct.includes("mpeg") || mct.includes("octet-stream") || /\.mp3(?:\?|$)/i.test(audioUrl))) {
    throw new Error("audio URL did not return an audio file");
  }

  return {
    buffer: Buffer.from(media.data),
    title: data?.title || data?.name || data?.result?.title || "song",
  };
}

// ── Local yt-dlp (no third-party API, so no 402/429 limits) ──────────────────
const BIN_DIR = path.join(process.cwd(), "bin");
let ytdlpPromise = null;

function run(cmd, args, timeout = 120_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("yt-dlp timed out")); }, timeout);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve(out) : reject(new Error((err.trim().split("\n").pop() || `exit ${code}`).slice(0, 200)));
    });
  });
}

async function findYtDlp() {
  const local = path.join(BIN_DIR, process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
  const candidates = [process.env.YTDLP_PATH, "yt-dlp", local].filter(Boolean);
  for (const c of candidates) {
    try { await run(c, ["--version"], 15_000); return c; } catch {}
  }
  // Auto-download the standalone binary once (Linux/Windows, no Python needed)
  const asset =
    process.platform === "win32" ? "yt-dlp.exe" :
    process.platform === "linux" && process.arch === "arm64" ? "yt-dlp_linux_aarch64" :
    process.platform === "linux" ? "yt-dlp_linux" : null;
  if (!asset) return null;
  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    const res = await axios.get(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`, {
      responseType: "arraybuffer", timeout: 120_000, maxRedirects: 5,
    });
    fs.writeFileSync(local, Buffer.from(res.data), { mode: 0o755 });
    await run(local, ["--version"], 15_000);
    console.log("[songFetch] yt-dlp downloaded to", local);
    return local;
  } catch (e) {
    console.warn("[songFetch] yt-dlp unavailable:", e?.message || e);
    return null;
  }
}

function getYtDlp() {
  if (!ytdlpPromise) ytdlpPromise = findYtDlp().then((p) => { if (!p) ytdlpPromise = null; return p; });
  return ytdlpPromise;
}

async function fetchWithYtDlp(youtubeUrl) {
  const bin = await getYtDlp();
  if (!bin) throw new Error("yt-dlp not available");
  const base = path.join(os.tmpdir(), `xmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const args = [
    "-x", "--audio-format", "mp3", "--audio-quality", "5",
    "--ffmpeg-location", resolveFfmpegPath(),
    "--no-playlist", "--no-warnings", "--no-progress",
    "--max-filesize", "80M",
    "--print", "title", "--no-simulate",
    "-o", `${base}.%(ext)s`,
    youtubeUrl,
  ];
  const out = await run(bin, args, 180_000);
  const title = out.split("\n").map((l) => l.trim()).filter(Boolean)[0] || "song";
  const file = `${base}.mp3`;
  try {
    const buffer = fs.readFileSync(file);
    if (!buffer.length) throw new Error("yt-dlp produced an empty file");
    return { buffer, title };
  } finally {
    fs.promises.unlink(file).catch(() => {});
  }
}

// ── Public entry: yt-dlp first, then third-party APIs as backup ───────────────
export async function fetchSongAudio(youtubeUrl, options = {}) {
  const timeout = Number(options.timeout) || 45_000;
  const errors = [];

  try {
    return await fetchWithYtDlp(youtubeUrl);
  } catch (err) {
    errors.push(`yt-dlp: ${err?.message || err}`);
    console.warn(`[songFetch] yt-dlp failed: ${err?.message || err}`);
  }

  for (const makeUrl of API_BUILDERS) {
    const endpoint = makeUrl(youtubeUrl);
    try {
      const result = await fetchProvider(endpoint, timeout);
      if (result?.buffer?.length) return result;
    } catch (err) {
      errors.push(err?.message || String(err));
      console.warn(`[songFetch] audio provider failed: ${err?.message || err}`);
    }
  }

  throw new Error(`all audio sources failed (${errors.slice(0, 3).join(" | ")})`);
}

