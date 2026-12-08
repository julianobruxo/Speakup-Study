// Visual acceptance gate for /loja against the SoT (checks/fixtures/shop-sot-1376x768.jpg).
//
// Captures the shop at exactly 1376x768 @ DPR1 in a headless Chromium (Chrome or Edge) with a
// deterministic seeded state, then asserts geometry (±tolerance px), computed fonts, integer
// pixel-art scaling, card content and no-scroll. Firebase endpoints are blocked so the seeded
// state never leaves the machine (Google Fonts stay reachable — blocking them hides fonts).
//
// Usage:
//   node checks/validate-shop-visual.mjs                # spawns its own Vite dev server
//   node checks/validate-shop-visual.mjs --url http://localhost:5173
//   options: --out <dir> (default: <tmp>/speakup-shop-visual)  --browser <path>
// Env: SHOP_VISUAL_BROWSER=<path to chrome/msedge>
// Artifacts: impl.png, overlay-50.png, avatar-alpha.png, report.json in --out.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const OUT = resolve(arg("out") ?? join(tmpdir(), "speakup-shop-visual"));
mkdirSync(OUT, { recursive: true });
const VIEW = { width: 1376, height: 768 };
const SOT_PATH = join(ROOT, "checks/fixtures/shop-sot-1376x768.jpg");

// ---- Outer-chrome (Batch 5 — D1 Option A unified midnight-indigo & warm-cream chrome)
//      + internal Shop SoT targets (CSS px at 1376x768; strictly preserved) ----
const BOX = {
  ".canvas-header": [214, 0, 1376, 96],
  ".desktop-sidebar": [0, 0, 214, 768],
  ".sidebar-nav__item.is-active": [14, 285, 200, 333],
  ".home-sidebar-nightsky": [0, 507, 214, 768],
  ".coin-pill": [989, 29, 1078, 71],
  ".home-user-block": [1108, 25, 1350, 75],
  ".shop-console": [671, 116, 1350, 747],
  ".shop-filter-pill": [695, 226, 795, 258],
  ".shop-missions-btn": [1200, 226, 1328, 258],
  // Pedestal = SoT crop placed 1:1; edge-scan extent, ratified as contract A2 (Emenda 2).
  // Phase 2 hair reboot: the stage column moves down 44px so 24-row hair headroom clears the preview card,
  // and the "SEU AVATAR" plate / CTA are compact CSS controls (user decision, 2026-12-03).
  ".shop-stage__pedestal": [283, 476, 628, 655],
  ".shop-stage__ribbon": [381, 664, 530, 694],
  ".shop-stage__cta-btn": [392, 704, 520, 740],
};
const TAB = { count: 6, top: 133, bottom: 210, width: 98, firstLeft: 697 };
const CARD = { cols: [697, 858, 1018, 1178], width: 146, rows: [[274, 485], [498, 701]] };
const AVATAR_FIGURE = [400, 203, 510, 529, 4]; // visible pixels of the default HD stage avatar (Masculino · Magro + Clássico para o lado)
const TOL = 4;
// Sizes derived from unified Home chrome (outer) + SoT Shop console/stage (internal, strictly preserved).
const FONTS = {
  ".canvas-header__title": { family: "Pixelify Sans", weight: 700, size: [28, 34] },
  ".home-coin-pill__value": { family: "Inter", weight: 700, size: [17, 20] },
  ".shop-stage__ribbon-label": { family: "Pixelify Sans", weight: 700, size: [15, 17] },
  ".sidebar-nav__label": { family: "Pixelify Sans", weight: 600, size: [16, 18] },
  ".shop-tab__label": { family: "Roboto Condensed", weight: 700, size: [18, 20] },
  ".shop-filter-pill": { family: "Roboto Condensed", weight: 700, size: [17, 20] },
  ".shop-card__name": { family: "Roboto Condensed", weight: 700, size: [18, 20] },
  ".shop-card__status": { family: "Roboto Condensed", weight: 700, size: [18, 20] },
  ".shop-stage__cta-btn": { family: "Roboto Condensed", weight: 700, size: [17, 19] },
  ".shop-tip-bar__text": { family: "Roboto Condensed", weight: 700, size: [19, 21] },
};
const CARDS = [
  ["Comum", "Camiseta Básica", "Equipado"],
  ["Incomum", "Moletom Urbano", "50 Moedas"],
  ["Incomum", "Camisa Casual", "80 Moedas"],
  ["Raro", "Jaqueta College", "120 Moedas"],
  ["Raro", "Jaqueta Jeans", "150 Moedas"],
  ["Épico", "Casaco Noturno", "220 Moedas"],
  ["Lendário", "Manto Arcano", "350 Moedas"],
];
// The Ninja set and Royal Armor are retired; the Roupas grid retains the seven available SoT cards.
const EXTRA_CARDS = [];

// ---- infrastructure ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function findBrowser() {
  const candidates = [
    arg("browser"),
    process.env.SHOP_VISUAL_BROWSER,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error("No Chrome/Edge found. Pass --browser <path> or SHOP_VISUAL_BROWSER.");
  return found;
}

async function startVite() {
  const port = 5600 + Math.floor(Math.random() * 300);
  const proc = spawn(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "--port", String(port), "--strictPort"], {
    cwd: ROOT,
    stdio: "ignore",
  });
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) return { url, stop: () => proc.kill() };
    } catch {}
    await sleep(200);
  }
  proc.kill();
  throw new Error("Vite dev server did not start");
}

async function cdpSession(browserPath) {
  const port = 9400 + Math.floor(Math.random() * 400);
  const profile = mkdtempSync(join(tmpdir(), "shop-visual-profile-"));
  const proc = spawn(browserPath, [
    "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--hide-scrollbars",
    "--force-device-scale-factor=1", `--window-size=${VIEW.width},${VIEW.height}`, "about:blank",
  ], { stdio: "ignore" });
  let wsUrl;
  for (let i = 0; i < 75 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      wsUrl = list.find((t) => t.type === "page")?.webSocketDebuggerUrl;
    } catch {}
    if (!wsUrl) await sleep(200);
  }
  if (!wsUrl) { proc.kill(); throw new Error("Browser DevTools endpoint not reachable"); }
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) =>
    new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error("page eval failed: " + JSON.stringify(r.result.exceptionDetails).slice(0, 500));
    return r.result?.result?.value;
  };
  return { send, evaluate, close: () => { ws.close(); proc.kill(); } };
}

// ---- run ----
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail });
const within = (a, b, tol) => Math.abs(a - b) <= tol;

const vite = arg("url") ? { url: arg("url").replace(/\/$/, ""), stop: () => {} } : await startVite();
const cdp = await cdpSession(findBrowser());
try {
  const { send, evaluate } = cdp;
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: [
    "*identitytoolkit.googleapis.com*", "*securetoken.googleapis.com*", "*firestore.googleapis.com*",
    "*firebaseinstallations.googleapis.com*", "*firebaseio.com*", "*firebaseapp.com*", "*apis.google.com*",
    "*www.googleapis.com*",
  ] });
  await send("Emulation.setDeviceMetricsOverride", { ...VIEW, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.enable");

  // Seed: profile name, streak 2, missions profile+first-avatar done (Missões +50), Camiseta Básica
  // equipped, Tênis Royal owned+equipped, balance topped up to exactly 80 coins.
  await send("Page.navigate", { url: vite.url + "/" });
  await sleep(2500);
  const seed = await evaluate(`(async () => {
    localStorage.setItem("speakup-onboarding-v1-done", "true");
    const eng = await import("/src/services/progress/engagement.ts");
    const wal = await import("/src/services/progress/avatarWallet.ts");
    await eng.updateLocalProfile("Shaolin Matador de Porco", "blue");
    const db = await new Promise((res, rej) => { const q = indexedDB.open("practice-progress"); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    const iso = (d) => d.toLocaleDateString("sv-SE");
    await new Promise((res, rej) => { const t = db.transaction(["engagement"], "readwrite"); const s = t.objectStore("engagement");
      const g = s.get("local-player"); g.onsuccess = () => { const r = g.result; r.state.currentStreak = 2; r.state.longestStreak = Math.max(2, r.state.longestStreak || 0);
        r.state.lastActiveDate = iso(new Date()); r.state.activeDates = [iso(new Date(Date.now() - 864e5)), iso(new Date())]; s.put(r); };
      t.oncomplete = res; t.onerror = () => rej(t.error); });
    await wal.completeStarterMission("mission-profile-complete");
    await wal.grantCoins("visual-seed-shoes", 30);
    await wal.purchaseAvatarItem("shoes-sneakers-blue");
    await wal.equipAvatarItem("shoes", "shoes-sneakers-blue");
    await wal.equipAvatarItem("outfit", "outfit-free-masc"); // "Camiseta Básica"
    await wal.completeStarterMission("mission-first-avatar");
    const cur = await wal.readAvatarWallet();
    if (cur.coins < 80) await wal.grantCoins("visual-seed-topup", 80 - cur.coins);
    const w = await wal.readAvatarWallet();
    return { coins: w.coins, outfit: w.equipped.outfit, shoes: w.equipped.shoes };
  })()`);
  check("seed state", seed.coins === 80 && seed.outfit === "outfit-free-masc", seed);

  await send("Page.navigate", { url: vite.url + "/loja" });
  await sleep(3000);
  await evaluate(`document.fonts.ready.then(() => true)`);
  await evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((x) => /Voltar ao equipado/.test(x.textContent)); b && b.click(); return true; })()`);
  await sleep(500);

  const m = await evaluate(`(() => {
    const box = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
    const q = (s) => { const e = document.querySelector(s); return e ? box(e) : null; };
    const font = (s) => { const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e);
      const fam = c.fontFamily.split(",")[0].replace(/["']/g, "").trim();
      return { fam, weight: Number(c.fontWeight), size: parseFloat(c.fontSize),
        loaded: document.fonts.check(c.fontWeight + " " + c.fontSize + " \\"" + fam + "\\"") && [...document.fonts].some((f) => f.family.replace(/["']/g, "") === fam && f.status === "loaded") }; };
    const boxes = {}; for (const s of ${JSON.stringify(Object.keys(BOX))}) boxes[s] = q(s);
    const fonts = {}; for (const s of ${JSON.stringify(Object.keys(FONTS))}) fonts[s] = font(s);
    const scale = [];
    for (const img of document.querySelectorAll(".app-shell img")) {
      const r = img.getBoundingClientRect(); if (!r.width || !img.naturalWidth) continue;
      if (!/\\/(ui\\/(pixel|shop)|avatars)\\//.test(img.src)) continue;
      scale.push({ src: img.src.replace(location.origin, ""), sx: r.width / img.naturalWidth, sy: r.height / img.naturalHeight });
    }
    // CSS pixel art: backgrounds must render at natural size; border-image edges must tile (repeat), never stretch.
    const PIXEL_URL = /\\/ui\\/(pixel|shop)\\//;
    for (const el of document.querySelectorAll(".app-shell *")) {
      const r = el.getBoundingClientRect(); if (!r.width) continue;
      const label = el.getAttribute("class") || el.tagName;
      for (const pseudo of [null, "::before", "::after"]) {
        const c = getComputedStyle(el, pseudo);
        if (pseudo && c.content === "none") continue;
        if (PIXEL_URL.test(c.backgroundImage)) {
          const ok = /^auto( auto)?$/.test(c.backgroundSize) && c.backgroundRepeat === "no-repeat";
          scale.push({ src: "bg:" + label + (pseudo ?? ""), sx: ok ? 1 : NaN, sy: ok ? 1 : NaN, backgroundSize: c.backgroundSize });
        }
        if (PIXEL_URL.test(c.borderImageSource)) {
          const slice = parseFloat(c.borderImageSlice); const width = parseFloat(c.borderTopWidth);
          const ok = c.borderImageRepeat.split(" ").every((v) => v === "repeat") && slice === width;
          scale.push({ src: "border-image:" + label + (pseudo ?? ""), sx: ok ? 1 : NaN, sy: ok ? 1 : NaN, repeat: c.borderImageRepeat });
        }
      }
    }
    for (const svg of document.querySelectorAll(".app-shell svg[viewBox]")) {
      // pixel-art SVGs: sprite layers (<image>) or crisp-edged rect art (teasers)
      if (!svg.querySelector("image") && svg.getAttribute("shape-rendering") !== "crispEdges") continue;
      const r = svg.getBoundingClientRect(); const vb = svg.viewBox.baseVal; if (!r.width || !vb.width) continue;
      scale.push({ src: "svg:" + (svg.getAttribute("class") || svg.parentElement?.getAttribute("class") || "svg"), sx: r.width / vb.width, sy: r.height / vb.height });
    }
    const cards = [...document.querySelectorAll(".shop-grid .shop-card")].map((c) => ({ box: box(c),
      rarity: c.querySelector(".shop-card__rarity")?.textContent.trim(), name: c.querySelector(".shop-card__name")?.textContent.trim(),
      status: c.querySelector(".shop-card__status")?.textContent.trim() }));
    const tabs = [...document.querySelectorAll(".shop-tab")].map(box);
    return { boxes, fonts, scale, cards, tabs, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
      activeTab: document.querySelector(".shop-tab.is-active .shop-tab__label")?.textContent.trim() };
  })()`);

  check("viewport has no scroll", m.sw === VIEW.width && m.sh === VIEW.height, { scrollWidth: m.sw, scrollHeight: m.sh });
  check("active tab is Roupas", m.activeTab === "Roupas", m.activeTab);
  for (const [sel, [x0, y0, x1, y1, tol = TOL]] of Object.entries(BOX)) {
    const b = m.boxes[sel];
    check(`box ${sel}`, b && within(b[0], x0, tol) && within(b[1], y0, tol) && within(b[2], x1, tol) && within(b[3], y1, tol),
      { expected: [x0, y0, x1, y1], actual: b, tol });
  }
  check("tabs: 6 tabs, SoT row/width", m.tabs.length === TAB.count && within(m.tabs[0][0], TAB.firstLeft, TOL) &&
    m.tabs.every((t) => within(t[3], TAB.bottom, TOL) && within(t[2] - t[0], TAB.width, TOL)) &&
    m.tabs.filter((_, i) => i !== 2).every((t) => within(t[1], TAB.top, TOL)), m.tabs);
  check(`cards: 4x2 grid (${CARDS.length} SoT + ${EXTRA_CARDS.length} expansion)`, m.cards.length === CARDS.length + EXTRA_CARDS.length, m.cards.length);
  m.cards.slice(0, CARDS.length).forEach((c, i) => {
    const col = CARD.cols[i % 4]; const [top, bottom] = CARD.rows[Math.floor(i / 4)];
    check(`card ${i + 1} geometry`, within(c.box[0], col, TOL) && within(c.box[2] - c.box[0], CARD.width, TOL) &&
      within(c.box[1], top, TOL) && within(c.box[3], bottom, TOL), { expected: [col, top, col + CARD.width, bottom], actual: c.box });
    const [rarity, name, status] = CARDS[i] ?? [];
    check(`card ${i + 1} content`, c.rarity === rarity && c.name === name && c.status === status,
      { expected: CARDS[i], actual: [c.rarity, c.name, c.status] });
  });
  m.cards.slice(CARDS.length).forEach((c, offset) => {
    const idx = CARDS.length + offset;
    const col = CARD.cols[idx % 4];
    check(`card ${idx + 1} geometry`, within(c.box[0], col, TOL) && within(c.box[2] - c.box[0], CARD.width, TOL),
      { expectedCol: col, expectedWidth: CARD.width, actual: c.box });
    const [rarity, name, status] = EXTRA_CARDS[offset] ?? [];
    check(`card ${idx + 1} content`, c.rarity === rarity && c.name === name && c.status === status,
      { expected: EXTRA_CARDS[offset], actual: [c.rarity, c.name, c.status] });
  });
  for (const [sel, spec] of Object.entries(FONTS)) {
    const f = m.fonts[sel];
    check(`font ${sel}`, f && f.fam === spec.family && f.weight === spec.weight && f.loaded &&
      f.size >= spec.size[0] && f.size <= spec.size[1], { expected: spec, actual: f });
  }
  const badScale = m.scale.filter((s) => !Number.isFinite(s.sx) || Math.abs(s.sx - Math.round(s.sx)) > 0.01 || Math.abs(s.sy - Math.round(s.sy)) > 0.01 || s.sx < 0.99);
  check("pixel art rendered at integer scale", badScale.length === 0, badScale.length ? badScale : `${m.scale.length} assets OK`);

  // Full-viewport screenshot
  const shot = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, ...VIEW, scale: 1 } });
  writeFileSync(join(OUT, "impl.png"), Buffer.from(shot.result.data, "base64"));

  // Visible avatar figure: render only the stage avatar on a transparent background and measure alpha bbox.
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  await evaluate(`(() => { const st = document.createElement("style"); st.id = "__isolate";
    st.textContent = "html,body,*{background:transparent!important;box-shadow:none!important;border-color:transparent!important;color:transparent!important;filter:none!important} body *{visibility:hidden!important} .shop-stage__avatar,.shop-stage__avatar *{visibility:visible!important}";
    document.head.appendChild(st); return true; })()`);
  await sleep(150);
  const alphaShot = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, ...VIEW, scale: 1 } });
  writeFileSync(join(OUT, "avatar-alpha.png"), Buffer.from(alphaShot.result.data, "base64"));
  await evaluate(`document.getElementById("__isolate").remove()`);
  await send("Emulation.setDefaultBackgroundColorOverride", {});

  const sotB64 = readFileSync(SOT_PATH).toString("base64");
  const analysis = await evaluate(`(async () => {
    const load = (src) => new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = src; });
    const [impl, sot, alpha] = await Promise.all([
      load("data:image/png;base64,${shot.result.data}"),
      load("data:image/jpeg;base64,${sotB64}"),
      load("data:image/png;base64,${alphaShot.result.data}")]);
    const W = ${VIEW.width}, H = ${VIEW.height};
    const cv = (img) => { const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); x.drawImage(img, 0, 0, W, H); return x; };
    const a = cv(impl).getImageData(0, 0, W, H).data, b = cv(sot).getImageData(0, 0, W, H).data;
    let sum = 0, big = 0;
    for (let i = 0; i < a.length; i += 4) { const d = (Math.abs(a[i]-b[i]) + Math.abs(a[i+1]-b[i+1]) + Math.abs(a[i+2]-b[i+2])) / 3; sum += d; if (d > 48) big++; }
    const ov = document.createElement("canvas"); ov.width = W; ov.height = H; const o = ov.getContext("2d");
    o.drawImage(sot, 0, 0, W, H); o.globalAlpha = 0.5; o.drawImage(impl, 0, 0);
    const al = cv(alpha).getImageData(0, 0, W, H).data; let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (al[(y * W + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    return { meanAbsDiff: +(sum / (W * H)).toFixed(1), pctPixelsOver48: +(100 * big / (W * H)).toFixed(1),
      overlay: ov.toDataURL("image/png").split(",")[1], avatarFigure: x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1] };
  })()`);
  writeFileSync(join(OUT, "overlay-50.png"), Buffer.from(analysis.overlay, "base64"));
  const [ax0, ay0, ax1, ay1, atol] = AVATAR_FIGURE;
  const af = analysis.avatarFigure;
  check("stage avatar visible figure", af && within(af[0], ax0, atol) && within(af[1], ay0, atol) && within(af[2], ax1, atol) && within(af[3], ay1, atol),
    { expected: AVATAR_FIGURE.slice(0, 4), actual: af, tol: atol });

  const failed = results.filter((r) => !r.ok);
  const report = { when: new Date().toISOString(), url: vite.url, viewport: VIEW,
    tracking: { meanAbsDiff: analysis.meanAbsDiff, pctPixelsOver48: analysis.pctPixelsOver48, baseline: { meanAbsDiff: 80.6, pctPixelsOver48: 46.3 } },
    passed: results.length - failed.length, failed: failed.length, results };
  writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : "  " + JSON.stringify(r.detail)}`);
  console.log(`\ntracking (not a gate): mean abs diff ${analysis.meanAbsDiff}/255 (baseline 80.6), pixels Δ>48 ${analysis.pctPixelsOver48}% (baseline 46.3%)`);
  console.log(`artifacts: ${OUT}`);
  console.log(failed.length ? `\nshop visual gate: FAILED (${failed.length}/${results.length})` : `\nshop visual gate: PASSED (${results.length})`);
  process.exitCode = failed.length ? 1 : 0;
} finally {
  cdp.close();
  vite.stop();
}
