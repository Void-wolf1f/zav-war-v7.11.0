const ACCOUNTS = [
  "zav_foods.rec",
  "______zav"
];

let connection = null;
let activeUsername = null;
let status = "DISCONNECTED";
let monitor = null;
let scanning = false;
let lifecycle = 0;
const seenComments = new Set();
const seenGifts = new Set();
const seenFollows = new Set();
const seenShares = new Set();

function remember(set, id, limit = 1000) {
  if (!id) return false;
  const key = String(id);
  if (set.has(key)) return true;
  set.add(key);
  if (set.size > limit) {
    const first = set.values().next().value;
    set.delete(first);
  }
  return false;
}

function pickAvatar(user) {
  const urls = user?.profilePicture?.url || user?.profilePictureUrls || user?.avatarThumb?.urlList;
  if (Array.isArray(urls) && urls.length) return String(urls[0]);
  if (typeof user?.profilePictureUrl === "string") return user.profilePictureUrl;
  return null;
}

function emitViewer(user) {
  if (!user || typeof global.onTikTokViewer !== "function") return;
  const username = user?.displayId || user?.uniqueId || user?.nickname;
  if (!username) return;
  global.onTikTokViewer({
    username: String(username).slice(0, 40),
    avatar: pickAvatar(user)
  });
}

async function connectAccount(username, conn, WebcastEvent, ControlEvent) {
  if (ControlEvent?.ERROR) conn.on(ControlEvent.ERROR, error => {
    console.error("[TIKTOK ERROR]", error?.message || error);
  });

  if (ControlEvent?.DISCONNECTED) conn.on(ControlEvent.DISCONNECTED, () => {
    if (connection !== conn) return;
    console.log("[TIKTOK] Disconnected:", username);
    connection = null;
    activeUsername = null;
    status = "DISCONNECTED";
  });

  conn.on(WebcastEvent.ROOM_USER || "roomUser", event => {
    const raw = event?.total ?? event?.data?.total ?? event?.roomUser?.total;
    const viewers = Number(String(raw ?? "").replace(/,/g, "").trim());
    if (Number.isFinite(viewers) && viewers >= 0 && typeof global.updateViewers === "function") {
      global.updateViewers(viewers);
    }
    const top = event?.topViewers || event?.ranks || event?.data?.topViewers;
    if (Array.isArray(top)) {
      for (const item of top.slice(0, 12)) {
        emitViewer(item?.user || item);
      }
    }
  });

  conn.on(WebcastEvent.MEMBER || "member", event => {
    emitViewer(event?.user || event);
  });

  conn.on(WebcastEvent.CHAT || "chat", event => {
    const msgId = event?.event?.msgId || event?.common?.msgId || event?.msgId;
    if (remember(seenComments, msgId)) return;
    const uname = event?.user?.displayId || event?.user?.uniqueId || event?.user?.nickname || "viewer";
    const message = String(event?.content || event?.comment || "").trim();
    if (!message) return;
    emitViewer(event?.user);
    console.log(`[TIKTOK CHAT] ${uname}: ${message}`);
    if (typeof global.onTikTokComment === "function") global.onTikTokComment({ username: uname, message });
  });

  conn.on(WebcastEvent.GIFT || "gift", event => {
    const gift = event?.gift || event?.extendedGiftInfo || event?.giftDetails || {};
    const giftType = Number(gift?.type ?? event?.giftType ?? event?.giftDetails?.giftType);
    const repeatEnd = event?.repeatEnd === true || event?.repeatEnd === 1 || event?.repeatEnd === "1";
    if (giftType === 1 && !repeatEnd) return;

    const transactionId = event?.event?.msgId || event?.common?.msgId || event?.msgId || event?.transactionId;
    if (remember(seenGifts, transactionId)) return;

    const uname = event?.user?.displayId || event?.user?.uniqueId || event?.user?.nickname || "viewer";
    const name = gift?.name || gift?.giftName || event?.giftName || `Gift #${event?.giftId ?? "unknown"}`;
    const count = Math.max(1, Number(event?.repeatCount) || 1);
    const diamonds = Number(gift?.diamondCount ?? event?.diamondCount ?? event?.extendedGiftInfo?.diamondCount ?? 0);

    emitViewer(event?.user);
    const payload = { username: uname, name, count, diamonds, giftId: event?.giftId ?? null };
    console.log("[TIKTOK GIFT]", payload);
    if (typeof global.onTikTokGift === "function") global.onTikTokGift(payload);
  });

  conn.on(WebcastEvent.LIKE || "like", event => {
    const uname = event?.user?.displayId || event?.user?.uniqueId || event?.user?.nickname || "viewer";
    const count = Math.max(1, Number(event?.likeCount ?? event?.count ?? 1) || 1);
    emitViewer(event?.user);
    if (typeof global.onTikTokLike === "function") global.onTikTokLike({ username: uname, count });
  });

  conn.on(WebcastEvent.FOLLOW || "follow", event => {
    const uname = event?.user?.displayId || event?.user?.uniqueId || event?.user?.nickname || "viewer";
    const key = event?.event?.msgId || event?.common?.msgId || `follow:${uname.toLowerCase()}:${Math.floor(Date.now() / 5000)}`;
    if (remember(seenFollows, key)) return;
    emitViewer(event?.user);
    console.log(`[TIKTOK FOLLOW] ${uname}`);
    if (typeof global.onTikTokFollow === "function") global.onTikTokFollow({ username: uname });
  });

  conn.on(WebcastEvent.SHARE || "share", event => {
    const uname = event?.user?.displayId || event?.user?.uniqueId || event?.user?.nickname || "viewer";
    const key = event?.event?.msgId || event?.common?.msgId || `share:${uname.toLowerCase()}:${Math.floor(Date.now() / 5000)}`;
    if (remember(seenShares, key)) return;
    emitViewer(event?.user);
    console.log(`[TIKTOK SHARE] ${uname}`);
    if (typeof global.onTikTokShare === "function") global.onTikTokShare({ username: uname });
  });

  await conn.connect();
  connection = conn;
  activeUsername = username;
  status = "CONNECTED";
  console.log("[TIKTOK] Connected to:", username);
}

async function scanAccounts() {
  if (scanning || !monitor || connection) return;
  const scanToken = lifecycle; scanning = true;
  status = "CHECKING";

  try {
    const { TikTokLiveConnection, WebcastEvent, ControlEvent } = await import("tiktok-live-connector");

    for (const username of ACCOUNTS) {
      if (!monitor || connection) break;
      try {
        console.log("[AUTO SCAN] Checking:", username);
        const conn = new TikTokLiveConnection(username, {});
        const live = await conn.fetchIsLive();
        if (!monitor || scanToken !== lifecycle) { try { await conn.disconnect(); } catch {} break; }
        if (!live) {
          console.log("[AUTO SCAN] Offline:", username);
          continue;
        }
        console.log("[AUTO SCAN] LIVE FOUND:", username);
        if (!monitor || scanToken !== lifecycle) { try { await conn.disconnect(); } catch {} break; }
        await connectAccount(username, conn, WebcastEvent, ControlEvent);
        break;
      } catch (error) {
        console.error("[AUTO SCAN]", username, error.message);
      }
    }

    if (!connection && monitor) {
      status = "OFFLINE";
      console.log("[AUTO SCAN] No live account found.");
    }
  } finally {
    scanning = false;
  }
}

async function start() {
  if (monitor) {
    return { success: true, status, username: activeUsername, monitoring: true, accounts: ACCOUNTS };
  }
  lifecycle++; monitor = true;
  await scanAccounts();
  monitor = setInterval(scanAccounts, 30000);
  return { success: true, status, username: activeUsername, monitoring: true, accounts: ACCOUNTS };
}

async function stop() {
  lifecycle++;
  if (monitor && monitor !== true) clearInterval(monitor);
  monitor = null;
  const oldConnection = connection;
  connection = null;
  activeUsername = null;
  status = "DISCONNECTED";
  if (oldConnection) {
    try { await oldConnection.disconnect(); }
    catch (error) { console.error("[TIKTOK STOP]", error.message); }
  }
  return { success: true, status };
}

function getStatus() {
  return { status, username: activeUsername, accounts: ACCOUNTS, monitoring: !!monitor };
}

module.exports = { start, stop, getStatus };
