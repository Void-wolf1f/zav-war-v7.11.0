#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
DST="$HOME/zav-live"
STAMP="$(date +%Y%m%d_%H%M%S)"
BACKUP="$HOME/zav-live-backup-v7.12.0-$STAMP"
FILES=(index.html server.js tiktok.js manifest.webmanifest sw.js icon.svg overlay.html)
LEGACY_FILES=(gemini.js)
echo "===== ZAV WAR V7.12.0 INSTALLER ====="
[ -d "$DST" ] || { echo "[ERROR] ~/zav-live tidak ditemukan."; exit 1; }
[ -f "$DST/server.js" ] || { echo "[ERROR] server.js proyek aktif tidak ditemukan."; exit 1; }
mkdir -p "$BACKUP"
for f in "${FILES[@]}" "${LEGACY_FILES[@]}"; do [ ! -f "$DST/$f" ] || cp -p "$DST/$f" "$BACKUP/$f"; done
[ ! -d "$DST/assets" ] || cp -rp "$DST/assets" "$BACKUP/assets"
rollback(){
  echo "[ROLLBACK] Memulihkan file aplikasi..."
  for f in "${FILES[@]}" "${LEGACY_FILES[@]}"; do if [ -f "$BACKUP/$f" ]; then cp -p "$BACKUP/$f" "$DST/$f"; fi; done
  if [ -d "$BACKUP/assets" ]; then rm -rf "$DST/assets"; cp -rp "$BACKUP/assets" "$DST/assets"; fi
}
for f in "${FILES[@]}"; do cp -f "$SRC/$f" "$DST/$f"; done
rm -f "$DST/gemini.js"
mkdir -p "$DST/assets"
cp -rf "$SRC/assets/"* "$DST/assets/"
node --check "$DST/server.js"
node --check "$DST/tiktok.js"
if command -v curl >/dev/null 2>&1; then
  pkill -f '[n]ode server.js' 2>/dev/null || true
  sleep 1
  (cd "$DST" && nohup node server.js > server.log 2>&1 &)
  OK=0
  for n in $(seq 1 15); do
    if curl -fsS http://127.0.0.1:8787/health 2>/dev/null | grep -q '"version":"7.12.0"'; then OK=1; break; fi
    sleep 1
  done
  if [ "$OK" -ne 1 ]; then echo "[ERROR] V7.11.0 gagal start."; tail -n 50 "$DST/server.log" 2>/dev/null || true; rollback; exit 1; fi
  curl -s --max-time 10 -X POST http://127.0.0.1:8787/api/tiktok/start >/dev/null || true
fi
echo "[SUCCESS] ZAV WAR V7.11.0 terpasang."
echo "[DASHBOARD] http://127.0.0.1:8787"
echo "[OVERLAY]   http://127.0.0.1:8787/overlay"
echo "[BACKUP]    $BACKUP"
echo "[PRESERVED] .env, node_modules, start.sh, live-note.json, war-config.json tidak ditimpa."
