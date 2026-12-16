// ym-mail 版本一致性回归测试（node tests/version-sync.mjs）
// /api/health 的 version 是硬编码，发版时漏改就会线上误报旧版
// （v1.0.24 时 health 仍报 1.0.23 被全量检查揪出）。此测试钉死：
// health 版本必须与 package.json 的 version 一致，不过不部署。
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const api = readFileSync(new URL('../src/api.js', import.meta.url), 'utf8');
const m = api.match(/version:\s*'([0-9]+\.[0-9]+\.[0-9]+)'/);
if (!m) { console.log(' ✗ src/api.js 里找不到 health version'); process.exit(1); }
if (m[1] !== pkg.version) {
  console.log(` ✗ health version ${m[1]} != package.json ${pkg.version}，发版漏改版本号`);
  process.exit(1);
}
console.log(` ✓ health version 与 package.json 一致（${pkg.version}）`);
