// 导出端到端测试公共库（拉拉链 / 解环＋传送带共用，逻辑相同，只换 tool 参数）
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

export const R = { pass: 0, fail: 0, fails: [] };
export function ok(cond, msg) { if (cond) { R.pass++; } else { R.fail++; R.fails.push(msg); console.log('  ✗ FAIL:', msg); } return !!cond; }
export function section(t) { console.log('\n## ' + t); }
export function summary() { console.log(`\n==== ${R.pass} passed, ${R.fail} failed ====`); if (R.fail) { console.log(R.fails.map(f => ' - ' + f).join('\n')); process.exit(1); } }

export async function launch(opts = {}) {
  return chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--allow-file-access-from-files', ...(opts.args || [])] });
}
export function unzipTo(zip, dir) { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); execFileSync('unzip', ['-q', '-o', zip, '-d', dir]); }
export function zipList(zip) { return execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).split('\n').filter(Boolean); }
export function zipTest(zip) { try { execFileSync('unzip', ['-tq', zip], { encoding: 'utf8' }); return true; } catch (e) { return false; } }
export function pngSize(buf) { if (buf.readUInt32BE(0) !== 0x89504e47) return null; return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }; }
export function walk(dir, base = dir) { const o = []; for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, f.name); if (f.isDirectory()) o.push(...walk(p, base)); else o.push(path.relative(base, p).split(path.sep).join('/')); } return o; }

// ---- 文件名基线（商店按文件名识别扣点，不得变） ----
export function checkNames(baseline, got) {
  for (const [kind, name] of Object.entries(got)) {
    const re = new RegExp(baseline.patterns[kind]);
    ok(re.test(name), `文件名 ${kind}: "${name}" 不匹配基线 ${baseline.patterns[kind]}`);
  }
}

// ---- 视频 ----
export function checkVideo(file, { minDur = 2, w, h } = {}) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' }));
  const v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio');
  ok(!!v, '录屏有视频流'); ok(!!a, '录屏有音频流');
  const dur = +j.format.duration; ok(dur >= minDur, `录屏时长 ${dur.toFixed(2)}s ≥ ${minDur}s`);
  if (w) ok(v && +v.width === w && +v.height === h, `录屏分辨率 ${v && v.width}x${v && v.height} = ${w}x${h}`);
  let dec = true; try { execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { dec = false; }
  ok(dec, '录屏可完整解码（ffmpeg 无错误）');
  const yavg = midLuma(file, Math.min(dur / 2, dur - 0.2));
  ok(yavg > 8, `录屏中间帧非黑（亮度 ${yavg}）`);
  return { dur, v, a };
}
function midLuma(file, t) {
  const p = execFileSync('sh', ['-c', `ffmpeg -v info -ss ${t} -i "${file}" -frames:v 1 -vf signalstats,metadata=print:key=lavfi.signalstats.YAVG -f null - 2>&1 | grep -o 'YAVG=[0-9.]*' | head -1`], { encoding: 'utf8' });
  return +(p.split('=')[1] || 0);
}

// ---- AE ----
export async function checkAE(zip, { dir, tool, hook, runMock, audio = 'both', label = 'AE', expect = null }) {
  ok(zipTest(zip), `${label} zip 完整`);
  const files = zipList(zip);
  unzipTo(zip, dir);
  for (const f of ['build_ae_project.jsx', 'timeline.json', 'README_AE.md']) ok(files.includes(f), `${label} 含 ${f}`);
  const TL = JSON.parse(fs.readFileSync(path.join(dir, 'timeline.json'), 'utf8'));
  ok(TL.meta && TL.meta.tool === tool, `${label} meta.tool=${TL.meta && TL.meta.tool}`);
  ok(TL.meta.format === 1, 'meta.format=1');
  ok(TL.mainComp && TL.comps.some(c => c.id === TL.mainComp), 'mainComp 存在');
  ok(Array.isArray(TL.folders) && TL.folders.length >= 3 && TL.folders[0].id === 'root', 'folders 结构');
  ok(/^[\w-]+_\d{8}_\d{6}\.aep$/.test(TL.meta.aepName || '') || /\.aep$/.test(TL.meta.aepName || ''), `meta.aepName=${TL.meta.aepName}`);
  ok(TL.meta.newProject === true, 'meta.newProject');
  if (expect) { // 导出选项必须真正生效（以前有工具把选项冻结在“开始记录”那一刻）
    if (expect.fps) ok(TL.meta.fps === +expect.fps && TL.comps.every(c => c.fps === +expect.fps), `${label} 帧率选项生效 meta.fps=${TL.meta.fps} 期望 ${expect.fps}`);
    if (expect.size) { const [w, h] = expect.size.split('x').map(Number); ok(TL.meta.width === w && TL.meta.height === h, `${label} 尺寸选项生效 ${TL.meta.width}x${TL.meta.height} 期望 ${expect.size}`); }
    if (expect.names) { const mc = TL.comps.find(c => c.id === TL.mainComp).name; ok(expect.names === 'en' ? /^Main_/.test(mc) : /^主合成_/.test(mc), `${label} 命名选项生效 主合成=${mc} 期望 ${expect.names}`); }
    if (expect.sampling) ok(TL.meta.sampling === expect.sampling, `${label} 关键帧方式生效 meta.sampling=${TL.meta.sampling} 期望 ${expect.sampling}`);
  }
  const assetIds = new Set(TL.assets.map(a => a.id)), compIds = new Set(TL.comps.map(c => c.id));
  ok(assetIds.size === TL.assets.length, '素材 id 唯一');
  let badAsset = 0, badSize = 0, usedAssets = new Set();
  for (const a of TL.assets) {
    const p = path.join(dir, a.file);
    if (!fs.existsSync(p)) { badAsset++; continue; }
    if (/\.png$/i.test(a.file)) { const s = pngSize(fs.readFileSync(p)); if (!s || s.w !== a.w || s.h !== a.h) badSize++; }
  }
  ok(badAsset === 0, `素材文件全部存在（缺 ${badAsset}）`); ok(badSize === 0, `素材 PNG 尺寸与 timeline 一致（不符 ${badSize}）`);
  const onDisk = files.filter(f => f.startsWith('assets/') && !f.endsWith('/'));
  const declared = new Set(TL.assets.map(a => a.file));
  const orphan = onDisk.filter(f => !declared.has(f)); ok(orphan.length === 0, `assets/ 里没有未登记文件（${orphan.slice(0, 3)}）`);
  let nLayers = 0, nKeys = 0, badRef = 0, badT = 0, badKey = 0, badNum = 0;
  const countKeys = (v) => { if (v && v.t && Array.isArray(v.t)) { if (!v.v || v.v.length !== v.t.length) badKey++; for (let i = 1; i < v.t.length; i++) if (!(v.t[i] > v.t[i - 1])) { badT++; break; } for (const x of (v.v || [])) for (const y of [].concat(x)) if (typeof y !== 'number' || !isFinite(y)) badNum++; return v.t.length; } return 0; };
  for (const c of TL.comps) {
    ok(c.duration > 0 && c.w > 0 && c.h > 0 && c.fps > 0, `合成 ${c.name} 尺寸/时长/帧率合法`);
    for (const L of c.layers) {
      nLayers++;
      const s = L.src || {};
      if (s.asset) { usedAssets.add(s.asset); if (!assetIds.has(s.asset)) badRef++; }
      if (s.comp && !compIds.has(s.comp)) badRef++;
      if (L.tr) for (const k of Object.keys(L.tr)) nKeys += countKeys(L.tr[k]);
      if (L.audioDb) nKeys += countKeys(L.audioDb);
      if (L.out !== undefined && L.in !== undefined && L.out < L.in - 1e-6) badT++;
    }
  }
  ok(badRef === 0, `图层引用的素材/预合成全部存在（坏引用 ${badRef}）`);
  ok(badT === 0, `关键帧时间递增、入出点合法（${badT}）`); ok(badKey === 0, `关键帧 t/v 数量一致（${badKey}）`); ok(badNum === 0, `关键帧数值有限（${badNum}）`);
  ok(TL.meta.stats && TL.meta.stats.layers === nLayers, `stats.layers ${TL.meta.stats && TL.meta.stats.layers} = ${nLayers}`);
  const unusedAssets = TL.assets.filter(a => /^assets\//.test(a.file) && /\.png$/.test(a.file) && !usedAssets.has(a.id));
  ok(unusedAssets.length === 0, `没有多余未使用素材（${unusedAssets.slice(0, 3).map(a => a.id)}）`);
  { const wantMix = audio === 'both' || audio === 'mixed', wantEv = audio === 'both' || audio === 'events';
    ok(files.includes('audio/mix.wav') === wantMix, `audio/mix.wav ${wantMix ? '应有' : '不应有'}（aeAudio=${audio}）`); ok(files.some(f => /^audio\/sfx_.*\.wav$/.test(f)) === wantEv, `逐事件 wav ${wantEv ? '应有' : '不应有'}（aeAudio=${audio}）`);
    for (const f of files.filter(f => f.endsWith('.wav'))) { const b = fs.readFileSync(path.join(dir, f)); ok(b.toString('latin1', 0, 4) === 'RIFF' && b.length > 44, `${f} 是有效 WAV`); }
  }
  const jsx = fs.readFileSync(path.join(dir, 'build_ae_project.jsx'), 'utf8');
  ok(jsx.includes('timeline.json') && jsx.includes(hook), `jsx 读取 timeline.json 且有测试钩子 ${hook}`);
  let mock; try { mock = runMock(dir, hook); } catch (e) { mock = { errs: ['mock 抛错: ' + e.message] }; }
  ok(mock.errs.length === 0, `jsx 模拟 AE 运行无错误 ${mock.errs.slice(0, 4).join(' | ')}`);
  console.log(`  [${label}] layers=${nLayers} keys=${nKeys} assets=${TL.assets.length} comps=${TL.comps.length} dur=${TL.meta.duration}s mock layers=${mock.stats && mock.stats.layers} keys=${mock.stats && mock.stats.keys}`);
  return { TL, nLayers, nKeys, mock };
}

// ---- 3D ----
export async function check3D(zip, { dir, label = '3D', expectFps = 0 }) {
  ok(zipTest(zip), `${label} zip 完整`);
  const files = zipList(zip); unzipTo(zip, dir);
  for (const f of ['scene.glb', 'scene3d.json', 'blender_import.py', 'README_3D.md', 'timeline.json']) ok(files.includes(f), `${label} 含 ${f}`);
  ok(files.includes('audio/mix.wav'), `${label} 含 audio/mix.wav`);
  const glb = fs.readFileSync(path.join(dir, 'scene.glb'));
  const gv = await import('gltf-validator');
  const rep = await gv.validateBytes(new Uint8Array(glb), { uri: 'scene.glb' });
  ok(rep.issues.numErrors === 0, `${label} glb gltf-validator 错误数 ${rep.issues.numErrors} ${JSON.stringify(rep.issues.messages.filter(m => m.severity === 0).slice(0, 3))}`);
  console.log(`  [${label}] glb ${(glb.length / 1048576).toFixed(2)}MB errors=${rep.issues.numErrors} warnings=${rep.issues.numWarnings} animations=${rep.info.animationCount} draws=${rep.info.drawCallCount}`);
  ok(rep.info.animationCount >= 1, `${label} glb 含动画`);
  ok(fs.readFileSync(path.join(dir, 'blender_import.py'), 'utf8').includes('--fbx'), `${label} blender_import.py 支持 --fbx（网页不直接写 FBX，与麻将工具一致）`);
  const S = JSON.parse(fs.readFileSync(path.join(dir, 'scene3d.json'), 'utf8'));
  for (const k of ['tool', 'format', 'fps', 'frames', 'duration', 'width', 'height', 'camera', 'nodes']) ok(S[k] !== undefined, `${label} scene3d.json.${k}`);
  ok(/^export3d\/1/.test(S.format), `scene3d.format=${S.format}`);
  if (expectFps) ok(S.fps === +expectFps, `${label} 帧率选项生效 scene3d.fps=${S.fps} 期望 ${expectFps}`);
  try { execFileSync('python3', ['-m', 'py_compile', path.join(dir, 'blender_import.py')]); ok(true); } catch (e) { ok(false, `${label} blender_import.py 语法`); }
  return { S, rep };
}

// ---- 静态服务 ----
export function serveDir(root) {
  return new Promise(res => { const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split('?')[0]); let p = path.join(root, u); if (u.endsWith('/')) p = path.join(p, 'index.html'); if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); r.end('nf'); return; }
    const ext = path.extname(p); r.writeHead(200, { 'Content-Type': { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' }[ext] || 'application/octet-stream' }); r.end(fs.readFileSync(p)); });
    srv.listen(0, '127.0.0.1', () => res({ url: `http://127.0.0.1:${srv.address().port}/`, close: () => new Promise(r => srv.close(r)) })); });
}
