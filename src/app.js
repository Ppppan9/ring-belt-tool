import { SCHEMA, DEFAULTS, TOOL_ID, TOOL_ZH, SETTINGS_VERSION, loadSettings, saveSettings, exportSettingsJSON, importSettingsJSON, migrate } from './settings.js';
import { Game, TAU, wrap, clamp, ease } from './game.js';
import { makeBackground, designLayout } from './render.js';
import { Sfx } from './sfx.js';
import { DEFAULT_HAND } from './default_hand.js';
import { assetsReady } from './assets.js';
import { setTheme, spritePrefix, cpuBench, runJob, THEMES, theme, themeAssetsReady, otherThemeUrls, setBeltLook, beltImageReady, beltRect, beltLook, parseExportThemes, remapAssetKey } from './themes.js';
import { ADV_GROUP } from './settings.js';
import { enhanceSections, makeSwitch, themePicker, themeMultiPicker, panelEntrance, bindPress, themeCrossfade, levelFade, themeProgress } from './panelfx.js';
import { clipGeom } from './items.js';
import { frameItems, drawItems, clearSprites, allSprites, resetSpriteArchive, VIEW, useSpriteStore, cancelSpriteJobs, beginBudget, endBudget, BUDGET, ensureRecSprites } from './items.js';
import { createAERecorder } from './ae/recorder.js';
import { makeZip } from './ae/zip.js';
import { export3D } from './export3d/export3d.js';
import { applyPlayableMode, isPlayableNoHand, exportH5PlayableFromPage, bindEditorDevicePreview, markH5DeviceCustomIfSizeEdited, applyH5DevicePresetToSettings } from './h5/index.js';
export const APP_VERSION = '2.0.2';
const $ = id => document.getElementById(id);
let S = loadSettings();
const Q = new URLSearchParams(location.search), DET = Q.has('det');
const cv = $('stage'), g = cv.getContext('2d');
const sfx = new Sfx(() => S); import * as SFXAPI from "./audio.js"; window.__sfxApi = SFXAPI; /* phase41：测试用 */
const game = new Game(S, sfx);
sfx.clock = () => game.time; // 音效节流按游戏时间（确定性）
let bg = null, handImg = null;
// 带面上传图异步解码：解码完再重建一次背景（避免首帧用默认带面）
// phase16：背景按 主题+带面外观 缓存；精灵仓库按设置签名分库（切主题不清空）；交互模式下缺失材质分帧生成
const bgCache = new Map(); let bgJob = null;
const bgKey = () => S.theme + '|' + JSON.stringify(beltLook());
const spriteSig = () => JSON.stringify([Object.keys(S).filter(k => k.startsWith('col')).sort().map(k => S[k]), S.ringThick, S.boxCapacity]);
function setBg(c) { bg = c; bgJob = null; const k = bgKey(); bgCache.delete(k); if (!c.__miss) bgCache.set(k, c); while (bgCache.size > 6) bgCache.delete(bgCache.keys().next().value); return c; }
const syncBg = () => setBg(makeBackground(864, 1920));
window.addEventListener('rb-tex', () => { if (bg && bg.__miss) { syncBg(); clearSprites(); } });
const ASYNC = !DET && !window.__PLAYABLE__;
const detectSlow = () => { BUDGET.slow = Q.get('quality') === 'low' || (Q.get('quality') !== 'high' && cpuBench() > 12); }; detectSlow();
function beltLate() { if (S.beltFaceImage && !beltLook().imgLoaded) beltImageReady().then(() => { syncBg(); clearSprites(); }); }
function applyCanvas() { cv.width = S.canvasW; cv.height = S.canvasH; setTheme(S.theme); setBeltLook(S); useSpriteStore(spriteSig()); game.spriteCache = {}; syncBg(); clearSprites(); beltLate(); }
let prog = null, progOn = false;
function applyTheme(async = false) {
  const prevP = spritePrefix(); setTheme(S.theme); setBeltLook(S); useSpriteStore(spriteSig()); cancelSpriteJobs(); bgJob = null;
  BUDGET.fbPrefix = async && prevP !== spritePrefix() ? prevP : null; BUDGET.made = 0;
  const k = bgKey(); if (bgCache.has(k)) bg = bgCache.get(k); else if (async) bgJob = { k, memo: new Map() }; else syncBg();
  if (async) { progOn = true; detectSlow(); } beltLate();
}
function runBg() { if (!bgJob || performance.now() >= BUDGET.deadline) return; const j = bgJob, r = runJob(j.memo, BUDGET.deadline, () => makeBackground(864, 1920), BUDGET.slow ? 1 : 0); if (r && bgJob === j) { setBg(r.v); BUDGET.made++; } }
const themeBusy = () => !!bgJob || BUDGET.pending > 0;
function progress() {
  if (!progOn) return; prog = prog || themeProgress(cv);
  if (!themeBusy()) { progOn = false; prog.end(); BUDGET.fbPrefix = null; return; }
  const name = (THEMES[S.theme] || {}).name || S.theme, lq = BUDGET.lqPending > 0 || !!bgJob;
  prog.update(lq ? `正在生成${name}材质…` : `正在精修${name}材质…`, BUDGET.made, BUDGET.made + BUDGET.pending + (bgJob ? 1 : 0));
}
function loadHand() { const v = S.handImage; if (!v || isPlayableNoHand()) { handImg = null; return; } const im = new Image(); im.src = v === '__default__' ? DEFAULT_HAND : v; handImg = im; clearSprites(); }
function rnd(a, b) { return a + Math.random() * (b - a); }
function toast(m, ms = 2600) { const t = $('toast'); if (!t) return; t.textContent = m; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms); }
function status(m) { const s = $('status'); if (s) s.textContent = m; }

// ---------------- 手指 ----------------
const finger = { x: 600, y: 1500, visible: false, press: 0, down: false };
const handVisible = () => !isPlayableNoHand() && finger.visible && !!handImg && !!(handImg.naturalWidth || handImg.width);
let auto = null;
function autoStart() { if (game.state !== 'play' && game.state !== 'lc') restart(); auto = { q: [], t: 0, step: 0, cur: null, wait: S.autoStartDelay / 1000 }; finger.visible = true; ui.autoBtn.textContent = '■ 停止'; if (S.autoRec && !rec) startRec(); }
function autoStop() { auto = null; game.pointerUp(); finger.down = false; finger.press = 0; if (!S.manualHand) finger.visible = false; ui.autoBtn.textContent = '▶ 自动通关'; updateCursor(); }
function planNext() {
  const lv = game.lv, sp = S.autoSpeed; const mv = () => rnd(S.moveMin, S.moveMax) / 1000 / sp, dl = () => (rnd(S.delayMin, S.delayMax) + (Math.random() < S.thinkChance ? Math.random() * S.thinkMax : 0)) / 1000 / sp;
  if (game.state === 'lc') { if (game.isEnded() && !S.loopLevels) return null; return [{ k: 'wait', c: () => game.lcT > 1.25, max: 5 }, { k: 'tap' }]; } /* 无结算页：自动通关停留片刻后自行续关 */
  if (game.state !== 'play') return [{ k: 'pause', d: 0.1 }];
  if (auto.lvKey !== lv) { auto.lvKey = lv; auto.step = 0; auto.tries = 0; } const plan = lv.plan || []; while (auto.step < plan.length) { const [id, mode] = plan[auto.step]; const r = game.rings.find(r => r.id === id); if (r && r.alive) break; auto.step++; auto.tries = 0; } /* phase47：环已脱开前进到下一步时重置尝试次数（否则耐心等待/停顿只在第 1 次生效，被跳过） */
  if (auto.step >= plan.length) return [{ k: 'pause', d: 0.2 }];
  let [id, mode, spd = 1, pre = 0, settle = false] = plan[auto.step]; if (S.autoUnlockFirst !== false) { if (mode === 'spill') { mode = 'detach'; spd = 1; } settle = false; pre = 0; } /* phase45：自动通关优先解环——不先倒球、不等球落定/传送带，直接转到缺口脱扣；phase48：spill→detach 时复位 spd（L3 黄环 0.12 是慢倒球用的，解环不该慢转） */ if (mode === 'spill' || (auto.tries = (auto.tries || 0) + 1) > 3) { auto.step++; auto.tries = 0; } const r = game.rings.find(r => r.id === id);
  const gp = () => game.grabPoint(r); const j = S.jitter;
  const loose = () => game.balls.some(b => b.state === 'free' && !game.rings.some(q => q.alive && Math.hypot(b.x - q.c[0], b.y - q.c[1]) < q.R));
  const beltBusy = () => { if (game.drops.length || game.flyBricks && game.flyBricks.length || game.cols.some(c => c.completeT != null || c.shift > 0)) return true; if (game.balls.some(b => b.state === 'free' && !game.rings.some(q => q.alive && Math.hypot(b.x - q.c[0], b.y - q.c[1]) < q.R))) return true; const open = new Set(game.cols.map(c => c.stack[0]).filter(t => t && t.n + t.pend < S.boxCapacity).map(t => t.color)); return game.belt.slots.some(b => b && open.has(b.color)); }; /* phase46：耐心版——等空中球落定、带上能入盒的球全部入盒（剩下的只是暂无可去盒子的球） */
  const patient = S.autoPatient && auto.tries <= 1 ? [{ k: 'wait', patient: id, c: () => { const busy = beltBusy(); if (busy) auto.calm = 0; return (!busy && (auto.calm = (auto.calm || 0) + 1) > 20) || game.state !== 'play'; }, max: 60 }] : []; /* 需连续稳定 20 帧（防止球刚落地的瞬间误判） */
  return [...patient, ...(settle && auto.tries <= 1 ? [{ k: 'wait', c: () => !loose(), max: 10 }] : []), ...(pre && auto.tries <= 1 ? [{ k: 'pause', d: pre / sp }] : []), { k: 'moveTo', f: gp, j, d: mv() }, { k: 'down', r }, { k: 'drag', r, mode, spd }, { k: 'wait', c: () => !r.alive || (mode === 'spill' && game.ringBalls(r) === 0), max: mode === 'spill' ? 6 / Math.min(1, spd) : 1.5 }, { k: 'up' }, { k: 'pause', d: dl() }];
}
function autoUpdate(dt) {
  if (!auto) return; if (auto.wait > 0) { auto.wait -= dt; return; }
  if (game.isEnded() && game.lcT > 0.3 && !S.loopLevels) { finishAuto(); return; }
  if (!auto.cur) { if (!auto.q.length) { const n = planNext(); if (!n) { finishAuto(); return; } auto.q = n; } auto.cur = auto.q.shift(); auto.t = 0; const c = auto.cur; if (c.k === 'move' || c.k === 'moveTo') { const p = c.k === 'moveTo' ? c.f() : c; c.x0 = finger.x; c.y0 = finger.y; c.x1 = p.x + (c.j ? rnd(-c.j, c.j) * 0.3 : 0); c.y1 = p.y + (c.j ? rnd(-c.j, c.j) * 0.3 : 0); } if (c.k === 'drag') { c.total = c.r.alive ? wrap(game.planTarget(c.r, c.mode)) : 0; if (c.mode === 'detach') c.total += Math.sign(c.total || 1) * 0.12; /* 拖到缺口正对卡扣（真正解锁角）再略过一点 */ if (c.mode === 'spill' && c.r.alive && c.r.p) { const d = wrap(game.planTarget(c.r, 'detach')); if (Math.sign(d) === Math.sign(c.total) && Math.abs(d) < Math.abs(c.total) + 0.6) c.total -= Math.sign(c.total) * Math.PI * 2; } /* 倒球时绕开解锁角，避免途中误脱 */ c.done = 0; c.lastA = Math.atan2(finger.y - c.r.c[1], finger.x - c.r.c[0]); } }
  const c = auto.cur; auto.t += dt;
  if (c.k === 'pause') { if (auto.t >= c.d) auto.cur = null; }
  else if (c.k === 'move' || c.k === 'moveTo') { const u = Math.min(1, auto.t / c.d), e = u < .5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2; finger.x = c.x0 + (c.x1 - c.x0) * e; finger.y = c.y0 + (c.y1 - c.y0) * e - Math.sin(u * Math.PI) * 20; if (u >= 1) auto.cur = null; }
  else if (c.k === 'down') { finger.down = true; game.pointerDown(finger.x, finger.y, c.r); auto.cur = null; }
  else if (c.k === 'up') { finger.down = false; game.pointerUp(); auto.cur = null; }
  else if (c.k === 'tap') { if (auto.t < 0.09) finger.down = true; else { finger.down = false; game.continueNext(); auto.cur = null; } }
  else if (c.k === 'drag') { const r = c.r; if (!r.alive || !game.drag) { auto.cur = null; return; } const w = S.dragSpeed * Math.PI / 180 * S.autoSpeed * (c.spd || 1) * dt; const rem = c.total - c.done; const st = Math.sign(rem) * Math.min(Math.abs(rem), w); c.done += st; const a = c.lastA + st; c.lastA = a; const rr = Math.hypot(finger.x - r.c[0], finger.y - r.c[1]); finger.x = r.c[0] + rr * Math.cos(a); finger.y = r.c[1] + rr * Math.sin(a); game.pointerMove(finger.x, finger.y); if (Math.abs(rem) < 1e-3) auto.cur = null; }
  else if (c.k === 'wait') { if (c.patient && !c.t0) { c.t0 = game.time; c.b0 = game.belt.slots.filter(Boolean).length; } if (c.c() || auto.t > c.max) { if (c.patient) (window.__autoLog = window.__autoLog || []).push({ next: c.patient, waited: +(game.time - c.t0).toFixed(2), beltBefore: c.b0, beltAfter: game.belt.slots.filter(Boolean).length }); auto.cur = null; } }
}
function finishAuto() { const wasRec = !!rec; autoStop(); if (wasRec && S.autoStop) setTimeout(() => stopRec(), S.tailSec * 1000); }

// ---------------- 手动操作 ----------------
function toDesign(e) { const b = cv.getBoundingClientRect(); const px = (e.clientX - b.left) * cv.width / b.width, py = (e.clientY - b.top) * cv.height / b.height; const L = designLayout(cv.width, cv.height); return [(px - L.ox) / L.s, (py - L.oy) / L.s]; }
function updateCursor() { cv.style.cursor = handVisible() && S.hideCursor ? 'none' : 'pointer'; }
cv.addEventListener('pointerdown', e => { sfx.resume(); if (auto) return; const [x, y] = toDesign(e); try { cv.setPointerCapture(e.pointerId); } catch (_) { } finger.x = x; finger.y = y; finger.down = true; if (S.manualHand) finger.visible = true; grabs++; if (game.state === 'lc') { if (window.__PLAYABLE__) game.continueNext(); /* 编辑器内只认面板“⏭ 下一关”；试玩包无面板，点盘面续关 */ updateCursor(); return; } game.pointerDown(x, y); updateCursor(); });
cv.addEventListener('pointermove', e => { const [x, y] = toDesign(e); if (!auto) { finger.x = x; finger.y = y; if (S.manualHand) finger.visible = true; game.pointerMove(x, y); } updateCursor(); });
cv.addEventListener('pointerup', () => { if (auto) return; finger.down = false; game.pointerUp(); updateCursor(); });
cv.addEventListener('pointerleave', () => { if (!auto && !finger.down) { finger.visible = false; updateCursor(); } });
let grabs = 0;

// ---------------- 录制 + AE 记录 ----------------
let rec = null;
const ae = createAERecorder({ env: () => ({ S, items: curItems, view: VIEW, sprites: allSprites }), now: () => game.time * 1000, sfx, sprites: allSprites, version: APP_VERSION });
let curItems = [], aeLast = null;
function aeStart() { resetSpriteArchive(); ae.start(); setAeBtn(); status('AE 记录中…'); }
function aeStop() { const r = ae.stop(); if (r) aeLast = r; sfx.hook = null; setAeBtn(); status(r ? `AE 记录完成：${r.frames} 帧，${r.tracks.size} 个元素` : ''); return r; }
function cloneRecMapped(rec, tid) {
  const from = (rec.S && rec.S.theme) || 'default';
  const tracks = new Map();
  for (const tr of rec.tracks.values()) {
    const asset = remapAssetKey(tr.asset, from, tid);
    tracks.set(tr.id + '|' + asset, { ...tr, asset });
  }
  return { ...rec, tracks, S: { ...rec.S, theme: tid } };
}
async function prepareExportTheme(tid) {
  setTheme(tid); setBeltLook(S); await themeAssetsReady(); await beltImageReady();
  const k = bgKey(); if (bgCache.has(k)) bg = bgCache.get(k); else syncBg();
}
async function restoreLiveTheme(live) {
  S.theme = live; setTheme(live); setBeltLook(S); await themeAssetsReady();
  const k = bgKey(); if (bgCache.has(k)) bg = bgCache.get(k); else syncBg();
}
async function zipMany(outs, kind) {
  if (outs.length === 1) { download(outs[0].blob, outs[0].name); return outs[0]; }
  const files = [];
  for (const o of outs) files.push({ name: `${o.theme}/${o.name}`, data: new Uint8Array(await o.blob.arrayBuffer()) });
  const blob = makeZip(files), name = `ring-belt_${kind}_themes_${stamp()}.zip`;
  download(blob, name); return { blob, name, themes: outs.map(o => o.theme), parts: outs };
}
// 导出互斥：AE/3D/H5 都会临时切换 S.theme 逐主题打包，并发（双击/录制结束自动导出+手动导出）会互相串主题、重复下载
let exportBusy = null;
function exportLock(kind, fn) {
  return async (...a) => {
    if (exportBusy) { toast(`正在导出 ${exportBusy}，请等待完成后再导出`); return null; }
    exportBusy = kind; setExportBtns(true);
    try { return await fn(...a); }
    catch (e) { status(`${kind} 导出失败：${e && e.message || e}`); throw e; }
    finally { exportBusy = null; setExportBtns(false); }
  };
}
function setExportBtns(on) { document.querySelectorAll('#btn_aeExport,#btn_export3d,#btn_exportH5').forEach(b => { b.disabled = on; }); }
window.__exportBusy = () => exportBusy;
const aeExport = exportLock('AE', aeExportRaw), do3D = exportLock('3D', do3DRaw), exportH5 = exportLock('H5', exportH5Raw);
const stepTxt = (i, n) => n > 1 ? `（${i + 1}/${n}）` : '';
// v1.0.x：AE 导出选项（帧率/尺寸/关键帧方式/命名/音频）取导出当下的设置；以前按「开始记录」那一刻冻结，记录后再改选项点「导出 ZIP」不生效
const aeNow = () => ({ aeFps: S.aeFps, aeSize: S.aeSize, aeSampling: S.aeSampling, aeNames: S.aeNames, aeAudio: S.aeAudio, aeSaveAep: S.aeSaveAep });
async function aeExportRaw(r = aeLast, So) {
  if (ae.rec) aeStop(), r = aeLast; if (!r) { toast('没有 AE 记录：请先点“● 开始记录”或开启录制同步'); return null; }
  const themes = parseExportThemes(S.exportThemes), live = S.theme, outs = [];
  try {
    for (const [i, tid] of themes.entries()) {
      status(`正在打包 AE${stepTxt(i, themes.length)}：${(THEMES[tid] || {}).name || tid}…`);
      S.theme = tid; await prepareExportTheme(tid);
      const rec2 = cloneRecMapped(r, tid); ensureRecSprites(rec2, game, { ...S, theme: tid }, bg);
      const out = await ae.exportZip(rec2, { ...aeNow(), ...(So || {}) }); out.name = out.name.replace('_ae_export_', `_ae_${tid}_`); out.theme = tid; outs.push(out);
    }
    const pack = await zipMany(outs, 'ae');
    const names = themes.map(t => (THEMES[t] || {}).name || t).join('、');
    status(`AE 已导出：${names}`); toast(`AE 已导出主题：${names}`); window.__lastAE = pack; return pack;
  } finally { await restoreLiveTheme(live); }
}
async function do3DRaw() {
  if (ae.rec) aeStop(); if (!aeLast) { toast('没有记录：请先自动通关（或录制/AE 记录）'); return null; }
  const themes = parseExportThemes(S.exportThemes), live = S.theme, outs = [];
  try {
    for (const [i, tid] of themes.entries()) {
      status(`正在生成 3D${stepTxt(i, themes.length)}：${(THEMES[tid] || {}).name || tid}…`);
      S.theme = tid; await prepareExportTheme(tid);
      const rec2 = cloneRecMapped(aeLast, tid); ensureRecSprites(rec2, game, { ...S, theme: tid }, bg);
      const aeR = await ae.exportZip(rec2, { aeSampling: 'bake', aeNames: 'en', aeSize: 'canvas', aeAudio: 'both', aeFps: +S.export3dFps || 30 }); const AS = allSprites();
      const r = await export3D({ S: { ...S, theme: tid }, aeResult: aeR, api: { colorHex: c => game.color(c), spriteK: id => AS[id] ? AS[id].c.width / AS[id].w : 1 } });
      r.name = r.name.replace('_3d_export_', `_3d_${tid}_`); r.theme = tid; outs.push(r);
    }
    const pack = await zipMany(outs, '3d');
    const names = themes.map(t => (THEMES[t] || {}).name || t).join('、');
    status(`3D 已导出：${names}`); toast(`3D 已导出主题：${names}`); window.__last3D = pack; return pack;
  } finally { await restoreLiveTheme(live); }
}
function setAeBtn() { const b = ui.aeToggle; if (b) b.textContent = ae.rec ? '■ 停止记录' : '● 开始记录'; }
function pickMime() { const H264 = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.4D401F,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2'], c = S.recFormat === 'webm' ? ['video/webm;codecs=vp9,opus', 'video/webm'] : S.recFormat === 'mp4' ? [...H264, 'video/mp4'] : [...H264, 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']; /* 优先显式 H.264+AAC（剪映/AE/手机都能放），不支持时才退回浏览器默认 mp4/webm */ return c.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || ''; }
function startRec() { sfx.resume(); const st = cv.captureStream(+S.recFps); sfx.ensure(); if (sfx.dest) sfx.dest.stream.getAudioTracks().forEach(t => st.addTrack(t)); const mime = pickMime(); const mr = new MediaRecorder(st, { mimeType: mime || undefined, videoBitsPerSecond: S.recBitrate * 1e6 }); const chunks = []; mr.ondataavailable = e => e.data.size && chunks.push(e.data); mr.onstop = () => { const type = mr.mimeType || 'video/webm'; const blob = new Blob(chunks, { type }); window.__lastRec = { size: blob.size, type }; download(blob, `${TOOL_ID}_${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`); }; mr.start(200); rec = mr; ui.recBtn.textContent = '■ 停止录制'; $('recInfo').textContent = '● 录制中'; if (S.aeWithRec && !ae.rec) aeStart(); }
function stopRec() { if (!rec) return; rec.stop(); rec = null; ui.recBtn.textContent = '⏺ 开始录制'; $('recInfo').textContent = ''; if (S.aeWithRec && ae.rec) { aeStop(); aeExport().catch(e => toast('AE 导出失败：' + e.message)); } }
function stamp() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; }
function download(blob, name) { window.__downloads = (window.__downloads || []).concat(name); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

// ---------------- 游戏控制 ----------------
function restart() { game.loadLevel((Q.has('level') ? +Q.get('level') : S.startLevel) - 1); } /* ?level=6 直达第 6 关 */
function newRound() { game.seed = (Math.random() * 1e9) | 0; game.loadLevel(game.levelIdx, { shuffle: true }); }

// ---------------- UI ----------------
const ui = {};
function buildUI() {
  $('ver').textContent = 'v' + APP_VERSION;
  ui.autoBtn = $('btnAuto'); ui.autoBtn.onclick = () => auto ? autoStop() : autoStart();
  ui.recBtn = $('btnRec'); ui.recBtn.onclick = () => rec ? stopRec() : startRec();
  $('btnRestart').onclick = () => { autoStop(); restart(); };
  $('btnNew').onclick = () => { autoStop(); newRound(); };
  $('btnNext').onclick = () => { autoStop(); levelFade(cv, DET); game.loadLevel((game.levelIdx + 1) % game.levelCount()); };
  $('btnShot').onclick = () => cv.toBlob(b => download(b, `${TOOL_ID}_${stamp()}.png`));
  $('btnExport').onclick = () => download(new Blob([exportSettingsJSON(S)], { type: 'application/json' }), `${TOOL_ID}_settings_${stamp()}.json`);
  const imp = $('importFile'); $('btnImport').onclick = () => imp.click();
  imp.onchange = () => { const f = imp.files[0]; if (!f) return; f.text().then(t => { try { S = importSettingsJSON(t); onSettings(true); toast('设置已导入'); } catch (e) { toast('导入失败：' + e.message); } imp.value = ''; }); };
  $('btnReset').onclick = () => { if (DET || confirm('恢复全部默认设置？')) { S = { ...DEFAULTS }; onSettings(true); toast('已恢复默认'); } };
  buildPanel(); bindPress(document.getElementById('panelHead')); if (!buildPanel.entered) { buildPanel.entered = 1; panelEntrance(); }
}
// 上传的带面图：等比缩到 ≤maxW×maxH 再转 JPEG（PNG 带透明则保留 PNG），避免 H5/AE 包体膨胀
function shrinkImage(url, maxW, maxH) { return new Promise(res => { const im = new Image(); im.onload = () => { const sc = Math.min(1, maxW / im.width, maxH / im.height), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * sc)); c.height = Math.max(1, Math.round(im.height * sc)); const g = c.getContext('2d'); g.drawImage(im, 0, 0, c.width, c.height); const png = /^data:image\/png/.test(url); res(c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.86)); }; im.onerror = () => res(url); im.src = url; }); }
const BELT_KEYS = new Set(['beltFaceBright', 'beltFaceSat', 'beltFaceHue', 'beltFaceContrast', 'beltFaceImage']);
let beltT = 0;
function applyBelt() { if (!setBeltLook(S)) return; beltImageReady().then(() => { syncBg(); clearSprites(); }); }
const ACTIONS = { _beltFaceReset: () => { for (const k of BELT_KEYS) S[k] = DEFAULTS[k]; onSettings(true); }, _aeToggle: () => ae.rec ? aeStop() : aeStart(), _aeExport: () => aeExport().catch(e => toast('AE 导出失败：' + e.message)), _export3d: () => do3D().catch(e => toast('3D 导出失败：' + e.message)), _exportH5: () => exportH5().catch(e => toast('H5 导出失败：' + e.message)) };
function buildPanel() {
  const P = $('panelBody'); P.innerHTML = '';
  const advD = document.createElement('details'); advD.className = 'adv'; advD.id = 'advSettings'; advD.open = !!buildPanel.advOpen; advD.ontoggle = () => { buildPanel.advOpen = advD.open; };
  { const s = document.createElement('summary'); s.textContent = ADV_GROUP + '（不常用）'; advD.appendChild(s); }
  for (const [gname, items] of SCHEMA) {
    const d = document.createElement('details'); d.open = gname === '关卡与玩法' || gname === '主题'; const s = document.createElement('summary'); s.textContent = gname; d.appendChild(s);
    let advHead = null;
    for (const [k, label, t, def, ex = {}] of items) {
      const host = ex.adv ? (advHead || (advHead = (() => { const h = document.createElement('div'); h.className = 'advSub'; h.textContent = gname; advD.appendChild(h); return advD; })())) : d;
      const row = document.createElement('label'); row.className = 'row'; const sp = document.createElement('span'); sp.textContent = label; row.appendChild(sp); let inp;
      if (t === 'button') { inp = document.createElement('button'); inp.textContent = label; inp.id = 'btn' + k; sp.textContent = ''; if (exportBusy && /^_(aeExport|export3d|exportH5)$/.test(k)) inp.disabled = true; inp.onclick = e => { e.preventDefault(); ACTIONS[k] && ACTIONS[k](); }; if (k === '_aeToggle') ui.aeToggle = inp; }
      else if (t === 'bool') { inp = document.createElement('input'); inp.type = 'checkbox'; inp.checked = !!S[k]; inp.onchange = () => set(k, inp.checked); row.classList.add('t-switch'); }
      else if (t === 'select') { inp = document.createElement('select'); ex.options.forEach(([v, l]) => { const o = document.createElement('option'); o.value = v; o.textContent = l; inp.appendChild(o); }); inp.value = S[k]; inp.onchange = () => set(k, typeof def === 'number' ? +inp.value : inp.value); }
      else if (t === 'num') { inp = document.createElement('input'); inp.type = 'number'; Object.assign(inp, { min: ex.min, max: ex.max, step: ex.step }); inp.value = S[k]; inp.onchange = () => set(k, +inp.value); }
      else if (t === 'range') { inp = document.createElement('span'); inp.className = 'rng'; const r = document.createElement('input'); r.type = 'range'; Object.assign(r, { min: ex.min, max: ex.max, step: ex.step }); r.value = S[k]; r.dataset.key = k; const o = document.createElement('output'); const fmt = v => (+v).toFixed(ex.step >= 1 ? 0 : 2); o.textContent = fmt(S[k]); r.oninput = () => { o.textContent = fmt(r.value); set(k, +r.value); }; inp.append(r, o); }
      else if (t === 'color') { inp = document.createElement('input'); inp.type = 'color'; inp.value = S[k]; inp.oninput = () => set(k, inp.value); }
      else if (t === 'area') { inp = document.createElement('textarea'); inp.value = S[k]; inp.onchange = () => set(k, inp.value); }
      else if (t === 'file') { inp = document.createElement('span'); const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.onchange = () => { const r = new FileReader(); r.onload = () => k === 'beltFaceImage' ? shrinkImage(r.result, 900, 200).then(u => set(k, u)) : set(k, r.result); r.readAsDataURL(f.files[0]); }; const c = document.createElement('button'); c.textContent = '内置'; c.onclick = e => { e.preventDefault(); set(k, k === 'handImage' ? DEFAULT_HAND : ''); }; if (k === 'beltFaceImage') c.textContent = '默认'; const x = document.createElement('button'); x.textContent = '清除'; x.onclick = e => { e.preventDefault(); set(k, ''); }; inp.append(f, c, x); }
      else { inp = document.createElement('input'); inp.type = 'text'; inp.value = S[k]; inp.onchange = () => set(k, inp.value); }
      if (t !== 'button' && t !== 'range') inp.dataset.key = k; if (ex.adv) row.dataset.adv = '1';
      if (t === 'bool') { row.appendChild(makeSwitch(inp)); host.appendChild(row); continue; }
      if (k === 'theme') { const tp = themePicker(inp, ex.options); tp.prepend(sp); sp.className = 'tp-l'; host.appendChild(tp); continue; }
      if (k === 'exportThemes' || ex.multiTheme) { const tp = themeMultiPicker(inp, ex.options || []); tp.prepend(sp); sp.className = 'tp-l'; host.appendChild(tp); continue; }
      row.classList.add('t-' + t); row.appendChild(inp); host.appendChild(row);
    }
    P.appendChild(d);
  }
  P.appendChild(advD);
  enhanceSections(P);
  setAeBtn();
}
const RELOAD_KEYS = new Set(['levelsJson', 'beltSlots', 'ballRadius', 'ringThick', 'colorMap', 'useArtGap', 'startLevel', 'boxCapacity']);
function set(k, v) { if (exportBusy && (k === 'theme' || k === 'exportThemes')) { toast(`正在导出 ${exportBusy}，完成后再切换主题`); buildPanel(); return; } S[k] = v; if (k === 'h5Device') applyH5DevicePresetToSettings(S); if (k === 'h5DeviceW' || k === 'h5DeviceH') markH5DeviceCustomIfSizeEdited(S); onSettings(k.startsWith('h5Device'), k); }
function onSettings(rebuild, k) { game.S = S; saveSettings(S); if (rebuild) buildPanel(); if (rebuild || k === 'canvasW' || k === 'canvasH') applyCanvas(); else if (BELT_KEYS.has(k)) { clearTimeout(beltT); beltT = setTimeout(applyBelt, k === 'beltFaceImage' ? 0 : 40); } else if (k === 'theme') { const fin = themeCrossfade(cv, DET || !!auto || !!rec); applyTheme(ASYNC); fin(); } if (rebuild || (k && (k.startsWith('col') || k === 'ringThick' || k === 'boxCapacity'))) { game.spriteCache = {}; clearSprites(); } if ((rebuild && k !== 'h5Device' && !(k || '').startsWith('h5Device')) || RELOAD_KEYS.has(k)) game.loadLevel(rebuild ? S.startLevel - 1 : game.levelIdx); if (rebuild || k === 'handImage' || (k || '').startsWith('hand')) loadHand(); if (!S.manualHand && !auto) finger.visible = false; if (window.__h5EditorDeviceFit) window.__h5EditorDeviceFit(); updateCursor(); }
async function exportH5Raw() {
  const themes = parseExportThemes(S.exportThemes), live = S.theme, outs = [];
  try {
    for (const [i, tid] of themes.entries()) {
      status(`正在打包 H5${stepTxt(i, themes.length)}：${(THEMES[tid] || {}).name || tid}…`);
      const r = await exportH5PlayableFromPage({ toolId: TOOL_ID, S: { ...S, theme: tid, app: TOOL_ID }, status: () => {}, toast: () => {}, stripDataUrls: [DEFAULT_HAND, ...otherThemeUrls(tid)], nodownload: true });
      r.name = r.name.replace('_h5_playable_', `_h5_${tid}_`); r.theme = tid; outs.push(r);
    }
    const pack = await zipMany(outs, 'h5');
    const names = themes.map(t => (THEMES[t] || {}).name || t).join('、');
    const mb = outs.reduce((s, o) => s + (o.totalBytes || 0), 0) / 1048576;
    status(`H5 已导出：${names}（${mb.toFixed(2)} MB）`); toast(`H5 已导出主题：${names}`); window.__lastH5Export = pack; return pack;
  } finally { S.theme = live; }
}

// ---------------- 主循环 ----------------
let lastHud = -1;
function frame(dt) {
  if (sfx.master) sfx.master.gain.value = S.sfxMute ? 0 : S.sfxVolume;
  autoUpdate(dt); finger.press += ((finger.down ? 1 : 0) - finger.press) * Math.min(1, dt * 20); game.update(dt);
  if (game.levelIdx !== lastHud) { lastHud = game.levelIdx; }
  curItems = frameItems(game, S, { bg, hand: handVisible() ? finger : null, handImg });
  drawItems(g, curItems); if (ae.rec) ae.sample(game.time * 1000); updateCursor();
}
let last = 0;
let FMAX = {}; window.__fmax = () => { const r = FMAX; FMAX = {}; return r; };
const BUDGET_MS = +(Q.get('budget') || 28); // 每帧材质生成时间片（ms，墙钟）
const BUDGET_SLOW = +(Q.get('budgetSlow') || 48); // 慢设备：帧本身 ~30ms，时间片放大到 48ms → 单帧仍 < 100ms，吞吐 ≈ ×1.7
function loop(t) { const dt = Math.min(1 / 30, (t - (last || t)) / 1000); last = t; const a0 = performance.now(); beginBudget(BUDGET.slow ? BUDGET_SLOW : BUDGET_MS); let a1 = a0; try { runBg(); a1 = performance.now(); frame(dt); } finally { endBudget(); } progress(); const a2 = performance.now(); if (a2 - a0 > (FMAX.ms || 0)) FMAX = { ms: a2 - a0, bg: a1 - a0, fr: a2 - a1, last: (BUDGET.log || []).slice(-2) }; requestAnimationFrame(loop); }
// 测试钩子
window.__game = game; window.__S = () => S; window.__finger = finger; window.__ae = ae; window.__items = () => curItems;
window.__toClient = (x, y) => { const b = cv.getBoundingClientRect(); const L = designLayout(cv.width, cv.height); return [b.left + (x * L.s + L.ox) * b.width / cv.width, b.top + (y * L.s + L.oy) * b.height / cv.height]; };
window.__step = (n = 1, dt = 1 / 50) => { for (let i = 0; i < n; i++) frame(dt); };
window.__auto = on => on ? autoStart() : autoStop(); window.__autoState = () => auto && { step: auto.step, t: auto.t };
window.__setSettings = o => { Object.assign(S, o); onSettings(true); };
window.__migrate = migrate;
window.__clipNecks = () => game.rings.filter(r => r.p && r.clampLocal).map(r => ({ id: r.id, ...clipGeom(r), centerErr: r._clipC ? Math.abs(Math.hypot(r._clipC[0] - r.c[0], r._clipC[1] - r.c[1]) - r.R) : -1 }));
import { BOARD_IN, ringsBBox } from './game.js'; window.__boardIn = () => ({ B: BOARD_IN, b: ringsBBox(__game.rings.filter(r => r.alive), r => [r.c[0], r.c[1], r.R]) });
window.__bg = () => bg; window.__beltRect = beltRect;
// 带面平均色（测试/截图用）：取带面上半 60%×25% 区域（避开中间金导轨）
window.__beltAvg = (c = bg) => { const R = beltRect(); if (!R || !c) return null; const sx = c.width / 864, x = (R.x + R.w * 0.2) * sx, y = (R.y + R.h * 0.1) * sx, d = c.getContext('2d').getImageData(x | 0, y | 0, (R.w * 0.6 * sx) | 0, (R.h * 0.25 * sx) | 0).data; const s = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; } const n = d.length / 4; return s.map(v => Math.round(v / n)); };
window.__spriteKeys = () => Object.keys(allSprites());
window.__theme = theme; window.__setTheme = setTheme; window.__THEMES = THEMES; window.__parseExportThemes = parseExportThemes;
window.__themeBusy = themeBusy; window.__jobLog = () => BUDGET.log || []; window.__themeJob = () => ({ busy: themeBusy(), bg: !!bgJob, pending: BUDGET.pending, lqPending: BUDGET.lqPending, made: BUDGET.made, slow: BUDGET.slow, bgCached: bgCache.size, progress: prog ? { visible: prog.visible, text: prog.text } : null });
window.__aeStart = aeStart; window.__aeStop = aeStop; window.__aeExport = aeExport; window.__export3d = do3D; window.__exportH5 = exportH5; window.__startRec = startRec; window.__stopRec = stopRec;
window.__app = { TOOL_ID, SETTINGS_VERSION, APP_VERSION };

document.title = `${TOOL_ZH}核玩工具`;
const PLAY = applyPlayableMode({
  state: () => `${game.levelIdx}|${game.state}|${grabs}|${game.rings.filter(r => r.alive).length}|${game.balls.filter(b => b.state === 'free').length}|${game.rings.map(r => r.rot.toFixed(2)).join(',')}`,
  isEnded: () => game.isEnded(),
  autoPlay: () => autoStart(),
  applySettings: o => { S = { ...S, ...o }; game.S = S; },
  onResize: () => { },
});
if (!PLAY) { buildUI(); bindEditorDevicePreview(() => S); } else { ui.autoBtn = { textContent: '' }; ui.recBtn = { textContent: '' }; }
applyCanvas(); loadHand(); updateCursor();
setBeltLook(S); Promise.all([assetsReady(), themeAssetsReady(), beltImageReady()]).then(() => { applyTheme(ASYNC); if (Q.has('seed')) Math.random = (() => { let s = +Q.get('seed') || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; })(); restart(); window.__ready = true; if (!DET) requestAnimationFrame(loop); else frame(0); });

import { installPanelUI } from './panel-ui.js';
installPanelUI({ openKey: 'ringBeltTool.panelOpen.v1' });
