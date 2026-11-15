// 解环＋传送带：五种导出端到端（真实点按钮 → 下载 → 解包校验）
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import * as L from './lib.mjs';
import { runMock } from '../ae-mock.mjs';
import { runChannelSmoke, formatChannelReport, runResponsiveSmoke, formatSmokeReport } from '../../src/h5/responsive-smoke.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HTML = path.join(ROOT, process.env.TOOL_HTML || 'index.html');
const OUT = path.join(ROOT, 'out/e2e'); fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const BASE = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/e2e/filenames.json'), 'utf8'));
const TOOL = 'ring-belt', HOOK = '__RING_BELT_BUILD_STATS';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await L.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
const page = await ctx.newPage(); const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message)); page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto('file://' + HTML + '?seed=3'  /* 真实（非 det）模式：和用户打开页面一致，实时循环 + 异步主题 */); await page.waitForFunction(() => window.__ready && !(window.__themeBusy && window.__themeBusy()), null, { timeout: 60000 });
const downloads = []; page.on('download', async d => { const p = path.join(OUT, d.suggestedFilename()); await d.saveAs(p); downloads.push({ name: d.suggestedFilename(), p }); });
const waitDl = async (re, ms = 120000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const d = downloads.find(x => re.test(x.name) && !x.used); if (d) { d.used = true; return d; } await sleep(200); } console.log('  (等待下载超时', re, '已有:', downloads.map(x => x.name).join(',') + ')'); return null; };
const pclick = sel => page.evaluate(s => document.querySelector(s).click(), sel);
const names = {};
async function playToEnd(maxSteps = 4000) { await page.evaluate(() => { __setSettings({ loopLevels: false }); __auto(true); }); for (let i = 0; i < maxSteps; i++) { await page.evaluate(() => __step(50)); if (await page.evaluate(() => __game.isEnded())) { await page.evaluate(() => __step(60)); return true; } } return false; }
const b64 = `async b => { const a = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768)); return btoa(s); }`;

L.section('设置键与按钮（规范核对）');
const S = await page.evaluate(() => __S());
for (const k of ['sfxMute', 'sfxVolume', 'autoSpeed', 'handSize', 'handAnchorX', 'handAnchorY', 'handImage', 'pressDepth', 'tapRipple', 'hideCursor', 'recFps', 'recFormat', 'recBitrate', 'autoRec', 'autoStop', 'tailSec', 'aeWithRec', 'aeFps', 'aeSize', 'aeSampling', 'aeNames', 'aeAudio', 'aeSaveAep', 'export3dFps', 'export3dHand', 'h5Format', 'h5Orientation', 'h5Device', 'h5DeviceW', 'h5DeviceH', 'h5CtaText', 'h5StoreUrl', 'h5GameName', 'h5Icon', 'h5MaxMb', 'h5AutoPlay', 'endCard', 'endCardHand', 'endDelay', 'endTitle', 'exportThemes']) L.ok(k in S, `设置键 ${k} 存在`);
for (const id of ['btn_aeToggle', 'btn_aeExport', 'btn_export3d', 'btn_exportH5', 'btnShot', 'btnRec', 'btnAuto']) L.ok(!!(await page.$('#' + id)), `按钮 #${id}`);
await page.evaluate(() => __setSettings({ exportThemes: 'default', loopLevels: false, autoSpeed: 3 }));

L.section('截图');
await pclick('#btnShot'); const shot = await waitDl(/\.png$/); L.ok(!!shot, '截图已下载');
if (shot) { names.shot = shot.name; const sz = L.pngSize(fs.readFileSync(shot.p)); const cv = await page.evaluate(() => { const c = document.getElementById('stage') || document.querySelector('canvas'); return [c.width, c.height]; }); L.ok(sz && sz.w === cv[0] && sz.h === cv[1], `截图尺寸 ${sz && sz.w}x${sz && sz.h} = 画布 ${cv}`); }

L.section('录屏（+ 同步 AE：aeWithRec 默认 true）');
L.ok((await page.evaluate(() => __S().aeWithRec)) === true, 'aeWithRec 默认 true');
await page.evaluate(() => __game.loadLevel(0));
await pclick('#btnRec'); await sleep(400);
L.ok((await page.$eval('#btnRec', b => b.textContent)).includes('停止录制'), '录制按钮变为「停止录制」');
await page.evaluate(() => { __setSettings({ loopLevels: false }); __auto(true); });
await page.waitForFunction(() => __game.isEnded(), null, { timeout: 240000 }).catch(() => { });
L.ok(await page.evaluate(() => __game.isEnded()), '自动通关到终局（录制中）');
await sleep(2500); if (await page.$eval('#btnRec', b => b.textContent.includes('停止录制'))) await pclick('#btnRec');
const rec = await waitDl(/^ring-belt_\d{8}_\d{6}\.(mp4|webm)$/, 60000); L.ok(!!rec, '录屏已下载');
const aeRec = await waitDl(/^ring-belt_ae_/, 120000); L.ok(!!aeRec, '录制结束后同步导出了 AE');
if (rec) { names.rec = rec.name; const v = L.checkVideo(rec.p, { minDur: 4 }); console.log('  录屏', rec.name, v.dur.toFixed(1) + 's', v.v.codec_name, v.v.width + 'x' + v.v.height, v.a && v.a.codec_name); }
if (aeRec) { names.ae = aeRec.name; await L.checkAE(aeRec.p, { dir: OUT + '/ae_rec', tool: TOOL, hook: HOOK, runMock, label: 'AE(录制同步)' }); }

L.section('AE 手动记录 → 导出 / 再导出 + 选项矩阵');
await page.evaluate(() => { __game.loadLevel(0); __aeStart(); });
L.ok(await playToEnd(), '自动通关（AE 记录中）');
await pclick('#btn_aeToggle'); await sleep(300);
await pclick('#btn_aeExport'); const ae1 = await waitDl(/^ring-belt_ae_/); L.ok(!!ae1, 'AE zip 已下载');
if (ae1) { names.ae = ae1.name; await L.checkAE(ae1.p, { dir: OUT + '/ae1', tool: TOOL, hook: HOOK, runMock, label: 'AE(手动)' }); }
for (const [tag, o, audio] of [['en-bake', { aeNames: 'en', aeSampling: 'bake', aeFps: '24' }, 'both'], ['720-mixed', { aeSize: '720x1280', aeAudio: 'mixed' }, 'mixed'], ['noaudio', { aeAudio: 'none', aeFps: '60' }, 'none'], ['events', { aeAudio: 'events', aeSampling: 'reduce', aeNames: 'zh', aeSize: 'canvas', aeFps: '30' }, 'events']]) {
  const DEF = { aeNames: 'zh', aeSampling: 'reduce', aeFps: '30', aeSize: 'canvas', aeAudio: 'both' }; const M = { ...DEF, ...o };
  await page.evaluate(o => __setSettings(o), M); await pclick('#btn_aeExport'); const d = await waitDl(/^ring-belt_ae_/); L.ok(!!d, `矩阵 ${tag} 下载`); if (!d) continue;
  L.ok(new RegExp(BASE.patterns.ae).test(d.name), `矩阵 ${tag} 文件名 ${d.name}`);
  await L.checkAE(d.p, { dir: OUT + '/ae_' + tag, tool: TOOL, hook: HOOK, runMock, audio, label: 'AE ' + tag, expect: { fps: M.aeFps, names: M.aeNames, sampling: M.aeSampling, size: M.aeSize === 'canvas' ? null : M.aeSize } });
}
await page.evaluate(() => __setSettings({ aeNames: 'zh', aeSampling: 'reduce', aeFps: '30', aeSize: 'canvas', aeAudio: 'both' }));

L.section('3D');
await pclick('#btn_export3d'); const d3 = await waitDl(/^ring-belt_3d_/, 180000); L.ok(!!d3, '3D zip 已下载');
if (d3) { names['3d'] = d3.name; await L.check3D(d3.p, { dir: OUT + '/3d' }); }

L.section('3D 选项矩阵（export3dFps=24，AE 帧率 60 / 音频 none 时 3D 仍按规范 24fps + 带音频）');
await page.evaluate(() => __setSettings({ export3dFps: 24, aeFps: '60', aeAudio: 'none' }));
await pclick('#btn_export3d'); { const d = await waitDl(/^ring-belt_3d_/, 180000); if (L.ok(!!d, '3D(24fps) 下载')) await L.check3D(d.p, { dir: OUT + '/3d_fps24', expectFps: 24 }); }
await page.evaluate(() => __setSettings({ export3dFps: 30, aeFps: '30', aeAudio: 'both' }));

L.section('H5 试玩（默认主题：全部渠道）');
await pclick('#btn_exportH5'); const h5 = await waitDl(/^ring-belt_h5_/, 180000); L.ok(!!h5, 'H5 zip 已下载');
const h5files = {};
if (h5) {
  names.h5 = h5.name; L.ok(L.zipTest(h5.p), 'H5 zip 完整'); const list = L.zipList(h5.p); L.unzipTo(h5.p, OUT + '/h5');
  for (const ch of ['applovin', 'facebook', 'google', 'mintegral', 'moloco', 'tiktok', 'unity', 'generic']) L.ok(list.includes(ch + '/index.html'), `H5 含 ${ch}/index.html`);
  L.ok(list.includes('README_H5.md') && list.includes('tiktok/config.json') && list.includes('generic/README.txt'), 'H5 README/config.json');
  for (const f of list.filter(f => f.endsWith('index.html'))) { h5files[f] = fs.readFileSync(path.join(OUT, 'h5', f), 'utf8'); const sz = Buffer.byteLength(h5files[f]); L.ok(sz < (f.startsWith('facebook') ? 2 : 5) * 1048576, `${f} 体积 ${(sz / 1048576).toFixed(2)}MB 在渠道上限内`); }
  const smoke = await runChannelSmoke({ files: h5files, shotDir: OUT + '/h5shots', shotPrefix: 'ringbelt', forbidStrings: [] }); console.log(formatChannelReport(smoke)); L.ok(smoke.ok, 'H5 各渠道 1024×500 / 390×844 打开、非黑、CTA 钩子、触屏/鼠标可玩、无手指');
  const rsp = await runResponsiveSmoke({ html: h5files['generic/index.html'] }); console.log(formatSmokeReport(rsp)); L.ok(rsp.ok, 'H5 多视口（SE→折叠屏→iPad）contain/无溢出/CTA 不裁切');
}
L.section('H5 机型预设');
for (const id of ['iphone-se', 'fold-cover']) {
  await page.evaluate(id => __setSettings({ h5Device: id, h5Format: 'generic,tiktok' }), id);
  await pclick('#btn_exportH5'); const d = await waitDl(/^ring-belt_h5_/, 180000); if (!L.ok(!!d, `预设 ${id} 导出`)) continue;
  L.ok(new RegExp(BASE.patterns.h5).test(d.name), `预设 ${id} 文件名 ${d.name}`);
  L.unzipTo(d.p, OUT + '/h5_' + id); const f = { 'generic/index.html': fs.readFileSync(OUT + `/h5_${id}/generic/index.html`, 'utf8'), 'tiktok/index.html': fs.readFileSync(OUT + `/h5_${id}/tiktok/index.html`, 'utf8') };
  console.log('  preset', id); const sm = await runChannelSmoke({ files: f, viewports: [{ name: id + '-vp', width: 390, height: 844, touch: true }, { name: 'tablet', width: 768, height: 1024, touch: true }] }); console.log(formatChannelReport(sm)); L.ok(sm.ok, `预设 ${id} 试玩非黑/可玩`);
}
await page.evaluate(() => __setSettings({ h5Device: 'adaptive', h5Format: 'applovin,facebook,google,mintegral,moloco,tiktok,unity,generic' }));

L.section('每个主题单独导出 H5：facebook(≤2MB)/generic 体积 + 文件名');
for (const th of ['default', 'jade', 'wood', 'candy']) {
  await page.evaluate(th => __setSettings({ exportThemes: th, h5Format: 'facebook,generic' }), th); await pclick('#btn_exportH5'); const d = await waitDl(/^ring-belt_h5_/, 240000);
  if (!L.ok(!!d, `主题 ${th} H5 下载`)) continue; L.ok(new RegExp(BASE.patterns.h5).test(d.name) && d.name.includes('_h5_' + th + '_'), `主题 ${th} H5 文件名 ${d.name}`);
  L.unzipTo(d.p, OUT + '/h5t_' + th); for (const ch of ['facebook', 'generic']) { const sz = fs.statSync(OUT + `/h5t_${th}/${ch}/index.html`).size; L.ok(sz < (ch === 'facebook' ? 2 : 5) * 1048576, `${th} ${ch} ${(sz / 1048576).toFixed(2)}MB`); }
}
L.section('多主题打包（外层 *_themes_* 内含每主题 zip）：AE / 3D / H5 文件名');
await page.evaluate(() => __setSettings({ exportThemes: 'default,jade', h5Format: 'tiktok,generic' }));
await pclick('#btn_exportH5'); const hm = await waitDl(/^ring-belt_h5_themes_/, 300000); L.ok(!!hm, '多主题 H5 总包');
if (hm) { names.h5_multi = hm.name; const inner = L.zipList(hm.p); L.ok(inner.length === 2 && inner.every(n => /^(default|jade)\/ring-belt_h5_(default|jade)_\d{8}_\d{6}\.zip$/.test(n)), '多主题 H5 内层命名 ' + inner.join(',')); }
await pclick('#btn_aeExport'); const am = await waitDl(/^ring-belt_ae_themes_/, 300000); L.ok(!!am, '多主题 AE 总包'); if (am) { names.ae_multi = am.name; const inner = L.zipList(am.p); L.ok(inner.length === 2 && inner.every(n => new RegExp(BASE.patterns.ae_inner).test(n)), '多主题 AE 内层命名 ' + inner.join(',')); }
await pclick('#btn_export3d'); const tm = await waitDl(/^ring-belt_3d_themes_/, 300000); L.ok(!!tm, '多主题 3D 总包'); if (tm) names['3d_multi'] = tm.name;

L.section('文件名基线（商店扣点识别）');
L.checkNames(BASE, names); console.log('  ', JSON.stringify(names));
L.section('控制台错误'); L.ok(errors.length === 0, '页面无 console/page error：' + errors.slice(0, 3).join(' | '));
await browser.close(); L.summary();
