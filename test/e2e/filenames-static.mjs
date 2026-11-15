// 静态检查：导出文件名模板在构建产物里没被改动（商店按文件名识别并扣点）。基线 = 商店版 index.html（main 7980404）。
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const html = fs.readFileSync(path.join(ROOT, process.env.TOOL_HTML || 'index.html'), 'utf8');
const bad = ['ring-belt_ae_export_', 'ring-belt_3d_export_', '_h5_playable_', '_themes_', '_settings_'].filter(n => !html.includes(n));
if (bad.length) { console.log('✗ 构建产物缺少文件名片段', bad); process.exit(1); }
console.log('filenames-static ok');
