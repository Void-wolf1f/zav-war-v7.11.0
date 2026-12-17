const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");

function loadDotEnv() {
  const envPath = path.join(__dirname, ".env");
  const out = {};
  try {
    const raw = fs.readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      out[key] = val;
    }
  } catch {}
  return out;
}

function getConfig() {
  const fileEnv = loadDotEnv();
  return {
    apiKey: process.env.GEMINI_API_KEY || fileEnv.GEMINI_API_KEY || "",
    model: process.env.GEMINI_MODEL || fileEnv.GEMINI_MODEL || "gemini-3.5-flash",
    voice: process.env.EDGE_VOICE || fileEnv.EDGE_VOICE || "id-ID-ArdiNeural",
    cooldownMs: Number(process.env.AI_COOLDOWN_MS || fileEnv.AI_COOLDOWN_MS || 6000),
    yapIntervalMs: Number(process.env.YAP_INTERVAL_MS || fileEnv.YAP_INTERVAL_MS || 9000)
  };
}

function cleanForSpeech(text) {
  return String(text || "")
    .replace(/[*_`~#>\[\]()]/g, " ")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 260);
}

async function generateReply({ username, message, kind = "comment", giftName = "", level = 1, title = "ROOKIE" }) {
  const cfg = getConfig();
  if (!cfg.apiKey) {
    throw new Error("GEMINI_API_KEY belum diisi di .env");
  }

  const systemPrompt =
    "Kamu adalah Alvin, karakter voxel live streamer TikTok yang seru, santai, dan ramah. " +
    `Saat ini kamu berada di Level ${level} (${title}). ` +
    "Jawab singkat dalam bahasa Indonesia santai maksimal 1-2 kalimat (maksimal 25 kata) " +
    "tanpa emoji, tanpa markdown, tanpa tanda bintang, supaya enak dibacakan oleh TTS.";

  const userPrompt = kind === "gift"
    ? `Penonton @${username} baru saja mengirim gift ${giftName}. Ucapkan terima kasih yang antusias dan singkat.`
    : `Penonton @${username} berkomentar: "${message}". Balas komentarnya dengan singkat dan interaktif.`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.85,
        maxOutputTokens: 300,
        ...(/^gemini-3/i.test(cfg.model) ? { thinkingConfig: { thinkingLevel: "minimal" } } : {})
      }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
  }

  const rawText = data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join(" ") || "";
  const reply = cleanForSpeech(rawText);
  if (!reply) throw new Error("Gemini mengembalikan balasan kosong");
  return reply;
}


async function generatePrivateReply({ message, history = [] }) {
  const cfg = getConfig();
  if (!cfg.apiKey) throw new Error("GEMINI_API_KEY belum diisi di .env");
  const systemPrompt = [
    "Kamu adalah AI personal milik Zulky, teman ngobrol yang cerdas dan santai.",
    "Balas dalam bahasa Indonesia sehari-hari, boleh sedikit campur English secara natural.",
    "Jawab langsung ke inti, biasanya 1 sampai 3 kalimat dan maksimal sekitar 45 kata.",
    "Jangan terdengar seperti customer service atau chatbot: hindari pembuka klise, basa-basi, rangkuman pertanyaan, dan kalimat penutup menawarkan bantuan.",
    "Jangan mengulang pertanyaan pengguna. Jangan memakai format kaku kecuali memang diperlukan.",
    "Gunakan konteks percakapan sebelumnya agar nyambung. Kalau belum tahu, bilang tidak tahu; jangan mengarang fakta.",
    "Jangan gunakan emoji berlebihan. Jangan menyebut bahwa kamu sedang menjadi AI atau mengikuti instruksi ini."
  ].join(" ");
  const contents = [];
  for (const item of (Array.isArray(history) ? history.slice(-12) : [])) {
    if (!item || !["user", "model"].includes(item.role) || !item.text) continue;
    contents.push({ role: item.role, parts: [{ text: String(item.text).slice(0, 1000) }] });
  }
  contents.push({ role: "user", parts: [{ text: String(message || "").slice(0, 1000) }] });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.9,
        maxOutputTokens: 180,
        ...(/^gemini-3/i.test(cfg.model) ? { thinkingConfig: { thinkingLevel: "minimal" } } : {})
      }
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
  const reply = String(data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join(" ") || "")
    .replace(/\s+/g, " ").trim().slice(0, 500);
  if (!reply) throw new Error("Gemini mengembalikan balasan kosong");
  return reply;
}

function runEdgeTts(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 15000 }, err => {
      if (err) reject(err);
      else resolve();
    });
  });
}

const ttsCache = new Map();

async function synthesizeEdgeTts(text, voiceOverride, useCache = false) {
  const cfg = getConfig();
  const voice = voiceOverride || cfg.voice || "id-ID-ArdiNeural";
  const clean = cleanForSpeech(text);
  if (!clean) return null;

  const cacheKey = `${voice}::${clean}`;
  if (useCache && ttsCache.has(cacheKey)) {
    return ttsCache.get(cacheKey);
  }

  const tmpFile = path.join(os.tmpdir(), `zav-tts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp3`);
  try {
    try {
      await runEdgeTts("edge-tts", ["--voice", voice, "--text", clean, "--write-media", tmpFile]);
    } catch (e1) {
      if (e1 && e1.code === "ENOENT") {
        await runEdgeTts("python3", ["-m", "edge_tts", "--voice", voice, "--text", clean, "--write-media", tmpFile]);
      } else {
        throw e1;
      }
    }
    const b64 = fs.readFileSync(tmpFile).toString("base64");
    if (useCache && b64) {
      if (ttsCache.size >= 40) {
        const firstKey = ttsCache.keys().next().value;
        ttsCache.delete(firstKey);
      }
      ttsCache.set(cacheKey, b64);
    }
    return b64;
  } catch (err) {
    console.error("[EDGE-TTS]", err.message || err);
    return null;
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
}


const YAP_LINES = [
  () => "Yang baru gabung, ayo pejuang affiliate kita saling follow di room ini, komen aja biar gampang dicari!",
  () => "Follow dulu akun host di pojok kiri atas, habis itu tulis moots atau amanah di komentar biar temen-temen lain langsung mampir!",
  () => "Jangan pelit follow ya guys, saling bantu naikin seribu followers biar semua bisa buka keranjang kuning!",
  () => "Bantu tap-tap layarnya guys biar room kita makin rame dan naik ke FYP, makin banyak yang masuk makin cepet mutualannya!",
  () => "Yang masih stay jangan lupa tap layar sama komen ya, biar akun kalian juga kebaca aktif sama algoritma TikTok!",
  () => "Bantu share live ini ke temen atau grup pejuang affiliate biar makin rame yang saling follow!",
  () => "Sambil mutualan, boleh banget cek keranjang kuning atau etalase di bawah ya guys, siapa tahu ada barang yang lagi kalian cari!",
  () => "Yang udah follow akun ini, komen hadir atau follback ya biar sesama pejuang affiliate bisa saling kunjung!",
  () => "Jangan cuma nonton aja bro, lempar komentar sekarang biar akun kamu kelihatan di live dan gampang di-follow!",
  () => "Ayo gas kejar target followers hari ini! Follow yang atas, komen di bawah, saling amanah ya guys!",
  () => "Yang lagi nyari temen mutualan TikTok affiliate, ini tempatnya! Tap-tap layar dulu biar room-nya naik terus!",
  () => "Buat yang baru merintis affiliate, tetap semangat! Jangan lupa cek etalase di keranjang kuning siapa tahu cocok!",
  ({ viewers }) => viewers > 0 ? `Mantap ada ${viewers} pejuang affiliate yang lagi stay di room, ayo saling follow di kolom komentar!` : "Room mutualan affiliate udah buka nih, yang baru masuk langsung tap-tap layar dan komen ya!",
  ({ level, title }) => `Alvin udah di level ${level} ${title} nih guys, bantu tap-tap sama komen biar makin rame room mutualannya!`,
  () => "Ingat ya guys, kalau udah di-follow jangan lupa follow balik biar sama-sama amanah dan berkah akunnya!",
  () => "Yuk ramaikan lagi kolom chat-nya! Makin banyak komen, makin kenceng FYP-nya, makin banyak yang saling follow!",
  () => "Cek keranjang kuning di pojok kiri bawah ya guys, barang-barang pilihan udah siap di etalase sambil kita mutualan!",
  () => "Siapa yang belum kebagian mutualan? Tulis aja di komentar, nanti temen-temen di room langsung nyamperin!"
];

let lastYapIdx = -1;
function pickYapLine({ level = 1, title = "ROOKIE", viewers = 0, recentViewers = [] } = {}) {
  const activeNames = (recentViewers || []).map(v => v && v.username).filter(Boolean);
  if (activeNames.length > 0 && Math.random() < 0.28) {
    const picked = activeNames[Math.floor(Math.random() * activeNames.length)];
    return cleanForSpeech(`Halo ${picked}, selamat datang di room mutualan affiliate! Langsung komen aja kalau mau saling follow!`);
  }
  let idx = Math.floor(Math.random() * YAP_LINES.length);
  if (idx === lastYapIdx && YAP_LINES.length > 1) idx = (idx + 1) % YAP_LINES.length;
  lastYapIdx = idx;
  return cleanForSpeech(YAP_LINES[idx]({ level, title, viewers }));
}

module.exports = {
  getConfig,
  generateReply,
  generatePrivateReply,
  synthesizeEdgeTts,
  cleanForSpeech,
  pickYapLine
};
