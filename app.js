(function () {
  "use strict";

  const STATE_KEY = "tb.state.v1";
  const SYNC_KEY = "tb.sync.v1";
  const THEME_KEY = "tb.theme.v1";
  const PREF_KEY = "tb.pref.v1";
  const DEFAULT_BUCKETS = ["Hypefy", "WYRD", "Personal"];
  const TARGETS = [0, 25, 45, 60, 90];
  const MANUAL_DURS = [15, 30, 45, 60, 90, 120];
  const DAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // --- Utilities ---
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

  function uid() {
    const r = Math.random().toString(36).slice(2, 8);
    return "blk_" + Date.now().toString(36) + "_" + r;
  }

  function pad2(n) { return String(n).padStart(2, "0"); }

  function localDayKey(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseDayKey(key) {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }

  function startOfDay(ms) {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  // Monday = 0 .. Sunday = 6
  function weekdayMon0(date) {
    return (date.getDay() + 6) % 7;
  }

  function startOfWeekMon(ms) {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - weekdayMon0(d));
    return d.getTime();
  }

  function addDays(ms, days) {
    const d = new Date(ms);
    d.setDate(d.getDate() + days);
    return d.getTime();
  }

  function fmtHM(ms) {
    const d = new Date(ms);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function fmtDur(ms, allowZero = true) {
    const totalMin = Math.round(Math.max(0, ms) / 60000);
    if (totalMin === 0) return allowZero ? "0m" : "<1m";
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h === 0) return `${m}m`;
    if (m === 0) return `${h}h`;
    return `${h}h ${m}m`;
  }

  function fmtDurShort(ms) {
    const min = Math.round(Math.max(0, ms) / 60000);
    if (min === 0) return "";
    const h = min / 60;
    if (min < 60) return `${min}m`;
    return `${h.toFixed(1).replace(/\.0$/, "")}h`;
  }

  function fmtClock(ms) {
    const sec = Math.floor(Math.max(0, ms) / 1000);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
  }

  function fmtDayHeading(dayKey) {
    const d = parseDayKey(dayKey);
    const todayKey = localDayKey(Date.now());
    const yestKey = localDayKey(addDays(Date.now(), -1));
    const wd = DAYS_SHORT[weekdayMon0(d)].toUpperCase();
    const label = `${wd} ${d.getDate()} ${MONTHS_SHORT[d.getMonth()].toUpperCase()}`;
    if (dayKey === todayKey) return `TODAY · ${label}`;
    if (dayKey === yestKey) return `YESTERDAY · ${label}`;
    return label;
  }

  function toBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function fromBase64Utf8(b64) {
    const clean = b64.replace(/\s+/g, "");
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function toBase64Url(str) {
    return toBase64Utf8(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(str) {
    let s = str.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return fromBase64Utf8(s);
  }

  function relTime(ms) {
    if (!ms) return "never";
    const diff = Math.max(0, Date.now() - ms);
    if (diff < 15000) return "just now";
    if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    return fmtHM(ms);
  }

  // --- State & Storage ---
  function defaultState() {
    return {
      version: 1,
      buckets: DEFAULT_BUCKETS.slice(),
      bucketsUpdatedAt: 1,
      active: null,
      activeClearedAt: 0,
      entries: []
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return normalizeState(parsed);
    } catch {
      return defaultState();
    }
  }

  function normalizeState(s) {
    const base = defaultState();
    if (!s || typeof s !== "object") return base;
    base.buckets = Array.isArray(s.buckets) && s.buckets.length ? s.buckets.map(String) : DEFAULT_BUCKETS.slice();
    base.bucketsUpdatedAt = Number(s.bucketsUpdatedAt) || 1;
    base.active = s.active && typeof s.active === "object" && s.active.id && s.active.start ? {
      id: String(s.active.id),
      bucket: String(s.active.bucket || base.buckets[0]),
      note: String(s.active.note || ""),
      start: Number(s.active.start),
      targetMin: Number(s.active.targetMin) || 0,
      updatedAt: Number(s.active.updatedAt) || Number(s.active.start)
    } : null;
    base.activeClearedAt = Number(s.activeClearedAt) || 0;
    base.entries = Array.isArray(s.entries) ? s.entries.filter((e) => e && e.id && e.start).map((e) => ({
      id: String(e.id),
      bucket: String(e.bucket || base.buckets[0]),
      note: String(e.note || ""),
      start: Number(e.start),
      end: Number(e.end || e.start),
      targetMin: Number(e.targetMin) || 0,
      updatedAt: Number(e.updatedAt) || Number(e.end || e.start),
      deletedAt: e.deletedAt ? Number(e.deletedAt) : null
    })) : [];
    return base;
  }

  function saveState() {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  }

  function loadSyncCfg() {
    try {
      const raw = localStorage.getItem(SYNC_KEY);
      if (!raw) return null;
      const cfg = JSON.parse(raw);
      if (cfg && cfg.owner && cfg.repo && cfg.token) {
        return { owner: cfg.owner.trim(), repo: cfg.repo.trim(), path: cfg.path || "data.json", token: cfg.token.trim() };
      }
      return null;
    } catch { return null; }
  }

  function saveSyncCfg(cfg) {
    if (!cfg) localStorage.removeItem(SYNC_KEY);
    else localStorage.setItem(SYNC_KEY, JSON.stringify(cfg));
  }

  function loadPrefs() {
    try {
      return JSON.parse(localStorage.getItem(PREF_KEY) || "{}");
    } catch { return {}; }
  }

  function savePrefs() {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  }

  // Merge two states (last-write-wins per entry, conflict-safe active timer)
  function mergeStates(local, remote) {
    const map = new Map();
    for (const e of local.entries) map.set(e.id, e);
    for (const e of remote.entries) {
      const prev = map.get(e.id);
      if (!prev || (e.updatedAt || 0) >= (prev.updatedAt || 0)) {
        map.set(e.id, e);
      }
    }
    const entries = Array.from(map.values()).sort((a, b) => b.start - a.start);
    const entryIds = new Set(entries.map((e) => e.id));

    const bucketsNewer = (remote.bucketsUpdatedAt || 0) > (local.bucketsUpdatedAt || 0);
    const buckets = (bucketsNewer ? remote.buckets : local.buckets).slice();
    const bucketsUpdatedAt = Math.max(local.bucketsUpdatedAt || 0, remote.bucketsUpdatedAt || 0);

    const activeClearedAt = Math.max(local.activeClearedAt || 0, remote.activeClearedAt || 0);
    const candidates = [local.active, remote.active]
      .filter(Boolean)
      .filter((a) => !entryIds.has(a.id) && (a.updatedAt || a.start) > activeClearedAt)
      .sort((a, b) => (b.updatedAt || b.start) - (a.updatedAt || a.start));

    return {
      version: 1,
      buckets: buckets.length ? buckets : DEFAULT_BUCKETS.slice(),
      bucketsUpdatedAt,
      active: candidates[0] || null,
      activeClearedAt,
      entries
    };
  }

  // --- App State ---
  let state = loadState();
  let syncCfg = loadSyncCfg();
  let prefs = loadPrefs();
  let selectedBucket = prefs.bucket && state.buckets.includes(prefs.bucket) ? prefs.bucket : state.buckets[0];
  let selectedTarget = Number.isFinite(prefs.targetMin) ? prefs.targetMin : 45;
  let manualBucket = selectedBucket;
  let period = "week"; // today | week | 4w | all
  let periodOffset = 0; // 0 = current, -1 = previous
  let filterBucket = "all";
  let filterDay = null; // YYYY-MM-DD when clicking a bar
  let searchQuery = "";
  let editingId = null;
  let deleteConfirmId = null;
  let discardConfirm = false;
  let freshEntryId = null;

  // Sync runtime state
  let syncBusy = false;
  let syncDirty = false;
  let lastSyncedAt = 0;
  let lastSyncError = "";
  let remoteSha = null;
  let syncTimer = null;

  // Floating always-on-top pressure window (Document Picture-in-Picture)
  let pipWin = null;
  let pipShowElapsed = false;
  const pageOpenedAt = Date.now();
  const hasDocPiP = () => typeof window.documentPictureInPicture !== "undefined" &&
    typeof window.documentPictureInPicture.requestWindow === "function";

  // --- Theme ---
  function applyTheme(t) {
    if (t === "dark" || t === "light") {
      document.documentElement.setAttribute("data-theme", t);
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    const isDark = t === "dark" || (!t && window.matchMedia("(prefers-color-scheme: dark)").matches);
    $("themeBtn").textContent = isDark ? "light" : "dark";
    syncPiPTheme();
  }

  function initTheme() {
    applyTheme(localStorage.getItem(THEME_KEY) || "");
    $("themeBtn").addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme");
      const sysDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      const next = cur ? (cur === "dark" ? "light" : "dark") : (sysDark ? "light" : "dark");
      localStorage.setItem(THEME_KEY, next);
      applyTheme(next);
    });
  }

  // --- Banner ---
  function showBanner(msg) {
    $("bannerText").textContent = msg;
    $("banner").hidden = false;
  }

  // --- Swatch index per bucket ---
  function bucketIndex(name) {
    const i = state.buckets.indexOf(name);
    if (i >= 0) return i % 5;
    // deterministic fallback for archived bucket names
    let h = 0;
    for (let k = 0; k < name.length; k++) h = (h * 31 + name.charCodeAt(k)) | 0;
    return Math.abs(h) % 5;
  }

  function visibleEntries() {
    return state.entries.filter((e) => !e.deletedAt).sort((a, b) => b.start - a.start);
  }

  // --- Pairing via URL hash (#pair=...) ---
  function checkPairingHash() {
    const hash = window.location.hash || "";
    const m = hash.match(/pair=([A-Za-z0-9_-]+)/);
    if (!m) return false;
    try {
      const data = JSON.parse(fromBase64Url(m[1]));
      if (data && data.owner && data.repo && data.token) {
        syncCfg = {
          owner: String(data.owner).trim(),
          repo: String(data.repo).trim(),
          path: String(data.path || "data.json"),
          token: String(data.token).trim()
        };
        saveSyncCfg(syncCfg);
        history.replaceState(null, "", window.location.pathname + window.location.search);
        showBanner("Phone paired with " + syncCfg.owner + "/" + syncCfg.repo + ". Syncing your blocks now.");
        return true;
      }
    } catch {
      showBanner("Pairing link could not be read. Check the QR or enter sync details manually.");
    }
    return false;
  }

  // --- GitHub Contents API Sync ---
  function ghUrl(cfg) {
    return `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${cfg.path || "data.json"}`;
  }

  async function ghGet(cfg) {
    const res = await fetch(`${ghUrl(cfg)}?t=${Date.now()}`, {
      cache: "no-store",
      headers: {
        "Authorization": `Bearer ${cfg.token}`,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      }
    });
    if (res.status === 404) return { missing: true, sha: null, state: null };
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`GitHub ${res.status}${text ? ": " + text.slice(0, 120) : ""}`);
    }
    const json = await res.json();
    const raw = fromBase64Utf8(json.content || "");
    return { missing: false, sha: json.sha, state: normalizeState(JSON.parse(raw)) };
  }

  async function ghPut(cfg, payloadState, sha) {
    const body = {
      message: `sync ${new Date().toISOString()}`,
      content: toBase64Utf8(JSON.stringify(payloadState, null, 2) + "\n")
    };
    if (sha) body.sha = sha;
    const res = await fetch(ghUrl(cfg), {
      method: "PUT",
      headers: {
        "Authorization": `Bearer ${cfg.token}`,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });
    if (res.status === 409 || res.status === 422) {
      const err = new Error("conflict");
      err.conflict = true;
      throw err;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`GitHub ${res.status}${text ? ": " + text.slice(0, 120) : ""}`);
    }
    const json = await res.json();
    return json.content && json.content.sha ? json.content.sha : null;
  }

  async function syncNow(pushRequested = false) {
    if (!syncCfg) { renderSyncUI(); return; }
    if (syncBusy) {
      if (pushRequested) syncDirty = true;
      return;
    }
    syncBusy = true;
    lastSyncError = "";
    renderSyncUI();
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const remote = await ghGet(syncCfg);
        remoteSha = remote.sha;
        const beforeStr = JSON.stringify(state);
        const remoteStr = remote.state ? JSON.stringify(remote.state) : "";

        if (remote.state) {
          state = mergeStates(state, remote.state);
          saveState();
          // Keep active note input synced if user isn't currently focused in it
          syncActiveNoteField();
        }
        const mergedStr = JSON.stringify(state);
        const shouldPush = remote.missing || pushRequested || syncDirty || mergedStr !== remoteStr;
        if (shouldPush) {
          try {
            remoteSha = await ghPut(syncCfg, state, remoteSha);
            syncDirty = false;
            lastSyncedAt = Date.now();
            break;
          } catch (e) {
            if (e.conflict && attempt === 0) continue;
            throw e;
          }
        } else {
          lastSyncedAt = Date.now();
          if (mergedStr !== beforeStr) renderAll();
          break;
        }
      }
      renderAll();
    } catch (err) {
      lastSyncError = err.message || "Sync failed";
      syncDirty = true;
    } finally {
      syncBusy = false;
      renderSyncUI();
      if (syncDirty && !lastSyncError) {
        scheduleSync(600);
      }
    }
  }

  function scheduleSync(delayMs = 500) {
    syncDirty = true;
    renderSyncUI();
    if (!syncCfg) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncNow(true), delayMs);
  }

  function renderSyncUI() {
    const dot = $("syncDot");
    const lbl = $("syncLabel");
    const detail = $("syncStatusDetail");
    const discBtn = $("syncDisconnectBtn");
    const qrWrap = $("qrWrap");

    if (!syncCfg) {
      dot.className = "dot";
      lbl.textContent = "local only";
      detail.textContent = "Not connected. Blocks save in this browser until you link your private GitHub repo.";
      discBtn.hidden = true;
      qrWrap.hidden = true;
      return;
    }

    discBtn.hidden = false;
    if (syncBusy) {
      dot.className = "dot steady pulse";
      lbl.textContent = "syncing…";
      detail.textContent = `Syncing with ${syncCfg.owner}/${syncCfg.repo}…`;
    } else if (lastSyncError) {
      dot.className = "dot stop";
      lbl.textContent = "sync error";
      detail.textContent = `Could not sync with ${syncCfg.owner}/${syncCfg.repo}: ${lastSyncError}`;
    } else if (syncDirty) {
      dot.className = "dot steady";
      lbl.textContent = "unsynced";
      detail.textContent = `Local changes queued for ${syncCfg.owner}/${syncCfg.repo}.`;
    } else {
      dot.className = "dot alive";
      lbl.textContent = lastSyncedAt ? `synced · ${relTime(lastSyncedAt)}` : "synced";
      detail.textContent = `Connected to ${syncCfg.owner}/${syncCfg.repo} (${visibleEntries().length} blocks · last synced ${relTime(lastSyncedAt)}).`;
    }

    renderQR();
  }

  function buildPairingUrl() {
    if (!syncCfg) return "";
    const payload = toBase64Url(JSON.stringify({
      owner: syncCfg.owner,
      repo: syncCfg.repo,
      path: syncCfg.path || "data.json",
      token: syncCfg.token
    }));
    const base = window.location.origin + window.location.pathname;
    return `${base}#pair=${payload}`;
  }

  let lastQrUrl = "";
  function renderQR() {
    const qrWrap = $("qrWrap");
    if (!syncCfg) { qrWrap.hidden = true; return; }
    qrWrap.hidden = false;
    const url = buildPairingUrl();
    if (url === lastQrUrl) return;
    lastQrUrl = url;
    try {
      $("qrBox").innerHTML = window.QRCodeGen.makeQRSVG(url, { px: 200, quiet: 4 });
    } catch (e) {
      $("qrBox").innerHTML = `<span class="mono-note">Use Copy pairing link</span>`;
    }
  }

  // --- Timer Logic ---
  function startBlock() {
    const note = $("activeNote").value.trim();
    const now = Date.now();
    state.active = {
      id: uid(),
      bucket: selectedBucket,
      note,
      start: now,
      targetMin: selectedTarget,
      updatedAt: now
    };
    discardConfirm = false;
    saveState();
    renderAll();
    scheduleSync(300);
  }

  function stopAndLogBlock() {
    if (!state.active) return;
    const now = Date.now();
    const a = state.active;
    const note = $("activeNote").value.trim();
    const entry = {
      id: a.id,
      bucket: a.bucket,
      note,
      start: a.start,
      end: Math.max(now, a.start + 1000),
      targetMin: a.targetMin || 0,
      updatedAt: now,
      deletedAt: null
    };
    state.entries.unshift(entry);
    state.active = null;
    state.activeClearedAt = now;
    freshEntryId = entry.id;
    discardConfirm = false;
    $("activeNote").value = "";
    autoResize($("activeNote"));
    saveState();
    renderAll();
    scheduleSync(300);
    setTimeout(() => {
      if (freshEntryId === entry.id) {
        freshEntryId = null;
        renderLog();
      }
    }, 3500);
  }

  function discardBlock() {
    if (!state.active) return;
    if (!discardConfirm) {
      discardConfirm = true;
      $("discardBtn").textContent = "Confirm discard?";
      setTimeout(() => {
        if (discardConfirm) {
          discardConfirm = false;
          renderTimerControls();
        }
      }, 3500);
      return;
    }
    const now = Date.now();
    state.active = null;
    state.activeClearedAt = now;
    discardConfirm = false;
    $("activeNote").value = "";
    autoResize($("activeNote"));
    saveState();
    renderAll();
    scheduleSync(300);
  }

  function syncActiveNoteField() {
    const el = $("activeNote");
    if (document.activeElement === el) return;
    if (state.active) {
      el.value = state.active.note || "";
      selectedBucket = state.active.bucket;
      selectedTarget = state.active.targetMin || 0;
    }
    autoResize(el);
  }

  function autoResize(ta) {
    ta.style.height = "auto";
    ta.style.height = Math.max(36, ta.scrollHeight) + "px";
  }

  // --- Render Section 01 (Now) ---
  function renderTimerControls() {
    const active = state.active;
    const curBucket = active ? active.bucket : selectedBucket;
    const curTarget = active ? (active.targetMin || 0) : selectedTarget;

    // Bucket chips
    const buckets = state.buckets.includes(curBucket) ? state.buckets : [...state.buckets, curBucket];
    $("bucketPicker").innerHTML = buckets.map((b) => `
      <button type="button" class="chip" data-bucket="${esc(b)}" aria-pressed="${b === curBucket}">
        <span class="swatch sw-${bucketIndex(b)}"></span>${esc(b)}
      </button>
    `).join("");

    // Target chips
    $("targetPicker").innerHTML = TARGETS.map((m) => `
      <button type="button" class="chip mono" data-target="${m}" aria-pressed="${m === curTarget}">
        ${m === 0 ? "Open" : m + "m"}
      </button>
    `).join("");

    // Buttons
    const primary = $("primaryTimerBtn");
    const manualBtn = $("manualToggleBtn");
    const discBtn = $("discardBtn");
    const hint = $("keyHint");

    if (active) {
      primary.textContent = "Stop & log";
      manualBtn.hidden = true;
      discBtn.hidden = false;
      discBtn.textContent = discardConfirm ? "Confirm discard?" : "Discard";
      hint.textContent = "Cmd+Enter to stop & log";
    } else {
      primary.textContent = "Start block";
      manualBtn.hidden = false;
      discBtn.hidden = true;
      hint.textContent = "Enter to start";
    }

    const fBtn = $("floatBtn");
    if (fBtn) {
      fBtn.hidden = !hasDocPiP();
      const open = Boolean(pipWin && !pipWin.closed);
      fBtn.textContent = open ? "Floating ●" : "Float";
      fBtn.setAttribute("aria-pressed", String(open));
    }

    renderClockTick();
  }

  function renderClockTick() {
    const active = state.active;
    const now = Date.now();
    const todayKey = localDayKey(now);

    // Header date
    const d = new Date(now);
    $("todayLabel").textContent = `${DAYS_SHORT[weekdayMon0(d)].toUpperCase()} ${d.getDate()} ${MONTHS_SHORT[d.getMonth()].toUpperCase()}`;

    // Today total (including live running block)
    const todayDone = visibleEntries().filter((e) => localDayKey(e.start) === todayKey);
    const doneMs = todayDone.reduce((s, e) => s + Math.max(0, e.end - e.start), 0);
    const liveMs = active && localDayKey(active.start) === todayKey ? Math.max(0, now - active.start) : 0;
    const totalMs = doneMs + liveMs;

    $("todayHeadline").textContent = `${fmtDur(totalMs)} today`;
    if (active) {
      const el = Math.max(0, now - active.start);
      $("todayLead").textContent = `Running ${active.bucket} since ${fmtHM(active.start)} (${todayDone.length} logged today).`;
      document.title = `${fmtClock(el)} · ${active.bucket} — Time Blocks`;
    } else {
      $("todayLead").textContent = todayDone.length
        ? `${todayDone.length} block${todayDone.length === 1 ? "" : "s"} logged today. Pick a bucket to start the next.`
        : "Pick a bucket, start a block, jot what you did.";
      document.title = "Time Blocks";
    }

    // Clock panel
    const dot = $("timerDot");
    const status = $("timerStatus");
    const clock = $("clockDisplay");
    const meta = $("clockMeta");
    const track = $("progressTrack");
    const fill = $("progressFill");

    if (!active) {
      dot.className = "dot";
      status.textContent = "idle";
      clock.textContent = "00:00";
      meta.className = "clock-meta";
      meta.textContent = selectedTarget ? `${selectedTarget}m target · ${selectedBucket}` : `open block · ${selectedBucket}`;
      track.hidden = true;
      renderPiP(todayDone, totalMs);
      return;
    }

    const elapsed = Math.max(0, now - active.start);
    clock.textContent = fmtClock(elapsed);
    const targetMs = (active.targetMin || 0) * 60000;

    if (targetMs > 0) {
      const pct = Math.min(100, (elapsed / targetMs) * 100);
      const over = elapsed >= targetMs;
      track.hidden = false;
      fill.style.width = `${pct.toFixed(1)}%`;
      fill.className = over ? "progress-fill over" : "progress-fill";
      dot.className = over ? "dot steady pulse" : "dot alive pulse";
      status.textContent = over ? `target hit · ${active.targetMin}m` : `running · ${active.targetMin}m target`;
      meta.className = over ? "clock-meta over" : "clock-meta";
      meta.textContent = over
        ? `+${fmtDur(elapsed - targetMs, false)} over · started ${fmtHM(active.start)}`
        : `${fmtDur(targetMs - elapsed, false)} left · started ${fmtHM(active.start)}`;
    } else {
      track.hidden = true;
      dot.className = "dot alive pulse";
      status.textContent = `running · ${active.bucket}`;
      meta.className = "clock-meta";
      meta.textContent = `started ${fmtHM(active.start)}`;
    }
    renderPiP(todayDone, totalMs);
  }

  // --- Floating Always-on-Top Pressure Widget (Document PiP) ---
  function syncPiPTheme() {
    if (!pipWin || pipWin.closed) return;
    const t = document.documentElement.getAttribute("data-theme");
    if (t) pipWin.document.documentElement.setAttribute("data-theme", t);
    else pipWin.document.documentElement.removeAttribute("data-theme");
  }

  async function toggleFloatWindow() {
    if (!hasDocPiP()) return;
    if (pipWin && !pipWin.closed) {
      pipWin.close();
      pipWin = null;
      renderTimerControls();
      return;
    }
    try {
      pipWin = await window.documentPictureInPicture.requestWindow({
        width: 316,
        height: 144
      });
    } catch {
      return;
    }

    const doc = pipWin.document;
    doc.title = "Time Blocks";
    syncPiPTheme();

    const fontLink = doc.createElement("link");
    fontLink.rel = "stylesheet";
    fontLink.href = "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Inter:wght@400;500&display=swap";
    doc.head.appendChild(fontLink);

    const style = doc.createElement("style");
    style.textContent = `
      :root {
        --bg: #e7e6e2; --ink: #1d1d1b; --ink-soft: #3a3a37; --muted: #7b7a74; --faint: #a3a29c;
        --rule: #c4c3bd; --rule-strong: #2b2b29; --wash: #dcdbd6;
        --alive: #2f9e5b; --steady: #c98a1b; --quiet: #9a9993; --stop: #b4442f;
        --sans: "Inter", ui-sans-serif, system-ui, -apple-system, sans-serif;
        --mono: "IBM Plex Mono", ui-monospace, Menlo, monospace;
        color-scheme: light;
      }
      @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
        --bg: #161615; --ink: #e9e7e2; --ink-soft: #cfcdc7; --muted: #8f8d87; --faint: #6a6964;
        --rule: #34332f; --rule-strong: #d8d6d0; --wash: #222220; --stop: #d0705a; color-scheme: dark;
      } }
      :root[data-theme="dark"] {
        --bg: #161615; --ink: #e9e7e2; --ink-soft: #cfcdc7; --muted: #8f8d87; --faint: #6a6964;
        --rule: #34332f; --rule-strong: #d8d6d0; --wash: #222220; --stop: #d0705a; color-scheme: dark;
      }
      * { box-sizing: border-box; }
      [hidden] { display: none !important; }
      html, body { height: 100%; margin: 0; overflow: hidden; background: var(--bg); color: var(--ink); font: 400 13px/1.35 var(--sans); -webkit-font-smoothing: antialiased; }
      .shell { height: 100%; display: flex; flex-direction: column; padding: 10px 12px 12px; position: relative; }
      .top { display: flex; align-items: center; gap: 7px; font: 500 10.5px var(--mono); text-transform: uppercase; letter-spacing: .12em; color: var(--ink-soft); border-bottom: 1px solid var(--rule); padding-bottom: 6px; }
      .top .meta { margin-left: auto; color: var(--muted); font-weight: 400; letter-spacing: .04em; text-transform: none; font-variant-numeric: tabular-nums; }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--quiet); flex: none; }
      .dot.alive { background: var(--alive); }
      .dot.steady { background: var(--steady); }
      .dot.stop { background: var(--stop); }
      .dot.pulse { animation: p 1.6s ease-in-out infinite; }
      @keyframes p { 0%,100% { opacity: 1 } 50% { opacity: .28 } }
      .mid { display: flex; align-items: center; gap: 8px; margin-top: 9px; }
      .clock { font: 500 28px/1 var(--mono); letter-spacing: -.03em; font-variant-numeric: tabular-nums; cursor: pointer; user-select: none; }
      .clock.warn { color: var(--steady); }
      .clock.over { color: var(--stop); }
      .clock.idle { color: var(--muted); font-weight: 400; }
      .acts { margin-left: auto; display: flex; gap: 5px; align-items: center; }
      .btn { font: 500 10px/1 var(--mono); letter-spacing: .08em; text-transform: uppercase; background: var(--ink); color: var(--bg); border: 1px solid var(--ink); padding: 7px 9px; cursor: pointer; white-space: nowrap; }
      .btn:hover { opacity: .86; }
      .btn.ghost { background: transparent; color: var(--ink); border-color: var(--rule-strong); }
      .btn.over-btn { background: var(--stop); border-color: var(--stop); color: #fff; }
      .foot { margin-top: auto; display: flex; align-items: center; gap: 6px; padding-top: 6px; }
      .note { flex: 1; min-width: 0; background: transparent; border: 0; border-bottom: 1px solid var(--rule); padding: 3px 0; font: 400 12.5px/1.3 var(--sans); color: var(--ink); outline: none; }
      .note::placeholder { color: var(--faint); }
      .note:focus { border-bottom-color: var(--ink); }
      .bkts { display: flex; gap: 4px; flex: none; }
      .bkt { font: 400 10px var(--mono); background: transparent; color: var(--muted); border: 1px solid var(--rule); padding: 3px 5px; cursor: pointer; }
      .bkt[aria-pressed="true"] { background: var(--ink); color: var(--bg); border-color: var(--ink); }
      .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: var(--wash); }
      .bar i { display: block; height: 100%; width: 0%; background: var(--ink); transition: width .4s linear; }
      .bar i.warn { background: var(--steady); }
      .bar i.over { background: var(--stop); animation: p 1.2s ease-in-out infinite; }
    `;
    doc.head.appendChild(style);

    doc.body.innerHTML = `
      <div class="shell">
        <div class="top">
          <span class="dot" id="pDot"></span>
          <span id="pTitle">IDLE</span>
          <span class="meta" id="pMeta"></span>
        </div>
        <div class="mid">
          <div class="clock" id="pClock" title="Click to toggle countdown / elapsed">00:00</div>
          <div class="acts">
            <button type="button" class="btn ghost" id="pExtend" hidden>+15m</button>
            <button type="button" class="btn" id="pPrimary">Start</button>
          </div>
        </div>
        <div class="foot">
          <div class="bkts" id="pBuckets" hidden></div>
          <input type="text" class="note" id="pNote" placeholder="what are you working on?">
        </div>
        <div class="bar"><i id="pBar"></i></div>
      </div>
    `;

    const p$ = (id) => doc.getElementById(id);
    p$("pClock").addEventListener("click", () => {
      pipShowElapsed = !pipShowElapsed;
      renderClockTick();
    });
    p$("pPrimary").addEventListener("click", () => {
      if (state.active) {
        $("activeNote").value = p$("pNote").value;
        stopAndLogBlock();
      } else {
        $("activeNote").value = p$("pNote").value;
        startBlock();
      }
    });
    p$("pExtend").addEventListener("click", () => {
      if (!state.active) return;
      state.active.targetMin = (state.active.targetMin || 0) + 15;
      state.active.updatedAt = Date.now();
      saveState();
      renderAll();
      scheduleSync(400);
    });
    p$("pBuckets").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-pb]");
      if (!btn) return;
      selectedBucket = btn.dataset.pb;
      prefs.bucket = selectedBucket;
      savePrefs();
      renderTimerControls();
    });

    let pipNoteTimer = null;
    p$("pNote").addEventListener("input", (ev) => {
      const val = ev.target.value;
      $("activeNote").value = val;
      autoResize($("activeNote"));
      if (state.active) {
        state.active.note = val;
        state.active.updatedAt = Date.now();
        saveState();
        clearTimeout(pipNoteTimer);
        pipNoteTimer = setTimeout(() => scheduleSync(1000), 1200);
      }
    });
    p$("pNote").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !state.active) {
        ev.preventDefault();
        $("activeNote").value = p$("pNote").value;
        startBlock();
      } else if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey) && state.active) {
        ev.preventDefault();
        $("activeNote").value = p$("pNote").value;
        stopAndLogBlock();
      }
    });

    pipWin.addEventListener("pagehide", () => {
      pipWin = null;
      renderTimerControls();
    });

    renderTimerControls();
  }

  function renderPiP(todayDone, totalTodayMs) {
    if (!pipWin || pipWin.closed) return;
    const doc = pipWin.document;
    const p$ = (id) => doc.getElementById(id);
    const dot = p$("pDot");
    const title = p$("pTitle");
    const meta = p$("pMeta");
    const clock = p$("pClock");
    const primary = p$("pPrimary");
    const extend = p$("pExtend");
    const noteIn = p$("pNote");
    const bkts = p$("pBuckets");
    const bar = p$("pBar");
    if (!dot) return;

    const now = Date.now();
    const active = state.active;

    if (!active) {
      // Idle pressure mode: count up time drifting since last block ended today
      const lastEnd = todayDone && todayDone.length
        ? Math.max(...todayDone.map((e) => e.end))
        : pageOpenedAt;
      const idleMs = Math.max(0, now - lastEnd);

      dot.className = "dot steady pulse";
      title.textContent = "IDLE";
      meta.textContent = `${fmtDur(totalTodayMs)} today`;
      clock.className = "clock idle";
      clock.textContent = fmtClock(idleMs);
      primary.className = "btn";
      primary.textContent = selectedTarget ? `Start ${selectedTarget}m` : "Start";
      extend.hidden = true;
      bkts.hidden = false;

      const bHtml = state.buckets.slice(0, 3).map((b) =>
        `<button type="button" class="bkt" data-pb="${esc(b)}" aria-pressed="${b === selectedBucket}">${esc(b.slice(0, 4))}</button>`
      ).join("");
      if (bkts.dataset.sig !== bHtml) {
        bkts.innerHTML = bHtml;
        bkts.dataset.sig = bHtml;
      }

      if (doc.activeElement !== noteIn) {
        noteIn.value = $("activeNote").value || "";
        noteIn.placeholder = "next block…";
      }
      // Subtle amber bar grows over 15m of idle drift
      const driftPct = Math.min(100, (idleMs / (15 * 60000)) * 100);
      bar.style.width = `${driftPct.toFixed(1)}%`;
      bar.className = "warn";
      return;
    }

    // Running mode
    bkts.hidden = true;
    const elapsed = Math.max(0, now - active.start);
    const targetMs = (active.targetMin || 0) * 60000;

    if (doc.activeElement !== noteIn) {
      noteIn.value = active.note || "";
      noteIn.placeholder = "what are you working on?";
    }

    if (targetMs > 0) {
      const rem = targetMs - elapsed;
      const over = rem <= 0;
      const urgent = !over && (rem <= 5 * 60000 || rem / targetMs <= 0.15);

      dot.className = over ? "dot stop pulse" : (urgent ? "dot steady pulse" : "dot alive pulse");
      title.textContent = active.bucket;
      meta.textContent = over ? `OVER ${active.targetMin}m` : (pipShowElapsed ? `elapsed / ${active.targetMin}m` : `left of ${active.targetMin}m`);

      clock.className = over ? "clock over" : (urgent ? "clock warn" : "clock");
      if (over) {
        clock.textContent = `+${fmtClock(elapsed - targetMs)}`;
      } else {
        clock.textContent = pipShowElapsed ? fmtClock(elapsed) : fmtClock(rem);
      }

      primary.className = over ? "btn over-btn" : "btn";
      primary.textContent = "Stop & log";
      extend.hidden = !(over || rem <= 2 * 60000);

      // Bar drains toward 0% while remaining, full pulsing red when over
      const barPct = over ? 100 : Math.max(2, (rem / targetMs) * 100);
      bar.style.width = `${barPct.toFixed(1)}%`;
      bar.className = over ? "over" : (urgent ? "warn" : "");
    } else {
      dot.className = "dot alive pulse";
      title.textContent = active.bucket;
      meta.textContent = "open block";
      clock.className = "clock";
      clock.textContent = fmtClock(elapsed);
      primary.className = "btn";
      primary.textContent = "Stop & log";
      extend.hidden = true;
      bar.style.width = "100%";
      bar.className = "";
    }
  }

  // --- Manual Entry Drawer ---
  function openManualDrawer() {
    manualBucket = selectedBucket;
    const now = new Date();
    const endMs = now.getTime();
    const startMs = endMs - 45 * 60000;
    $("mDate").value = localDayKey(endMs);
    $("mStart").value = fmtHM(startMs);
    $("mEnd").value = fmtHM(endMs);
    $("mNote").value = "";
    renderManualDrawerChips();
    updateManualPreview();
    $("manualDrawer").hidden = false;
    $("mNote").focus();
  }

  function renderManualDrawerChips() {
    $("manualBucketPicker").innerHTML = state.buckets.map((b) => `
      <button type="button" class="chip" data-mbucket="${esc(b)}" aria-pressed="${b === manualBucket}">
        <span class="swatch sw-${bucketIndex(b)}"></span>${esc(b)}
      </button>
    `).join("");

    $("manualDurChips").innerHTML = `<span class="label" style="margin-right:4px">Quick</span>` + MANUAL_DURS.map((m) => `
      <button type="button" class="chip mono" data-mdur="${m}">${m >= 60 ? (m / 60) + "h" : m + "m"}</button>
    `).join("");
  }

  function readManualRange() {
    const dateStr = $("mDate").value;
    const sStr = $("mStart").value;
    const eStr = $("mEnd").value;
    if (!dateStr || !sStr || !eStr) return null;
    const [y, mo, d] = dateStr.split("-").map(Number);
    const [sh, sm] = sStr.split(":").map(Number);
    const [eh, em] = eStr.split(":").map(Number);
    const start = new Date(y, mo - 1, d, sh, sm, 0, 0).getTime();
    const end = new Date(y, mo - 1, d, eh, em, 0, 0).getTime();
    return { start, end };
  }

  function updateManualPreview() {
    const r = readManualRange();
    if (!r) { $("mDurationPreview").textContent = ""; return; }
    if (r.end <= r.start) {
      $("mDurationPreview").textContent = "End must be after start";
    } else {
      $("mDurationPreview").textContent = fmtDur(r.end - r.start);
    }
  }

  function saveManualBlock() {
    const r = readManualRange();
    if (!r || r.end <= r.start) {
      $("mDurationPreview").textContent = "End must be after start";
      return;
    }
    const now = Date.now();
    const entry = {
      id: uid(),
      bucket: manualBucket,
      note: $("mNote").value.trim(),
      start: r.start,
      end: r.end,
      targetMin: 0,
      updatedAt: now,
      deletedAt: null
    };
    state.entries.unshift(entry);
    freshEntryId = entry.id;
    $("manualDrawer").hidden = true;
    saveState();
    renderAll();
    scheduleSync(300);
    setTimeout(() => {
      if (freshEntryId === entry.id) { freshEntryId = null; renderLog(); }
    }, 3500);
  }

  // --- Period Range Calculation ---
  function getPeriodWindow() {
    const now = Date.now();
    if (period === "today") {
      const s = addDays(startOfDay(now), periodOffset);
      const e = addDays(s, 1);
      const d = new Date(s);
      const label = periodOffset === 0 ? `Today · ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`
        : periodOffset === -1 ? `Yesterday · ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`
        : `${DAYS_SHORT[weekdayMon0(d)]} ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
      return { start: s, end: e, label, days: 1, navigable: true };
    }
    if (period === "week") {
      const s = addDays(startOfWeekMon(now), periodOffset * 7);
      const e = addDays(s, 7);
      const d1 = new Date(s);
      const d2 = new Date(addDays(s, 6));
      const label = `${d1.getDate()} ${MONTHS_SHORT[d1.getMonth()]} – ${d2.getDate()} ${MONTHS_SHORT[d2.getMonth()]}`;
      return { start: s, end: e, label, days: 7, navigable: true };
    }
    if (period === "4w") {
      const curWeekStart = startOfWeekMon(now);
      const s = addDays(curWeekStart, -21 + periodOffset * 28);
      const e = addDays(s, 28);
      const d1 = new Date(s);
      const d2 = new Date(addDays(s, 27));
      const label = `${d1.getDate()} ${MONTHS_SHORT[d1.getMonth()]} – ${d2.getDate()} ${MONTHS_SHORT[d2.getMonth()]}`;
      return { start: s, end: e, label, days: 28, navigable: true };
    }
    return { start: 0, end: Infinity, label: "All recorded blocks", days: 0, navigable: false };
  }

  function entriesInWindow(win) {
    return visibleEntries().filter((e) => e.start >= win.start && e.start < win.end);
  }

  // --- Render Section 02 (Stats) ---
  function renderStats() {
    const tabs = [
      { id: "today", label: "Today" },
      { id: "week", label: "Week" },
      { id: "4w", label: "4w" },
      { id: "all", label: "All" }
    ];
    $("periodTabs").innerHTML = tabs.map((t) => `
      <button type="button" class="tab-btn" data-period="${t.id}" aria-pressed="${t.id === period}">${t.label}</button>
    `).join("");

    const win = getPeriodWindow();
    $("rangeLabel").textContent = win.label;
    $("prevPeriodBtn").disabled = !win.navigable;
    $("nextPeriodBtn").disabled = !win.navigable || periodOffset >= 0;
    $("resetPeriodBtn").disabled = !win.navigable || periodOffset === 0;

    const list = entriesInWindow(win);
    const totalMs = list.reduce((s, e) => s + Math.max(0, e.end - e.start), 0);
    const count = list.length;
    const avgMs = count ? totalMs / count : 0;
    const longestMs = list.reduce((m, e) => Math.max(m, e.end - e.start), 0);
    const activeDays = new Set(list.map((e) => localDayKey(e.start))).size;
    const dailyAvgMs = activeDays ? totalMs / activeDays : 0;

    const fourthLabel = period === "today" ? "Longest" : "Daily avg";
    const fourthVal = period === "today" ? fmtDur(longestMs) : fmtDur(dailyAvgMs);
    const fourthSub = period === "today"
      ? (count ? `across ${count} block${count === 1 ? "" : "s"}` : "—")
      : (activeDays ? `${activeDays} active day${activeDays === 1 ? "" : "s"}` : "no blocks yet");

    $("kpiGrid").innerHTML = `
      <div class="kpi">
        <div class="kpi-label">Total</div>
        <div class="kpi-val">${fmtDur(totalMs)}</div>
        <div class="kpi-sub">${win.days === 7 ? Math.round(totalMs / 360000) / 10 + " hrs" : (count ? `${count} logged` : "—")}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Blocks</div>
        <div class="kpi-val">${count}</div>
        <div class="kpi-sub">${list.filter((e) => e.note).length} with notes</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Avg block</div>
        <div class="kpi-val">${fmtDur(avgMs)}</div>
        <div class="kpi-sub">${longestMs ? "max " + fmtDur(longestMs) : "—"}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">${fourthLabel}</div>
        <div class="kpi-val">${fourthVal}</div>
        <div class="kpi-sub">${fourthSub}</div>
      </div>
    `;

    // Bucket split
    const byBucket = new Map();
    for (const e of list) {
      const cur = byBucket.get(e.bucket) || { ms: 0, count: 0 };
      cur.ms += Math.max(0, e.end - e.start);
      cur.count += 1;
      byBucket.set(e.bucket, cur);
    }
    const splitRows = Array.from(byBucket.entries()).sort((a, b) => b[1].ms - a[1].ms);

    if (!splitRows.length) {
      $("splitBlock").innerHTML = `<div class="mono-note">No blocks in this period yet.</div>`;
    } else {
      const segs = splitRows.map(([b, info]) => {
        const pct = totalMs ? (info.ms / totalMs) * 100 : 0;
        return `<div class="split-seg sw-${bucketIndex(b)}" style="width:${pct.toFixed(2)}%" title="${esc(b)}: ${fmtDur(info.ms)}"></div>`;
      }).join("");
      const items = splitRows.map(([b, info]) => {
        const pct = totalMs ? Math.round((info.ms / totalMs) * 100) : 0;
        return `
          <li data-stat-bucket="${esc(b)}">
            <span class="swatch sw-${bucketIndex(b)}"></span>
            <span class="bname">${esc(b)}</span>
            <span class="slash">/</span>
            <span class="mono-note">${info.count} block${info.count === 1 ? "" : "s"}</span>
            <span class="bmeta">${fmtDur(info.ms)} · ${pct}%</span>
          </li>
        `;
      }).join("");
      $("splitBlock").innerHTML = `
        <div class="split-bar">${segs}</div>
        <ul class="bucket-list">${items}</ul>
      `;
    }

    // Period-specific visual chart
    renderPeriodChart(win, list);
  }

  function renderPeriodChart(win, list) {
    const box = $("chartBox");
    const todayKey = localDayKey(Date.now());

    if (period === "today") {
      // 24h day timeline
      let minH = 7, maxH = 22;
      const items = list.slice();
      const liveNow = state.active && localDayKey(state.active.start) === localDayKey(win.start);
      for (const e of items) {
        minH = Math.min(minH, new Date(e.start).getHours());
        maxH = Math.max(maxH, new Date(e.end).getHours() + 1);
      }
      if (liveNow) {
        minH = Math.min(minH, new Date(state.active.start).getHours());
        maxH = Math.max(maxH, new Date().getHours() + 1);
      }
      maxH = Math.min(24, Math.max(minH + 4, maxH));
      const spanMin = (maxH - minH) * 60;

      const blocksHtml = items.map((e) => {
        const sD = new Date(e.start);
        const sMin = (sD.getHours() - minH) * 60 + sD.getMinutes();
        const durMin = Math.max(2, (e.end - e.start) / 60000);
        const left = Math.max(0, Math.min(100, (sMin / spanMin) * 100));
        const width = Math.max(0.8, Math.min(100 - left, (durMin / spanMin) * 100));
        const info = `${fmtHM(e.start)}–${fmtHM(e.end)} · ${fmtDur(e.end - e.start)} · ${e.bucket}${e.note ? " — " + e.note : ""}`;
        return `<div class="tl-block sw-${bucketIndex(e.bucket)}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%" data-tip="${esc(info)}"></div>`;
      }).join("");

      let liveHtml = "";
      if (liveNow) {
        const sD = new Date(state.active.start);
        const sMin = (sD.getHours() - minH) * 60 + sD.getMinutes();
        const durMin = Math.max(2, (Date.now() - state.active.start) / 60000);
        const left = Math.max(0, Math.min(100, (sMin / spanMin) * 100));
        const width = Math.max(0.8, Math.min(100 - left, (durMin / spanMin) * 100));
        liveHtml = `<div class="tl-block live" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%" data-tip="Running: ${esc(state.active.bucket)} since ${fmtHM(state.active.start)}"></div>`;
      }

      const midH = Math.round((minH + maxH) / 2);
      box.innerHTML = `
        <div class="chart-head">
          <span class="label">Day timeline</span>
          <span class="chart-detail" id="chartDetail">${items.length ? "hover or tap a block" : "no blocks logged"}</span>
        </div>
        <div class="day-timeline">${blocksHtml}${liveHtml}</div>
        <div class="tl-axis">
          <span>${pad2(minH)}:00</span>
          <span>${pad2(midH)}:00</span>
          <span>${pad2(maxH)}:00</span>
        </div>
      `;
      return;
    }

    if (period === "week") {
      const days = [];
      for (let i = 0; i < 7; i++) {
        const ms = addDays(win.start, i);
        const key = localDayKey(ms);
        const dayEntries = list.filter((e) => localDayKey(e.start) === key);
        const total = dayEntries.reduce((s, e) => s + Math.max(0, e.end - e.start), 0);
        const byB = new Map();
        for (const e of dayEntries) {
          byB.set(e.bucket, (byB.get(e.bucket) || 0) + Math.max(0, e.end - e.start));
        }
        days.push({ key, label: DAYS_SHORT[i], total, count: dayEntries.length, byB, isToday: key === todayKey });
      }
      const maxMs = Math.max(60 * 60000, ...days.map((d) => d.total));
      const maxBarPx = 98;

      const colsHtml = days.map((d) => {
        const hPx = d.total ? Math.max(4, Math.round((d.total / maxMs) * maxBarPx)) : 0;
        let stackHtml = `<div class="bar-stack empty"></div>`;
        if (d.total) {
          const segs = Array.from(d.byB.entries()).map(([b, ms]) => {
            const segH = Math.max(2, Math.round((ms / d.total) * hPx));
            return `<div class="bar-seg sw-${bucketIndex(b)}" style="height:${segH}px"></div>`;
          }).join("");
          stackHtml = `<div class="bar-stack" style="height:${hPx}px">${segs}</div>`;
        }
        const tip = d.total
          ? `${d.label} ${d.key.slice(8)}: ${fmtDur(d.total)} (${d.count} block${d.count === 1 ? "" : "s"})`
          : `${d.label} ${d.key.slice(8)}: no blocks`;
        return `
          <div class="bar-col ${filterDay === d.key ? "selected" : ""}" data-day="${d.key}" data-tip="${esc(tip)}">
            <span class="bar-val">${fmtDurShort(d.total)}</span>
            ${stackHtml}
            <span class="bar-lbl">${d.isToday ? '<span class="dot alive" style="width:5px;height:5px"></span>' : ""}${d.label}</span>
          </div>
        `;
      }).join("");

      box.innerHTML = `
        <div class="chart-head">
          <span class="label">Daily hours</span>
          <span class="chart-detail" id="chartDetail">${filterDay ? "filtered to " + filterDay + " · tap to clear" : "tap a day to filter log"}</span>
        </div>
        <div class="bars-7">${colsHtml}</div>
      `;
      return;
    }

    if (period === "4w") {
      const days = [];
      for (let i = 0; i < 28; i++) {
        const ms = addDays(win.start, i);
        const key = localDayKey(ms);
        const dayEntries = list.filter((e) => localDayKey(e.start) === key);
        const total = dayEntries.reduce((s, e) => s + Math.max(0, e.end - e.start), 0);
        days.push({ key, idx: i, total, count: dayEntries.length, isToday: key === todayKey });
      }
      const maxMs = Math.max(60 * 60000, ...days.map((d) => d.total));
      const colsHtml = days.map((d) => {
        const pct = d.total ? Math.max(5, Math.round((d.total / maxMs) * 100)) : 2;
        const cls = d.total === 0 ? "mini-bar zero" : (d.isToday ? "mini-bar today" : "mini-bar");
        const sel = filterDay === d.key ? " selected" : "";
        const tip = `${d.key}: ${d.total ? fmtDur(d.total) + " (" + d.count + ")" : "0m"}`;
        return `<div class="mini-col${sel} ${d.idx > 0 && d.idx % 7 === 0 ? "wk-sep" : ""}" data-day="${d.key}" data-tip="${esc(tip)}"><div class="${cls}" style="height:${pct}%"></div></div>`;
      }).join("");

      const dStart = new Date(win.start);
      const dMid = new Date(addDays(win.start, 14));
      const dEnd = new Date(addDays(win.start, 27));
      box.innerHTML = `
        <div class="chart-head">
          <span class="label">28-day rhythm</span>
          <span class="chart-detail" id="chartDetail">hover or tap a day</span>
        </div>
        <div class="bars-many">${colsHtml}</div>
        <div class="mini-axis">
          <span>${dStart.getDate()} ${MONTHS_SHORT[dStart.getMonth()]}</span>
          <span>${dMid.getDate()} ${MONTHS_SHORT[dMid.getMonth()]}</span>
          <span>${dEnd.getDate()} ${MONTHS_SHORT[dEnd.getMonth()]}</span>
        </div>
        ${renderRhythmHtml(list)}
      `;
      return;
    }

    // All: last 12 weeks + time of day rhythm
    const curW = startOfWeekMon(Date.now());
    const weeks = [];
    for (let i = 11; i >= 0; i--) {
      const ws = addDays(curW, -i * 7);
      const we = addDays(ws, 7);
      const weEntries = list.filter((e) => e.start >= ws && e.start < we);
      const total = weEntries.reduce((s, e) => s + Math.max(0, e.end - e.start), 0);
      const d = new Date(ws);
      weeks.push({ label: `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`, total, count: weEntries.length, isCur: i === 0 });
    }
    const maxMs = Math.max(60 * 60000, ...weeks.map((w) => w.total));
    const colsHtml = weeks.map((w) => {
      const pct = w.total ? Math.max(5, Math.round((w.total / maxMs) * 100)) : 2;
      const cls = w.total === 0 ? "mini-bar zero" : (w.isCur ? "mini-bar today" : "mini-bar");
      const tip = `Week of ${w.label}: ${fmtDur(w.total)} (${w.count} blocks)`;
      return `<div class="mini-col" data-tip="${esc(tip)}"><div class="${cls}" style="height:${pct}%"></div></div>`;
    }).join("");

    box.innerHTML = `
      <div class="chart-head">
        <span class="label">Last 12 weeks</span>
        <span class="chart-detail" id="chartDetail">hover or tap a week</span>
      </div>
      <div class="bars-many">${colsHtml}</div>
      <div class="mini-axis">
        <span>${weeks[0].label}</span>
        <span>${weeks[6].label}</span>
        <span>This week</span>
      </div>
      ${renderRhythmHtml(list)}
    `;
  }

  function renderRhythmHtml(list) {
    const slots = [
      { label: "Morning <12", ms: 0 },
      { label: "Midday 12–15", ms: 0 },
      { label: "Afternoon 15–18", ms: 0 },
      { label: "Evening 18+", ms: 0 }
    ];
    for (const e of list) {
      const h = new Date(e.start).getHours();
      const dur = Math.max(0, e.end - e.start);
      if (h < 12) slots[0].ms += dur;
      else if (h < 15) slots[1].ms += dur;
      else if (h < 18) slots[2].ms += dur;
      else slots[3].ms += dur;
    }
    const max = Math.max(1, ...slots.map((s) => s.ms));
    return `
      <div class="rhythm-grid">
        ${slots.map((s) => `
          <div class="rhythm-cell">
            <div class="rk">${s.label}</div>
            <div class="rhythm-bar"><i style="width:${Math.round((s.ms / max) * 100)}%"></i></div>
            <div class="rv">${fmtDur(s.ms)}</div>
          </div>
        `).join("")}
      </div>
    `;
  }

  // --- Render Section 03 (Log) ---
  function filteredLogEntries() {
    const win = getPeriodWindow();
    let list = entriesInWindow(win);
    if (filterDay) list = list.filter((e) => localDayKey(e.start) === filterDay);
    if (filterBucket !== "all") list = list.filter((e) => e.bucket === filterBucket);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((e) =>
        (e.note || "").toLowerCase().includes(q) ||
        (e.bucket || "").toLowerCase().includes(q)
      );
    }
    return list;
  }

  function renderLog() {
    const usedBuckets = Array.from(new Set([...state.buckets, ...visibleEntries().map((e) => e.bucket)]));
    $("logFilterBuckets").innerHTML = [
      `<button type="button" class="chip mono" data-fbucket="all" aria-pressed="${filterBucket === "all"}">All</button>`,
      ...usedBuckets.map((b) => `
        <button type="button" class="chip mono" data-fbucket="${esc(b)}" aria-pressed="${filterBucket === b}">
          <span class="swatch sw-${bucketIndex(b)}"></span>${esc(b)}
        </button>
      `)
    ].join("");

    const notice = $("activeFilterNotice");
    if (filterDay) {
      notice.hidden = false;
      notice.innerHTML = `Filtered to day ${esc(filterDay)} · <button type="button" class="link-btn" id="clearDayFilterBtn" style="display:inline;padding:0">clear</button>`;
    } else {
      notice.hidden = true;
    }

    const list = filteredLogEntries();
    const totalMs = list.reduce((s, e) => s + Math.max(0, e.end - e.start), 0);
    $("logCount").textContent = `${list.length} block${list.length === 1 ? "" : "s"}${list.length ? " · " + fmtDur(totalMs) : ""}`;

    if (!list.length) {
      $("logList").innerHTML = `<div class="empty-state">No blocks match this view.</div>`;
      return;
    }

    // Group by local day
    const groups = new Map();
    for (const e of list) {
      const k = localDayKey(e.start);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }

    const html = Array.from(groups.entries()).map(([dayKey, items]) => {
      const dayTotal = items.reduce((s, e) => s + Math.max(0, e.end - e.start), 0);
      const rows = items.map((e) => {
        if (editingId === e.id) return renderEntryEditor(e);
        const dur = fmtDur(e.end - e.start, false);
        const isFresh = freshEntryId === e.id;
        return `
          <div class="entry ${isFresh ? "fresh" : ""}" data-entry="${esc(e.id)}">
            <div class="entry-view" data-edit="${esc(e.id)}" role="button" tabindex="0">
              <div class="entry-meta">
                <span>${fmtHM(e.start)}–${fmtHM(e.end)}</span>
                <span class="slash">/</span>
                <span class="dur">${dur}</span>
                <span class="slash">/</span>
                <span class="btag"><span class="swatch sw-${bucketIndex(e.bucket)}"></span>${esc(e.bucket)}</span>
                ${e.targetMin ? `<span class="slash">/</span><span>target ${e.targetMin}m</span>` : ""}
                <span class="edit-hint">edit</span>
              </div>
              <p class="entry-note ${e.note ? "" : "empty"}">${e.note ? esc(e.note) : "tap to write what you did"}</p>
            </div>
          </div>
        `;
      }).join("");

      return `
        <div class="day-group">
          <div class="day-head">
            <span>${fmtDayHeading(dayKey)}</span>
            <span>${fmtDur(dayTotal)} · ${items.length}</span>
          </div>
          ${rows}
        </div>
      `;
    }).join("");

    $("logList").innerHTML = html;
  }

  function renderEntryEditor(e) {
    const buckets = state.buckets.includes(e.bucket) ? state.buckets : [...state.buckets, e.bucket];
    const confirming = deleteConfirmId === e.id;
    return `
      <div class="entry" data-entry="${esc(e.id)}">
        <div class="entry-edit">
          <div class="row" style="margin-bottom:8px">
            ${buckets.map((b) => `
              <button type="button" class="chip mono" data-ebucket="${esc(b)}" aria-pressed="${b === e.bucket}">
                <span class="swatch sw-${bucketIndex(b)}"></span>${esc(b)}
              </button>
            `).join("")}
          </div>
          <div class="form-grid" style="margin:8px 0">
            <div class="form-field">
              <label>Date</label>
              <input type="date" class="text-in mono" id="edDate" value="${localDayKey(e.start)}">
            </div>
            <div class="form-field">
              <label>Start</label>
              <input type="time" class="text-in mono" id="edStart" value="${fmtHM(e.start)}">
            </div>
            <div class="form-field">
              <label>End</label>
              <input type="time" class="text-in mono" id="edEnd" value="${fmtHM(e.end)}">
            </div>
          </div>
          <textarea id="edNote" class="note-input" rows="2" placeholder="What did you do?" style="margin-top:4px">${esc(e.note)}</textarea>
          <div class="row" style="margin-top:10px">
            <button type="button" class="btn sm" data-save-edit="${esc(e.id)}">Save</button>
            <button type="button" class="btn sm subtle" data-cancel-edit="1">Cancel</button>
            <button type="button" class="btn sm danger" data-del-edit="${esc(e.id)}" style="margin-left:auto">${confirming ? "Confirm delete?" : "Delete"}</button>
          </div>
          <div class="mono-note" id="edErr" style="margin-top:6px;color:var(--stop)"></div>
        </div>
      </div>
    `;
  }

  // --- Bucket Manager ---
  function renderBucketManager() {
    $("bucketManager").innerHTML = state.buckets.map((b) => `
      <span class="b-pill">
        <span class="swatch sw-${bucketIndex(b)}"></span>
        <span>${esc(b)}</span>
        ${state.buckets.length > 1 ? `<button type="button" data-rm-bucket="${esc(b)}" title="Remove bucket">&times;</button>` : ""}
      </span>
    `).join("");
  }

  // --- Markdown Export ---
  function entriesToMarkdown(list, title) {
    const totalMs = list.reduce((s, e) => s + Math.max(0, e.end - e.start), 0);
    const lines = [`# Time Blocks — ${title} (${fmtDur(totalMs)})`, ""];
    const groups = new Map();
    for (const e of list) {
      const k = localDayKey(e.start);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    for (const [dayKey, items] of groups.entries()) {
      const dayMs = items.reduce((s, e) => s + Math.max(0, e.end - e.start), 0);
      lines.push(`## ${dayKey} (${fmtDur(dayMs)})`);
      for (const e of items.slice().reverse()) {
        const note = e.note ? ` — ${e.note.replace(/\n+/g, " ")}` : "";
        lines.push(`- ${fmtHM(e.start)}–${fmtHM(e.end)} (${fmtDur(e.end - e.start, false)}) [${e.bucket}]${note}`);
      }
      lines.push("");
    }
    return lines.join("\n").trim() + "\n";
  }

  async function copyText(text, btn, doneLabel = "Copied") {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    if (btn) {
      const prev = btn.textContent;
      btn.textContent = doneLabel;
      setTimeout(() => { btn.textContent = prev; }, 1600);
    }
  }

  // --- Render All ---
  function renderAll() {
    renderTimerControls();
    renderStats();
    renderLog();
    renderBucketManager();
    renderSyncUI();
  }

  // --- Event Wiring ---
  function bindEvents() {
    $("bannerClose").addEventListener("click", () => { $("banner").hidden = true; });

    // Bucket & target selection
    $("bucketPicker").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-bucket]");
      if (!btn) return;
      const b = btn.dataset.bucket;
      selectedBucket = b;
      prefs.bucket = b;
      savePrefs();
      if (state.active) {
        state.active.bucket = b;
        state.active.updatedAt = Date.now();
        saveState();
        scheduleSync(500);
      }
      renderTimerControls();
    });

    $("targetPicker").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-target]");
      if (!btn) return;
      const m = Number(btn.dataset.target) || 0;
      selectedTarget = m;
      prefs.targetMin = m;
      savePrefs();
      if (state.active) {
        state.active.targetMin = m;
        state.active.updatedAt = Date.now();
        saveState();
        scheduleSync(500);
      }
      renderTimerControls();
    });

    // Active note input
    let noteSyncDebounce = null;
    $("activeNote").addEventListener("input", (ev) => {
      autoResize(ev.target);
      if (state.active) {
        state.active.note = ev.target.value;
        state.active.updatedAt = Date.now();
        saveState();
        clearTimeout(noteSyncDebounce);
        noteSyncDebounce = setTimeout(() => scheduleSync(1000), 1200);
      }
    });

    $("activeNote").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey && !state.active) {
        ev.preventDefault();
        startBlock();
      } else if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey) && state.active) {
        ev.preventDefault();
        stopAndLogBlock();
      }
    });

    $("primaryTimerBtn").addEventListener("click", () => {
      if (state.active) stopAndLogBlock();
      else startBlock();
    });

    $("discardBtn").addEventListener("click", discardBlock);
    $("floatBtn").addEventListener("click", toggleFloatWindow);

    // Manual drawer
    $("manualToggleBtn").addEventListener("click", () => {
      if ($("manualDrawer").hidden) openManualDrawer();
      else $("manualDrawer").hidden = true;
    });
    $("mCancelBtn").addEventListener("click", () => { $("manualDrawer").hidden = true; });
    $("mSaveBtn").addEventListener("click", saveManualBlock);

    $("manualBucketPicker").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-mbucket]");
      if (!btn) return;
      manualBucket = btn.dataset.mbucket;
      renderManualDrawerChips();
    });

    $("manualDurChips").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-mdur]");
      if (!btn) return;
      const mins = Number(btn.dataset.mdur);
      const r = readManualRange();
      const endMs = r ? r.end : Date.now();
      const startMs = endMs - mins * 60000;
      $("mDate").value = localDayKey(startMs);
      $("mStart").value = fmtHM(startMs);
      $("mEnd").value = fmtHM(endMs);
      updateManualPreview();
    });

    ["mDate", "mStart", "mEnd"].forEach((id) => {
      $(id).addEventListener("change", updateManualPreview);
    });

    // Stats period tabs & navigation
    $("periodTabs").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-period]");
      if (!btn) return;
      period = btn.dataset.period;
      periodOffset = 0;
      filterDay = null;
      renderStats();
      renderLog();
    });

    $("prevPeriodBtn").addEventListener("click", () => { periodOffset -= 1; filterDay = null; renderStats(); renderLog(); });
    $("nextPeriodBtn").addEventListener("click", () => { if (periodOffset < 0) { periodOffset += 1; filterDay = null; renderStats(); renderLog(); } });
    $("resetPeriodBtn").addEventListener("click", () => { periodOffset = 0; filterDay = null; renderStats(); renderLog(); });

    // Click bucket in stats to filter log
    $("splitBlock").addEventListener("click", (ev) => {
      const li = ev.target.closest("[data-stat-bucket]");
      if (!li) return;
      const b = li.dataset.statBucket;
      filterBucket = filterBucket === b ? "all" : b;
      renderLog();
    });

    // Hover/tap chart details & day filter
    $("chartBox").addEventListener("mouseover", (ev) => {
      const el = ev.target.closest("[data-tip]");
      if (el && $("chartDetail")) $("chartDetail").textContent = el.dataset.tip;
    });
    $("chartBox").addEventListener("click", (ev) => {
      const tipEl = ev.target.closest("[data-tip]");
      if (tipEl && $("chartDetail")) $("chartDetail").textContent = tipEl.dataset.tip;
      const dayEl = ev.target.closest("[data-day]");
      if (dayEl) {
        const dk = dayEl.dataset.day;
        filterDay = filterDay === dk ? null : dk;
        renderStats();
        renderLog();
      }
    });

    // Log filters
    $("logFilterBuckets").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-fbucket]");
      if (!btn) return;
      filterBucket = btn.dataset.fbucket;
      renderLog();
    });

    $("logSearch").addEventListener("input", (ev) => {
      searchQuery = ev.target.value;
      renderLog();
    });

    $("activeFilterNotice").addEventListener("click", (ev) => {
      if (ev.target.id === "clearDayFilterBtn") {
        filterDay = null;
        renderStats();
        renderLog();
      }
    });

    $("copyMdBtn").addEventListener("click", (ev) => {
      const win = getPeriodWindow();
      const md = entriesToMarkdown(filteredLogEntries(), filterDay || win.label);
      copyText(md, ev.target);
    });

    // Log entry inline editing
    let editDraftBucket = null;
    $("logList").addEventListener("click", (ev) => {
      const view = ev.target.closest("[data-edit]");
      if (view) {
        const id = view.dataset.edit;
        const entry = state.entries.find((x) => x.id === id);
        if (!entry) return;
        editingId = id;
        editDraftBucket = entry.bucket;
        deleteConfirmId = null;
        renderLog();
        const ta = $("edNote");
        if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
        return;
      }

      const bBtn = ev.target.closest("[data-ebucket]");
      if (bBtn) {
        editDraftBucket = bBtn.dataset.ebucket;
        bBtn.parentElement.querySelectorAll("[data-ebucket]").forEach((x) => {
          x.setAttribute("aria-pressed", String(x.dataset.ebucket === editDraftBucket));
        });
        return;
      }

      if (ev.target.closest("[data-cancel-edit]")) {
        editingId = null;
        deleteConfirmId = null;
        renderLog();
        return;
      }

      const saveBtn = ev.target.closest("[data-save-edit]");
      if (saveBtn) {
        const id = saveBtn.dataset.saveEdit;
        const entry = state.entries.find((x) => x.id === id);
        if (!entry) return;
        const dateStr = $("edDate").value;
        const sStr = $("edStart").value;
        const eStr = $("edEnd").value;
        const [y, mo, d] = dateStr.split("-").map(Number);
        const [sh, sm] = sStr.split(":").map(Number);
        const [eh, em] = eStr.split(":").map(Number);
        const start = new Date(y, mo - 1, d, sh, sm, 0, 0).getTime();
        const end = new Date(y, mo - 1, d, eh, em, 0, 0).getTime();
        if (!(end > start)) {
          $("edErr").textContent = "End time must be after start time.";
          return;
        }
        entry.bucket = editDraftBucket || entry.bucket;
        entry.start = start;
        entry.end = end;
        entry.note = $("edNote").value.trim();
        entry.updatedAt = Date.now();
        editingId = null;
        deleteConfirmId = null;
        saveState();
        renderAll();
        scheduleSync(300);
        return;
      }

      const delBtn = ev.target.closest("[data-del-edit]");
      if (delBtn) {
        const id = delBtn.dataset.delEdit;
        if (deleteConfirmId !== id) {
          deleteConfirmId = id;
          delBtn.textContent = "Confirm delete?";
          return;
        }
        const entry = state.entries.find((x) => x.id === id);
        if (entry) {
          entry.deletedAt = Date.now();
          entry.updatedAt = Date.now();
        }
        editingId = null;
        deleteConfirmId = null;
        saveState();
        renderAll();
        scheduleSync(300);
      }
    });

    // Sync & Settings panel
    function toggleSyncPanel(forceOpen) {
      const sec = $("syncSection");
      const open = typeof forceOpen === "boolean" ? forceOpen : sec.hidden;
      sec.hidden = !open;
      if (open) {
        if (syncCfg) {
          $("ghOwner").value = syncCfg.owner;
          $("ghRepo").value = syncCfg.repo;
          $("ghToken").value = syncCfg.token;
        }
        renderSyncUI();
        sec.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }

    $("syncToggleBtn").addEventListener("click", () => toggleSyncPanel());
    $("closeSyncBtn").addEventListener("click", () => toggleSyncPanel(false));

    $("syncSaveBtn").addEventListener("click", () => {
      const owner = $("ghOwner").value.trim();
      const repo = $("ghRepo").value.trim();
      const token = $("ghToken").value.trim();
      if (!owner || !repo || !token) {
        showBanner("Fill in GitHub user, private repo name, and token to connect.");
        return;
      }
      syncCfg = { owner, repo, path: "data.json", token };
      saveSyncCfg(syncCfg);
      lastQrUrl = "";
      syncNow(true);
    });

    $("syncNowBtn").addEventListener("click", () => syncNow(false));

    $("syncDisconnectBtn").addEventListener("click", () => {
      syncCfg = null;
      saveSyncCfg(null);
      lastSyncError = "";
      lastSyncedAt = 0;
      lastQrUrl = "";
      $("ghToken").value = "";
      renderSyncUI();
    });

    $("copyPairBtn").addEventListener("click", (ev) => {
      copyText(buildPairingUrl(), ev.target, "Link copied");
    });

    // Buckets manager
    $("addBucketBtn").addEventListener("click", () => {
      const name = $("newBucketIn").value.trim();
      if (!name || state.buckets.includes(name)) return;
      state.buckets.push(name);
      state.bucketsUpdatedAt = Date.now();
      $("newBucketIn").value = "";
      saveState();
      renderAll();
      scheduleSync(300);
    });

    $("bucketManager").addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-rm-bucket]");
      if (!btn || state.buckets.length <= 1) return;
      const name = btn.dataset.rmBucket;
      state.buckets = state.buckets.filter((b) => b !== name);
      state.bucketsUpdatedAt = Date.now();
      if (selectedBucket === name) selectedBucket = state.buckets[0];
      saveState();
      renderAll();
      scheduleSync(300);
    });

    // Backup export/import
    $("exportJsonBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `time-blocks-${localDayKey(Date.now())}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    $("importJsonIn").addEventListener("change", async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      try {
        const imported = normalizeState(JSON.parse(await file.text()));
        state = mergeStates(state, imported);
        saveState();
        renderAll();
        scheduleSync(300);
        showBanner(`Imported and merged ${imported.entries.filter((e) => !e.deletedAt).length} blocks.`);
      } catch {
        showBanner("Could not read that JSON file.");
      }
      ev.target.value = "";
    });

    $("copyAllMdBtn").addEventListener("click", (ev) => {
      copyText(entriesToMarkdown(visibleEntries(), "All blocks"), ev.target);
    });

    // Pull latest when returning to tab (e.g. switching between Mac and iPhone)
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        renderClockTick();
        if (syncCfg) syncNow(false);
      }
    });

    window.addEventListener("online", () => {
      if (syncCfg) syncNow(syncDirty);
    });

    // Escape closes drawers / editors
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        if (editingId) { editingId = null; deleteConfirmId = null; renderLog(); }
        else if (!$("manualDrawer").hidden) { $("manualDrawer").hidden = true; }
      }
    });
  }

  // --- Boot ---
  function boot() {
    initTheme();
    const justPaired = checkPairingHash();
    syncActiveNoteField();
    bindEvents();
    renderAll();

    // Register service worker for offline PWA support
    if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    // Live 1s clock ticker
    let tickCount = 0;
    setInterval(() => {
      tickCount += 1;
      renderClockTick();
      if (state.active && period === "today" && tickCount % 30 === 0) {
        renderStats();
      }
      if (syncCfg && !syncBusy && lastSyncedAt) {
        // Keep relative "synced · 2m ago" fresh
        $("syncLabel").textContent = lastSyncError ? "sync error" : (syncDirty ? "unsynced" : `synced · ${relTime(lastSyncedAt)}`);
      }
    }, 1000);

    // Initial sync if configured
    if (syncCfg) {
      syncNow(false);
    } else if (window.location.search.includes("setup")) {
      $("syncSection").hidden = false;
    }
    if (justPaired) {
      $("syncSection").hidden = true;
    }
  }

  boot();
})();
