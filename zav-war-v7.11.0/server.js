const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const tiktok = require("./tiktok");
const gemini = require("./gemini");

const PORT = Number(process.env.ZAV_PORT || 8787);
const NOTE_FILE = path.join(__dirname, "live-note.json");
const CONFIG_FILE = path.join(__dirname, "war-config.json");
const ASSETS_DIR = path.join(__dirname, "assets");

const DEFAULT_NOTE = {
  text: "TAP LAYAR, FOLLOW, SHARE & GIFT UNTUK BANTU STICKMAN KALAHKAN 100 BOSS!",
  visible: true,
  pinned: true,
  ticker: false
};

const BOSS_ARCHETYPES = [
  { key: "slime", baseName: "DEMON SLIME", baseScale: 1.0 },
  { key: "mino", baseName: "IRON MINOTAUR", baseScale: 1.05 },
  { key: "frost", baseName: "FROST GUARDIAN", baseScale: 1.08 },
  { key: "golem", baseName: "MECHA GOLEM", baseScale: 1.15 }
];

const BOSS_ELEMENTS = [
  { prefix: "TOXIC", hue: 90 },
  { prefix: "EMBER", hue: 15 },
  { prefix: "GLACIAL", hue: 195 },
  { prefix: "CYBER", hue: 165 },
  { prefix: "CRIMSON", hue: 345 },
  { prefix: "VOID", hue: 270 },
  { prefix: "SOLAR", hue: 42 },
  { prefix: "SHADOW", hue: 240 },
  { prefix: "PLASMA", hue: 305 },
  { prefix: "OBSIDIAN", hue: 215 },
  { prefix: "VENOM", hue: 115 },
  { prefix: "STORM", hue: 185 },
  { prefix: "BLOOD", hue: 355 },
  { prefix: "ARCANE", hue: 285 },
  { prefix: "TITAN", hue: 28 },
  { prefix: "NEON", hue: 145 },
  { prefix: "INFERNAL", hue: 8 },
  { prefix: "ASTRAL", hue: 255 },
  { prefix: "OMEGA", hue: 320 },
  { prefix: "MYTHIC", hue: 55 },
  { prefix: "ABYSSAL", hue: 225 },
  { prefix: "CHRONO", hue: 175 },
  { prefix: "CHAOS", hue: 335 },
  { prefix: "CELESTIAL", hue: 65 },
  { prefix: "GODMODE", hue: 48 }
];

function getBossProfile(rawLevel) {
  const level = Math.max(1, Math.min(100, Math.round(Number(rawLevel) || 1)));
  const arch = BOSS_ARCHETYPES[(level - 1) % BOSS_ARCHETYPES.length];
  const elem = BOSS_ELEMENTS[Math.floor((level - 1) / BOSS_ARCHETYPES.length) % BOSS_ELEMENTS.length];
  const isMajorBoss = level % 10 === 0;
  const isMiniBoss = !isMajorBoss && level % 5 === 0;

  // Tuned for 1-2 hours total clear time (Lv 1 -> Lv 100) with ~1,000 viewers
  const rawHp = 5000 * Math.pow(1.068, level - 1) + (level - 1) * 30000;
  const tierMult = isMajorBoss ? 1.5 : isMiniBoss ? 1.25 : 1.0;
  const maxHp = Math.round((rawHp * tierMult) / 100) * 100;

  // Boss damage scales per level, balanced against stickman HP scaling
  const attackDmg = Math.round((25 + (level - 1) * 14) * (isMajorBoss ? 1.35 : isMiniBoss ? 1.15 : 1));
  const stickmanHp = 120 + (level - 1) * 28;
  const stickmanDmgMult = Number((1 + (level - 1) * 0.14).toFixed(2));

  const tierTag = isMajorBoss ? "OVERLORD" : isMiniBoss ? "ELITE" : "BOSS";
  const scale = Number((arch.baseScale + (isMajorBoss ? 0.22 : isMiniBoss ? 0.1 : 0) + Math.min(0.2, level * 0.002)).toFixed(2));

  return {
    level,
    name: `${elem.prefix} ${arch.baseName}`,
    tier: tierTag,
    spriteKey: arch.key,
    hue: (elem.hue + (level % 3) * 12) % 360,
    scale,
    maxHp,
    hp: maxHp,
    attackDmg,
    stickmanHp,
    stickmanDmgMult,
    invulnerableUntil: 0,
    frenzyUntil: 0
  };
}

// Complete preset rules for all 38 TikTok gifts (editable via Dashboard)
const ALL_GIFT_PRESETS = [
  // === 16 GIFT AKTIF (12 OP HUMAN SUPPORT + 4 BOSS SUPPORT) ===
  // 12 OP Human / Player Support
  { id: "g-rose", matchType: "name", matchValue: "rose", icon: "rose.webp", enabled: true, side: "PLAYER", action: "SPAWN_SOLDIER", weapon: "smg", damage: 1500, spawnCount: 4, durationSec: 60, label: "+4 Squad SMG" },
  { id: "g-tiktok", matchType: "name", matchValue: "tiktok", icon: "tiktok.webp", enabled: true, side: "PLAYER", action: "SPAWN_SOLDIER", weapon: "assault_rifle", damage: 2200, spawnCount: 5, durationSec: 60, label: "+5 Rifle Squad" },
  { id: "g-finger-heart", matchType: "name", matchValue: "finger heart", icon: "finger-heart.webp", enabled: true, side: "PLAYER", action: "FEVER_MODE", weapon: "assault_rifle", damage: 3500, spawnCount: 4, durationSec: 30, label: "Fever x2 + 4 Rifle" },
  { id: "g-heart", matchType: "name", matchValue: "heart", icon: "heart.webp", enabled: true, side: "PLAYER", action: "HEAL_SQUAD", weapon: "shotgun", damage: 2500, spawnCount: 3, durationSec: 60, label: "Full Heal + 3 Shotgun" },
  { id: "g-ice-cream", matchType: "name", matchValue: "ice cream", icon: "ice-cream.webp", enabled: true, side: "PLAYER", action: "EQUIP_WEAPON", weapon: "assault_rifle", damage: 4000, spawnCount: 4, durationSec: 65, label: "Buff Rifle + 4 Squad" },
  { id: "g-perfume", matchType: "name", matchValue: "perfume", icon: "perfume.webp", enabled: true, side: "PLAYER", action: "EQUIP_WEAPON", weapon: "sniper", damage: 12000, spawnCount: 4, durationSec: 70, label: "Sniper Elite + 4 Squad" },
  { id: "g-doughnut", matchType: "name", matchValue: "doughnut", icon: "doughnut.webp", enabled: true, side: "PLAYER", action: "METEOR_STRIKE", weapon: "minigun", damage: 28000, spawnCount: 6, durationSec: 80, label: "Meteor + 6 Minigun" },
  { id: "g-paper-crane", matchType: "name", matchValue: "paper crane", icon: "paper-crane.webp", enabled: true, side: "PLAYER", action: "LASER_BEAM", weapon: "laser_cannon", damage: 48000, spawnCount: 6, durationSec: 85, label: "Laser + 6 Laser Cannon" },
  { id: "g-corgi", matchType: "name", matchValue: "corgi", icon: "corgi.webp", enabled: true, side: "PLAYER", action: "METEOR_STRIKE", weapon: "rocket", damage: 85000, spawnCount: 8, durationSec: 90, label: "Rocket Barrage (8 Squad)" },
  { id: "g-money-gun", matchType: "name", matchValue: "money gun", icon: "money-gun.webp", enabled: true, side: "PLAYER", action: "FEVER_MODE", weapon: "minigun", damage: 160000, spawnCount: 10, durationSec: 60, label: "OP Minigun Fever (10)" },
  { id: "g-castle", matchType: "name", matchValue: "castle fantasy", icon: "castle-fantasy.webp", enabled: true, side: "PLAYER", action: "NUKE_BOSS", weapon: "rocket", damage: 850000, spawnCount: 14, durationSec: 120, label: "Castle Nuke (14 Rocket)" },
  { id: "g-universe", matchType: "name", matchValue: "tiktok universe", icon: "tiktok-universe.webp", enabled: true, side: "PLAYER", action: "NUKE_BOSS", weapon: "laser_cannon", damage: 3500000, spawnCount: 20, durationSec: 120, label: "UNIVERSE NUKE (20 Laser)" },

  // 4 Tactical Boss Support
  { id: "g-gg", matchType: "name", matchValue: "gg", icon: "gg.webp", enabled: true, side: "MONSTER", action: "BOSS_FRENZY", weapon: "smg", damage: 0, spawnCount: 1, durationSec: 12, label: "Boss Atk Speed x2.5" },
  { id: "g-cap", matchType: "name", matchValue: "cap", icon: "cap.webp", enabled: true, side: "MONSTER", action: "BOSS_SHIELD", weapon: "pistol", damage: 0, spawnCount: 1, durationSec: 8, label: "Boss Kebal 8s" },
  { id: "g-confetti", matchType: "name", matchValue: "confetti", icon: "confetti.webp", enabled: true, side: "MONSTER", action: "BOSS_HEAL", weapon: "pistol", damage: 120000, spawnCount: 1, durationSec: 10, label: "Heal Boss +120K" },
  { id: "g-boxing", matchType: "name", matchValue: "boxing gloves", icon: "boxing-gloves.webp", enabled: true, side: "MONSTER", action: "BOSS_SMITE", weapon: "pistol", damage: 90, spawnCount: 1, durationSec: 10, label: "Boss Smite Squad" },

  // === 22 GIFT CADANGAN (NONAKTIF DEFAULT, BISA DIAKTIFKAN DI DASBOR) ===
  { id: "g-rosa", matchType: "name", matchValue: "rosa", icon: "rosa.webp", enabled: false, side: "PLAYER", action: "SPAWN_SOLDIER", weapon: "smg", damage: 1500, spawnCount: 4, durationSec: 60, label: "Rosa Squad" },
  { id: "g-star", matchType: "name", matchValue: "star", icon: "star.webp", enabled: false, side: "PLAYER", action: "EQUIP_WEAPON", weapon: "assault_rifle", damage: 3500, spawnCount: 4, durationSec: 60, label: "Star Rifle" },
  { id: "g-cake", matchType: "name", matchValue: "cake", icon: "cake.webp", enabled: false, side: "PLAYER", action: "HEAL_SQUAD", weapon: "smg", damage: 2000, spawnCount: 3, durationSec: 60, label: "Cake Heal" },
  { id: "g-lollipop", matchType: "name", matchValue: "lollipop", icon: "lollipop.webp", enabled: false, side: "PLAYER", action: "SPAWN_SOLDIER", weapon: "shotgun", damage: 2500, spawnCount: 3, durationSec: 60, label: "Lollipop Shotgun" },
  { id: "g-bear", matchType: "name", matchValue: "bear", icon: "bear.webp", enabled: false, side: "PLAYER", action: "SPAWN_SOLDIER", weapon: "shotgun", damage: 2500, spawnCount: 3, durationSec: 60, label: "Bear Guard" },
  { id: "g-butterfly", matchType: "name", matchValue: "butterfly", icon: "butterfly.webp", enabled: false, side: "PLAYER", action: "FEVER_MODE", weapon: "assault_rifle", damage: 4500, spawnCount: 4, durationSec: 30, label: "Butterfly Fever" },
  { id: "g-friendship", matchType: "name", matchValue: "friendship necklace", icon: "friendship-necklace.webp", enabled: false, side: "PLAYER", action: "HEAL_SQUAD", weapon: "assault_rifle", damage: 5000, spawnCount: 4, durationSec: 60, label: "Friendship Buff" },
  { id: "g-crown", matchType: "name", matchValue: "crown", icon: "crown.webp", enabled: false, side: "PLAYER", action: "EQUIP_WEAPON", weapon: "sniper", damage: 9000, spawnCount: 4, durationSec: 65, label: "Crown Sniper" },
  { id: "g-hand-hearts", matchType: "name", matchValue: "hand hearts", icon: "hand-hearts.webp", enabled: false, side: "PLAYER", action: "FEVER_MODE", weapon: "minigun", damage: 15000, spawnCount: 5, durationSec: 35, label: "Hand Hearts Fever" },
  { id: "g-hat", matchType: "name", matchValue: "hat", icon: "hat.webp", enabled: false, side: "PLAYER", action: "SPAWN_SOLDIER", weapon: "assault_rifle", damage: 8000, spawnCount: 4, durationSec: 60, label: "Magic Hat Squad" },
  { id: "g-swan", matchType: "name", matchValue: "swan", icon: "swan.webp", enabled: false, side: "PLAYER", action: "LASER_BEAM", weapon: "laser_cannon", damage: 25000, spawnCount: 5, durationSec: 70, label: "Swan Laser" },
  { id: "g-diamond", matchType: "name", matchValue: "diamond", icon: "diamond.webp", enabled: false, side: "PLAYER", action: "LASER_BEAM", weapon: "laser_cannon", damage: 30000, spawnCount: 6, durationSec: 75, label: "Diamond Laser" },
  { id: "g-fireworks", matchType: "name", matchValue: "fireworks", icon: "fireworks.webp", enabled: false, side: "PLAYER", action: "METEOR_STRIKE", weapon: "rocket", damage: 65000, spawnCount: 7, durationSec: 80, label: "Fireworks Meteor" },
  { id: "g-chasing", matchType: "name", matchValue: "chasing the dream", icon: "chasing-the-dream.webp", enabled: false, side: "PLAYER", action: "LASER_BEAM", weapon: "laser_cannon", damage: 80000, spawnCount: 8, durationSec: 85, label: "Dream Laser" },
  { id: "g-trophy", matchType: "name", matchValue: "trophy", icon: "trophy.webp", enabled: false, side: "PLAYER", action: "FEVER_MODE", weapon: "minigun", damage: 95000, spawnCount: 8, durationSec: 45, label: "Trophy Fever" },
  { id: "g-moto", matchType: "name", matchValue: "motorcycle", icon: "motorcycle.webp", enabled: false, side: "PLAYER", action: "FEVER_MODE", weapon: "minigun", damage: 110000, spawnCount: 9, durationSec: 45, label: "Moto Overdrive" },
  { id: "g-whale", matchType: "name", matchValue: "whale diving", icon: "whale-diving.webp", enabled: false, side: "PLAYER", action: "METEOR_STRIKE", weapon: "rocket", damage: 180000, spawnCount: 10, durationSec: 90, label: "Whale Tsunami" },
  { id: "g-sports-car", matchType: "name", matchValue: "sports car", icon: "sports-car.webp", enabled: false, side: "PLAYER", action: "NUKE_BOSS", weapon: "rocket", damage: 260000, spawnCount: 10, durationSec: 100, label: "Supercar Strike" },
  { id: "g-yacht", matchType: "name", matchValue: "yacht", icon: "yacht.webp", enabled: false, side: "PLAYER", action: "LASER_BEAM", weapon: "laser_cannon", damage: 360000, spawnCount: 12, durationSec: 110, label: "Yacht Orbital Laser" },
  { id: "g-planet", matchType: "name", matchValue: "planet", icon: "planet.webp", enabled: false, side: "PLAYER", action: "NUKE_BOSS", weapon: "laser_cannon", damage: 450000, spawnCount: 12, durationSec: 110, label: "Planet Impact" },
  { id: "g-interstellar", matchType: "name", matchValue: "interstellar", icon: "interstellar.webp", enabled: false, side: "PLAYER", action: "NUKE_BOSS", weapon: "laser_cannon", damage: 600000, spawnCount: 14, durationSec: 120, label: "Interstellar Strike" },
  { id: "g-phoenix", matchType: "name", matchValue: "phoenix", icon: "phoenix.webp", enabled: false, side: "PLAYER", action: "METEOR_STRIKE", weapon: "laser_cannon", damage: 1100000, spawnCount: 15, durationSec: 120, label: "Phoenix Rebirth" },
  { id: "g-jet", matchType: "name", matchValue: "private jet", icon: "private-jet.webp", enabled: false, side: "PLAYER", action: "NUKE_BOSS", weapon: "rocket", damage: 1400000, spawnCount: 16, durationSec: 120, label: "Jet Air Strike" },
  { id: "g-lion", matchType: "name", matchValue: "lion", icon: "lion.webp", enabled: false, side: "PLAYER", action: "NUKE_BOSS", weapon: "laser_cannon", damage: 2200000, spawnCount: 18, durationSec: 120, label: "Lion King Nuke" },

  // Fallback Coin Rules (untuk gift lain di luar 16 aktif)
  { id: "rule-fallback-high", matchType: "minCoins", matchValue: "500", icon: "tiktok-universe.webp", enabled: true, side: "PLAYER", action: "NUKE_BOSS", weapon: "laser_cannon", damage: 250000, spawnCount: 10, durationSec: 90, label: "Big Gift Nuke (500+)" },
  { id: "rule-fallback-mid", matchType: "minCoins", matchValue: "50", icon: "fireworks.webp", enabled: true, side: "PLAYER", action: "METEOR_STRIKE", weapon: "minigun", damage: 25000, spawnCount: 5, durationSec: 65, label: "Mid Gift Meteor (50+)" },
  { id: "rule-fallback-low", matchType: "minCoins", matchValue: "1", icon: "heart.webp", enabled: true, side: "PLAYER", action: "SPAWN_SOLDIER", weapon: "smg", damage: 1200, spawnCount: 2, durationSec: 50, label: "Small Gift Trooper (1+)" }
];

const DEFAULT_CONFIG = {
  damagePerComment: 35,
  autoBattle: true,
  showRunningText: true,
  musicEnabled: true,
  presetVersion: 3,
  musicVolume: 0.5,
  bossAttackSec: 4.5,
  stickmanBaseHp: 120,
  bossSkills: {
    enabled: true,
    intervalSec: 20,
    durationSec: 6,
    healPercent: 8,
    skills: ["HEAL", "ATK_SPEED", "INVULNERABLE"]
  },
  squad: {
    maxActive: 99999,
    baseAttackMs: 700,
    feverMultiplier: 2.0
  },
  milestones: {
    like: {
      target: 100,
      damagePerEvent: 8,
      action: "FEVER_MODE",
      weapon: "smg",
      spawnCount: 2,
      durationSec: 20,
      bonusDamage: 1200,
      label: "LIKE RUSH"
    },
    follow: {
      target: 1,
      damagePerEvent: 250,
      action: "SPAWN_SQUAD",
      weapon: "shotgun",
      spawnCount: 2,
      durationSec: 45,
      bonusDamage: 900,
      label: "FOLLOW SQUAD"
    },
    share: {
      target: 1,
      damagePerEvent: 350,
      action: "LASER_BEAM",
      weapon: "assault_rifle",
      spawnCount: 2,
      durationSec: 45,
      bonusDamage: 1500,
      label: "SHARE LASER"
    }
  },
  giftRules: ALL_GIFT_PRESETS
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function readNote() {
  try {
    const value = JSON.parse(fs.readFileSync(NOTE_FILE, "utf8"));
    return {
      text: String(value.text || "").slice(0, 3000),
      visible: value.visible !== false,
      pinned: value.pinned !== false,
      ticker: value.ticker === true
    };
  } catch {
    return { ...DEFAULT_NOTE };
  }
}

function readConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    const merged = clone(DEFAULT_CONFIG);
    if (Number.isFinite(Number(raw.damagePerComment))) merged.damagePerComment = Math.max(1, Number(raw.damagePerComment));
    if (typeof raw.autoBattle === "boolean") merged.autoBattle = raw.autoBattle;
    if (typeof raw.showRunningText === "boolean") merged.showRunningText = raw.showRunningText;
    if (typeof raw.musicEnabled === "boolean") merged.musicEnabled = raw.musicEnabled;
    if (Number.isFinite(Number(raw.bossAttackSec))) merged.bossAttackSec = Math.max(1.5, Math.min(20, Number(raw.bossAttackSec)));
    if (Number.isFinite(Number(raw.stickmanBaseHp))) merged.stickmanBaseHp = Math.max(30, Math.min(5000, Number(raw.stickmanBaseHp)));
    if (raw.bossSkills && typeof raw.bossSkills === "object") {
      merged.bossSkills = {
        enabled: raw.bossSkills.enabled !== false,
        intervalSec: Math.max(5, Math.min(120, Number(raw.bossSkills.intervalSec || 20))),
        durationSec: Math.max(2, Math.min(30, Number(raw.bossSkills.durationSec || 6))),
        healPercent: Math.max(1, Math.min(50, Number(raw.bossSkills.healPercent || 8))),
        skills: Array.isArray(raw.bossSkills.skills) && raw.bossSkills.skills.length
          ? raw.bossSkills.skills.filter(s => ["HEAL", "ATK_SPEED", "INVULNERABLE"].includes(s))
          : ["HEAL", "ATK_SPEED", "INVULNERABLE"]
      };
    }
    if (raw.squad && typeof raw.squad === "object") {
      merged.squad.maxActive = Math.max(4, Math.min(99999, Number((Number(raw.presetVersion || 1) < 3 && Number(raw.squad.maxActive) === 999) ? 99999 : (raw.squad.maxActive || 99999))));
      merged.squad.baseAttackMs = Math.max(250, Math.min(2000, Number(raw.squad.baseAttackMs || 700)));
      merged.squad.feverMultiplier = Math.max(1, Math.min(5, Number(raw.squad.feverMultiplier || 2)));
    }
    if (raw.milestones && typeof raw.milestones === "object") {
      for (const k of ["like", "follow", "share"]) {
        if (raw.milestones[k]) {
          merged.milestones[k] = {
            ...merged.milestones[k],
            ...raw.milestones[k],
            target: Math.max(1, Number(raw.milestones[k].target || merged.milestones[k].target)),
            damagePerEvent: Math.max(0, Number(raw.milestones[k].damagePerEvent ?? merged.milestones[k].damagePerEvent)),
            bonusDamage: Math.max(0, Number(raw.milestones[k].bonusDamage ?? merged.milestones[k].bonusDamage)),
            spawnCount: Math.max(1, Math.min(20, Number(raw.milestones[k].spawnCount || 1))),
            durationSec: Math.max(3, Math.min(180, Number(raw.milestones[k].durationSec || 20)))
          };
        }
      }
    }
    if (Number(raw.presetVersion || 1) >= 2 && Array.isArray(raw.giftRules) && raw.giftRules.length > 0) {
      merged.giftRules = raw.giftRules.map((r, i) => ({
        id: String(r.id || `rule-${i}-${Date.now()}`),
        matchType: r.matchType === "minCoins" ? "minCoins" : "name",
        matchValue: String(r.matchValue || "").trim(),
        icon: String(r.icon || "rose.webp"),
        enabled: r.enabled !== false,
        side: r.side === "MONSTER" ? "MONSTER" : "PLAYER",
        action: String(r.action || "SPAWN_SOLDIER"),
        weapon: String(r.weapon || "smg"),
        damage: Math.max(0, Number(r.damage ?? 250)),
        spawnCount: Math.max(1, Math.min(20, Number(r.spawnCount || 1))),
        durationSec: Math.max(3, Math.min(180, Number(r.durationSec || 45))),
        label: String(r.label || "Custom Gift").slice(0, 48)
      }));
    }
    return merged;
  } catch {
    return clone(DEFAULT_CONFIG);
  }
}

let warConfig = readConfig();

const state = {
  boss: getBossProfile(1),
  viewers: 0,
  likes: 0,
  follows: 0,
  shares: 0,
  comments: 0,
  giftCoins: 0,
  totalDamage: 0,
  bossesDefeated: 0,
  milestoneProgress: { like: 0, follow: 0, share: 0 },
  milestoneCycles: { like: 0, follow: 0, share: 0 },
  chats: [],
  privateChats: [],
  gifts: [],
  recentViewers: [],
  note: readNote()
};

let chatSequence = 0;
let giftSequence = 0;
const clients = new Set();

function broadcast(payload) {
  const message = JSON.stringify(payload);
  for (const client of clients) {
    if (client.readyState === 1) {
      try { client.send(message); } catch {}
    }
  }
}

function sendStats() {
  broadcast({
    type: "war-stats",
    viewers: state.viewers,
    likes: state.likes,
    follows: state.follows,
    shares: state.shares,
    comments: state.comments,
    giftCoins: state.giftCoins,
    totalDamage: state.totalDamage,
    bossesDefeated: state.bossesDefeated,
    milestoneProgress: state.milestoneProgress,
    milestoneCycles: state.milestoneCycles
  });
}

function applyDamage(amount, meta = {}) {
  const dmg = Math.max(0, Math.round(Number(amount) || 0));
  if (!dmg) return;

  if (Date.now() < (state.boss.invulnerableUntil || 0) && !meta.bypassShield) {
    if (!meta.silent) {
      broadcast({ type: "war-blocked", username: meta.username || "squad", label: meta.label || "BLOCKED!" });
    }
    return;
  }

  state.totalDamage += dmg;
  state.boss.hp = Math.max(0, state.boss.hp - dmg);

  broadcast({
    type: "war-attack",
    damage: dmg,
    silent: !!meta.silent,
    username: meta.username || "squad",
    source: meta.source || "attack",
    weapon: meta.weapon || "pistol",
    action: meta.action || "HIT",
    icon: meta.icon || null,
    label: meta.label || "",
    spawnCount: meta.spawnCount || 0,
    durationSec: meta.durationSec || 0,
    bossHp: state.boss.hp,
    bossMaxHp: state.boss.maxHp
  });

  if (state.boss.hp <= 0) {
    const defeated = { ...state.boss };
    state.bossesDefeated += 1;
    const nextLevel = state.boss.level >= 100 ? 1 : state.boss.level + 1;
    state.boss = getBossProfile(nextLevel);
    broadcast({
      type: "war-boss-defeated",
      defeated,
      killer: meta.username || "squad",
      nextBoss: state.boss,
      bossesDefeated: state.bossesDefeated
    });
  }
  if (!meta.silent) sendStats();
}

function applyBossSupport({ action, value, durationSec, username, icon, label }) {
  const now = Date.now();
  const durMs = Math.max(2000, Number(durationSec || 6) * 1000);
  if (action === "BOSS_HEAL" || action === "HEAL") {
    const healAmt = Math.max(10, Math.round(Number(value) || 0));
    state.boss.hp = Math.min(state.boss.maxHp, state.boss.hp + healAmt);
    broadcast({
      type: "war-boss-support", action: "HEAL", amount: healAmt,
      bossHp: state.boss.hp, bossMaxHp: state.boss.maxHp,
      username: username || "BOSS", icon: icon || null, label: label || `BOSS HEAL +${healAmt}`
    });
  } else if (action === "BOSS_SHIELD" || action === "INVULNERABLE") {
    state.boss.invulnerableUntil = Math.max(state.boss.invulnerableUntil || 0, now + durMs);
    broadcast({
      type: "war-boss-support", action: "INVULNERABLE", until: state.boss.invulnerableUntil,
      durationSec: Math.round(durMs / 1000), bossHp: state.boss.hp, bossMaxHp: state.boss.maxHp,
      username: username || "BOSS", icon: icon || null, label: label || "BOSS KEBAL!"
    });
  } else if (action === "BOSS_FRENZY" || action === "ATK_SPEED") {
    state.boss.frenzyUntil = Math.max(state.boss.frenzyUntil || 0, now + durMs);
    broadcast({
      type: "war-boss-support", action: "ATK_SPEED", until: state.boss.frenzyUntil,
      durationSec: Math.round(durMs / 1000), bossHp: state.boss.hp, bossMaxHp: state.boss.maxHp,
      username: username || "BOSS", icon: icon || null, label: label || "BOSS ATK SPEED x2!"
    });
  } else if (action === "BOSS_SMITE") {
    broadcast({
      type: "war-boss-support", action: "BOSS_SMITE", amount: Math.max(20, Number(value) || 60),
      bossHp: state.boss.hp, bossMaxHp: state.boss.maxHp,
      username: username || "BOSS", icon: icon || null, label: label || "BOSS SMITE SQUAD!"
    });
  }
}

let lastBossSkillAt = Date.now();
let lastSkillIdx = -1;
setInterval(() => {
  if (!warConfig.autoBattle || !warConfig.bossSkills?.enabled || clients.size === 0) return;
  const intervalMs = Math.max(5000, Number(warConfig.bossSkills.intervalSec || 20) * 1000);
  const now = Date.now();
  if (now - lastBossSkillAt < intervalMs) return;
  const pool = warConfig.bossSkills.skills || [];
  if (pool.length === 0) return;
  lastBossSkillAt = now;
  lastSkillIdx = (lastSkillIdx + 1) % pool.length;
  const skill = pool[lastSkillIdx];
  const healVal = Math.round(state.boss.maxHp * ((warConfig.bossSkills.healPercent || 8) / 100));
  applyBossSupport({
    action: skill, value: healVal, durationSec: warConfig.bossSkills.durationSec || 6,
    username: state.boss.name,
    label: skill === "HEAL" ? `SKILL: HEAL +${healVal}` : skill === "INVULNERABLE" ? "SKILL: KEBAL!" : "SKILL: ATK SPEED!"
  });
}, 1000).unref?.();

function checkMilestone(kind, delta, username) {
  const cfg = warConfig.milestones[kind];
  if (!cfg) return;
  state.milestoneProgress[kind] += delta;
  const target = Math.max(1, Number(cfg.target) || 1);
  let triggered = 0;
  while (state.milestoneProgress[kind] >= target) {
    state.milestoneProgress[kind] -= target;
    triggered += 1;
    state.milestoneCycles[kind] += 1;
  }
  if (triggered > 0) {
    const bonusDmg = (cfg.bonusDamage || 0) * triggered;
    broadcast({
      type: "war-milestone",
      kind,
      cycle: state.milestoneCycles[kind],
      label: cfg.label || kind.toUpperCase(),
      action: cfg.action,
      weapon: cfg.weapon,
      spawnCount: Math.min(15, (cfg.spawnCount || 1) * triggered),
      durationSec: cfg.durationSec || 20,
      username: username || "viewer",
      bonusDamage: bonusDmg
    });
    if (bonusDmg > 0) {
      applyDamage(bonusDmg, {
        username,
        source: `milestone-${kind}`,
        weapon: cfg.weapon,
        action: cfg.action,
        label: `${cfg.label} #${state.milestoneCycles[kind]}`,
        spawnCount: Math.min(15, (cfg.spawnCount || 1) * triggered),
        durationSec: cfg.durationSec || 20
      });
    }
  }
}

function registerViewer(viewer = {}) {
  const username = String(viewer.username || "").trim().slice(0, 40);
  if (!username) return;
  const key = username.toLowerCase();
  const entry = { username, avatar: viewer.avatar || null, seenAt: Date.now() };
  const idx = state.recentViewers.findIndex(v => v.username.toLowerCase() === key);
  const isNew = idx < 0;
  if (idx >= 0) state.recentViewers.splice(idx, 1);
  state.recentViewers.push(entry);
  if (state.recentViewers.length > 200) state.recentViewers.shift();
  // 1 viewer -> spawn 1 stickman character!
  broadcast({ type: "viewer", viewer: entry, isNew });
}

function handleChat(chat) {
  const entry = {
    id: chat.id || `chat-${Date.now()}-${++chatSequence}`,
    username: String(chat.username || "viewer").slice(0, 40),
    message: String(chat.message || "").slice(0, 300),
    createdAt: Date.now()
  };
  if (!entry.message) return null;
  state.chats.push(entry);
  if (state.chats.length > 20) state.chats.shift();
  state.comments += 1;
  registerViewer({ username: entry.username });
  broadcast({ type: "chat", chat: entry });
  applyDamage(warConfig.damagePerComment || 35, {
    username: entry.username,
    source: "comment",
    weapon: "pistol",
    action: "SPAWN_SOLDIER",
    spawnCount: 1,
    durationSec: 45
  });
  return entry.id;
}

function handleLike(like = {}) {
  const count = Math.max(1, Number(like.count) || 1);
  const username = String(like.username || "viewer").slice(0, 40);
  state.likes += count;
  registerViewer({ username });
  const perLike = Number(warConfig.milestones.like?.damagePerEvent ?? 8);
  if (perLike > 0) {
    applyDamage(count * perLike, { username, source: "like", weapon: "pistol", action: "HIT" });
  }
  checkMilestone("like", count, username);
  sendStats();
  return { username, count, total: state.likes };
}

function handleFollow(follow = {}) {
  const username = String(follow.username || "viewer").slice(0, 40);
  state.follows += 1;
  registerViewer({ username });
  const dmg = Number(warConfig.milestones.follow?.damagePerEvent ?? 250);
  applyDamage(dmg, {
    username,
    source: "follow",
    weapon: warConfig.milestones.follow?.weapon || "shotgun",
    action: "SPAWN_SOLDIER",
    spawnCount: 1,
    durationSec: 45,
    label: "FOLLOW!"
  });
  checkMilestone("follow", 1, username);
  sendStats();
  return { username, total: state.follows };
}

function handleShare(share = {}) {
  const username = String(share.username || "viewer").slice(0, 40);
  state.shares += 1;
  registerViewer({ username });
  const dmg = Number(warConfig.milestones.share?.damagePerEvent ?? 350);
  applyDamage(dmg, {
    username,
    source: "share",
    weapon: warConfig.milestones.share?.weapon || "assault_rifle",
    action: "SPAWN_SOLDIER",
    spawnCount: 1,
    durationSec: 45,
    label: "SHARE!"
  });
  checkMilestone("share", 1, username);
  sendStats();
  return { username, total: state.shares };
}

function matchGiftRule(name, totalCoins) {
  const lower = String(name || "").toLowerCase().replace(/[-_]/g, " ");
  for (const r of warConfig.giftRules) {
    if (r.enabled === false) continue;
    if (r.matchType === "name" && r.matchValue) {
      const needle = r.matchValue.toLowerCase().replace(/[-_]/g, " ");
      if (lower.includes(needle)) return r;
    }
  }
  const coinRules = warConfig.giftRules
    .filter(r => r.matchType === "minCoins")
    .sort((a, b) => Number(b.matchValue || 0) - Number(a.matchValue || 0));
  for (const r of coinRules) {
    if (totalCoins >= Number(r.matchValue || 0)) return r;
  }
  return null;
}

function handleGift(gift = {}) {
  const count = Math.max(1, Number(gift.count) || 1);
  const diamonds = Math.max(0, Number(gift.diamonds) || 0);
  const totalCoins = Math.max(1, diamonds) * count;
  const username = String(gift.username || "viewer").slice(0, 40);
  const name = String(gift.name || "TikTok Gift").slice(0, 100);

  state.giftCoins += totalCoins;
  const entry = {
    id: gift.id || `gift-${Date.now()}-${++giftSequence}`,
    username,
    name,
    count,
    diamonds,
    totalCoins,
    time: new Date().toLocaleTimeString("id-ID")
  };
  state.gifts.push(entry);
  if (state.gifts.length > 25) state.gifts.shift();
  registerViewer({ username });

  const rule = matchGiftRule(name, totalCoins);
  const side = rule?.side === "MONSTER" ? "MONSTER" : "PLAYER";
  const val = rule ? Math.round(rule.damage * Math.max(1, count * 0.6)) : totalCoins * 150;
  const action = rule ? rule.action : "SPAWN_SOLDIER";
  const weapon = rule ? rule.weapon : "smg";
  const icon = rule ? rule.icon : "rose.webp";
  const spawnCount = rule ? Math.min(20, rule.spawnCount * Math.min(3, count)) : 1;
  const durationSec = rule ? rule.durationSec : 45;
  const label = rule ? rule.label : `${name} x${count}`;

  broadcast({
    type: "gift",
    gift: { ...entry, icon, side, action, weapon, label }
  });

  if (side === "MONSTER") {
    applyBossSupport({ action, value: val, durationSec, username, icon, label: `${label} (${username})` });
    sendStats();
  } else {
    applyDamage(val, {
      username,
      source: "gift",
      weapon,
      action,
      icon,
      label: `${name} x${count}`,
      spawnCount,
      durationSec
    });
  }
  return entry;
}

global.onTikTokComment = ({ username, message }) => handleChat({ username, message });
global.onTikTokGift = gift => handleGift(gift);
global.onTikTokLike = like => handleLike(like);
global.onTikTokFollow = follow => handleFollow(follow);
global.onTikTokShare = share => handleShare(share);
global.onTikTokViewer = viewer => registerViewer(viewer);
global.updateViewers = viewers => {
  state.viewers = Math.max(0, Number(viewers) || 0);
  sendStats();
};

function sendJson(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

function readBody(req, max = 64000) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > max) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); }
      catch { reject(new Error("Invalid JSON")); }
    });
    req.on("error", reject);
  });
}

const MIME_TYPES = {
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".json": "application/json; charset=utf-8"
};

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }

  const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
  const route = url.pathname;

  if (route === "/health" && req.method === "GET") {
    return sendJson(res, 200, {
      status: "running",
      version: "7.11.0",
      mode: "war",
      bossLevel: state.boss.level,
      bossHp: state.boss.hp,
      bossMaxHp: state.boss.maxHp,
      viewers: state.viewers,
      likes: state.likes,
      follows: state.follows,
      shares: state.shares,
      giftCoins: state.giftCoins
    });
  }

  if (route === "/api/war/state" && req.method === "GET") return sendJson(res, 200, { state, config: warConfig });
  if (route === "/api/war/config" && req.method === "GET") return sendJson(res, 200, warConfig);
  if (route === "/api/war/config" && req.method === "POST") {
    try {
      const input = await readBody(req, 128000);
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(input, null, 2), "utf8");
      warConfig = readConfig();
      broadcast({ type: "war-config", config: warConfig });
      return sendJson(res, 200, { success: true, config: warConfig });
    } catch (error) {
      return sendJson(res, 400, { success: false, error: error.message });
    }
  }

  if (route === "/api/war/boss/level" && req.method === "POST") {
    try {
      const input = await readBody(req);
      state.boss = getBossProfile(input.level);
      broadcast({ type: "war-boss-update", boss: state.boss });
      return sendJson(res, 200, { success: true, boss: state.boss });
    } catch (error) {
      return sendJson(res, 400, { success: false, error: error.message });
    }
  }

  if (route === "/api/war/reset" && req.method === "POST") {
    state.boss = getBossProfile(1);
    state.likes = 0;
    state.follows = 0;
    state.shares = 0;
    state.comments = 0;
    state.giftCoins = 0;
    state.totalDamage = 0;
    state.bossesDefeated = 0;
    state.milestoneProgress = { like: 0, follow: 0, share: 0 };
    state.milestoneCycles = { like: 0, follow: 0, share: 0 };
    state.chats = [];
    state.gifts = [];
    broadcast({ type: "war-init", state, config: warConfig });
    return sendJson(res, 200, { success: true });
  }

  if (route === "/api/war/gifts-catalog" && req.method === "GET") {
    try {
      const files = fs.readdirSync(path.join(ASSETS_DIR, "gifts")).filter(f => f.endsWith(".webp")).sort();
      return sendJson(res, 200, { icons: files });
    } catch {
      return sendJson(res, 200, { icons: [] });
    }
  }

  if (route === "/api/tiktok/status" && req.method === "GET") return sendJson(res, 200, tiktok.getStatus());
  if (route === "/api/tiktok/start" && req.method === "POST") {
    try { return sendJson(res, 200, await tiktok.start()); }
    catch (error) { return sendJson(res, 502, { success: false, error: error.message, status: tiktok.getStatus() }); }
  }
  if (route === "/api/tiktok/stop" && req.method === "POST") {
    try { return sendJson(res, 200, await tiktok.stop()); }
    catch (error) { return sendJson(res, 500, { success: false, error: error.message }); }
  }

  if (route === "/api/test" && req.method === "POST") {
    const names = ["budi_99", "siti_gaming", "rizky_live", "nanda_chan", "agus_war", "dian_ku"];
    const msgs = ["Serang bos!", "Gas tembak terus!", "Ayo ratakan!", "Keren senjatanya!", "Bantu tap layar guys!"];
    const chat = {
      username: names[Math.floor(Math.random() * names.length)],
      message: msgs[Math.floor(Math.random() * msgs.length)]
    };
    handleChat(chat);
    return sendJson(res, 200, { success: true, chat });
  }
  if (route === "/api/test/like" && req.method === "POST") {
    const input = await readBody(req).catch(() => ({}));
    return sendJson(res, 200, { success: true, like: handleLike({ username: input.username || "tap_viewer", count: Number(input.count || 25) }) });
  }
  if (route === "/api/test/follow" && req.method === "POST") {
    const input = await readBody(req).catch(() => ({}));
    return sendJson(res, 200, { success: true, follow: handleFollow({ username: input.username || "new_follower" }) });
  }
  if (route === "/api/test/share" && req.method === "POST") {
    const input = await readBody(req).catch(() => ({}));
    return sendJson(res, 200, { success: true, share: handleShare({ username: input.username || "sharer_pro" }) });
  }
  if (route === "/api/test/gift" && req.method === "POST") {
    const input = await readBody(req).catch(() => ({}));
    const gift = handleGift({
      username: input.username || "sultan_viewer",
      name: input.name || "Rose",
      count: Number(input.count || 1),
      diamonds: Number(input.diamonds || 1)
    });
    return sendJson(res, 200, { success: true, gift });
  }

  if (route === "/api/note" && req.method === "GET") return sendJson(res, 200, state.note);
  if (route === "/api/note" && req.method === "POST") {
    try {
      const input = await readBody(req, 5000);
      state.note = {
        text: String(input.text || "").slice(0, 3000),
        visible: input.visible !== false,
        pinned: input.pinned !== false,
        ticker: input.ticker === true
      };
      fs.writeFileSync(NOTE_FILE, JSON.stringify(state.note, null, 2), "utf8");
      broadcast({ type: "note", note: state.note });
      return sendJson(res, 200, { success: true, note: state.note });
    } catch (error) { return sendJson(res, 400, { success: false, error: error.message }); }
  }

  if (route === "/api/private-chat" && req.method === "POST") {
    try {
      const input = await readBody(req, 3000);
      const message = String(input.message || "").trim().slice(0, 1000);
      if (!message) return sendJson(res, 400, { success: false, error: "Message required" });
      const userEntry = { role: "USER", text: message, time: Date.now() };
      state.privateChats.push(userEntry);
      const reply = await gemini.generatePrivateReply({ message, history: input.history || [] });
      const aiEntry = { role: "AI", text: reply, time: Date.now() };
      state.privateChats.push(aiEntry);
      if (state.privateChats.length > 60) state.privateChats.splice(0, state.privateChats.length - 60);
      return sendJson(res, 200, { success: true, user: userEntry, reply });
    } catch (error) { return sendJson(res, 502, { success: false, error: error.message }); }
  }

  if (route.startsWith("/assets/")) {
    const rel = path.normalize(route.replace(/^\/assets\//, "")).replace(/^(\.\.(\/|\\|$))+/, "");
    const target = path.join(ASSETS_DIR, rel);
    if (!target.startsWith(ASSETS_DIR) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404).end("Not found");
      return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    return fs.createReadStream(target).pipe(res);
  }

  if (route === "/overlay" || route === "/overlay.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(fs.readFileSync(path.join(__dirname, "overlay.html")));
  }

  const staticAssets = {
    "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
    "/sw.js": ["sw.js", "application/javascript; charset=utf-8"],
    "/icon.svg": ["icon.svg", "image/svg+xml"]
  };
  if (staticAssets[route]) {
    const [file, type] = staticAssets[route];
    res.writeHead(200, { "Content-Type": type, "Cache-Control": file === "sw.js" ? "no-cache" : "public, max-age=86400" });
    return res.end(fs.readFileSync(path.join(__dirname, file)));
  }

  if (route === "/" || route === "/index.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(fs.readFileSync(path.join(__dirname, "index.html")));
  }

  res.writeHead(404).end("Not found");
});

const wss = new WebSocketServer({ server });
wss.on("connection", ws => {
  clients.add(ws);
  ws.send(JSON.stringify({ type: "war-init", state, config: warConfig }));
  ws.on("message", raw => {
    try {
      const m = JSON.parse(String(raw || "{}"));
      if (m.type === "client-damage") {
        const dmg = Math.min(250000, Math.max(0, Number(m.damage) || 0));
        if (dmg > 0) applyDamage(dmg, { silent: true, username: "squad", source: "squad-fire" });
      }
    } catch {}
  });
  ws.on("close", () => clients.delete(ws));
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`ZAV WAR V7.11.0 running at http://127.0.0.1:${PORT}`);
  console.log("Max 99999 Stickmen, 1-2h Balance, All 38 Gifts, Top Running Text & 20% BGM ready.");
});
