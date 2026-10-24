/**
 * 客户端改造工具 —— 把解包后的 APK 指向自建服务端。
 *
 *   node tools/patch_client.js <解包目录> <服务器IP> <HTTP端口> <WS端口>
 *   例: node tools/patch_client.js apk_src 192.168.1.10 9000 9001
 *
 * 做三件事:
 *   1. DynamicConfig.json 里的 platformEx 改成 "inside"
 *      -> 客户端切到内网模式: 服务器列表读本地文件、账号直连，不再依赖渠道 SDK 登录
 *   2. InsideListConfig.json 换成自建服的 ip/port2
 *   3. main.min js 里的官方域名替换成本地 HTTP 地址（公告/埋点/补丁等旁路接口，避免无谓超时）
 *
 * 改完用 apktool 重新打包 + 签名即可。详见 server/README.md「客户端接入」一节。
 */
const fs = require('fs');
const path = require('path');

const [rootArg, host, httpPort, wsPort] = process.argv.slice(2);
if (!rootArg || !host) {
  console.error('用法: node tools/patch_client.js <解包目录> <服务器IP> <HTTP端口> <WS端口>');
  process.exit(1);
}
const ROOT = path.resolve(rootArg);
const HTTP_PORT = httpPort || '9000';
const WS_PORT = wsPort || '9001';
const HTTP_BASE = `http://${host}:${HTTP_PORT}`;

const report = [];
function note(s) {
  report.push(s);
  console.log(s);
}

/* ---------- 定位资源清单 ---------- */
const resRoot = path.join(ROOT, 'assets', 'game', 'resource');
if (!fs.existsSync(resRoot)) {
  console.error(`找不到资源目录: ${resRoot}（请确认是解包后的 APK 根目录）`);
  process.exit(1);
}
const versionFiles = fs.readdirSync(resRoot).filter((f) => /_version\.json$/.test(f));
const manifest = {};
for (const vf of versionFiles) {
  Object.assign(manifest, JSON.parse(fs.readFileSync(path.join(resRoot, vf), 'utf8')));
}
note(`资源清单: ${versionFiles.join(', ')}（共 ${Object.keys(manifest).length} 条）`);

function findResFile(logical) {
  const hash = manifest[logical];
  if (!hash) return null;
  for (const dir of ['config', 'assets', '']) {
    const p = path.join(resRoot, dir, `${hash}.json`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/* ---------- 1. platformEx -> inside ---------- */
const dynPath = findResFile('global/DynamicConfig.json');
if (dynPath) {
  const dyn = JSON.parse(fs.readFileSync(dynPath, 'utf8'));
  const old = dyn.platformEx;
  dyn.platformEx = 'inside';
  fs.writeFileSync(dynPath, JSON.stringify(dyn));
  note(`[1/3] ${path.relative(ROOT, dynPath)}: platformEx "${old}" -> "inside"（内网模式，免渠道SDK登录）`);
} else {
  note('[1/3] 未找到 DynamicConfig.json，跳过（若客户端仍走渠道登录，需要手动改）');
}

/* ---------- 2. 服务器列表 ---------- */
const listPath = findResFile('global/InsideListConfig.json');
const entry = {
  platform: 'release',
  zone_id: 1,
  zone_name: '霸王雄心一区',
  ip: host,
  port2: String(WS_PORT),
  isnew: 0,
  recomed: 1,
  is_maintain: '0',
};
const payload = { success: true, message: { is_white: 0, default_zone: entry, server_list: [entry] } };
if (listPath) {
  fs.writeFileSync(listPath, JSON.stringify(payload));
  note(`[2/3] ${path.relative(ROOT, listPath)}: 服务器列表 -> ws://${host}:${WS_PORT}`);
} else {
  note('[2/3] 未找到 InsideListConfig.json，跳过');
}

/* ---------- 3. JS 里的官方域名 ---------- */
const jsDir = path.join(ROOT, 'assets', 'game', 'js');
const replacements = [
  ['http://register-sgh5.shiyuegame.com', HTTP_BASE],
  ['https://s1-release-sgh5.shiyuegame.com', HTTP_BASE],
  ['http://oss.api.shiyuegame.com/index.php', `${HTTP_BASE}/index.php`],
  ['http://local.oss.api.shiyuegame.com:23000/index.php', `${HTTP_BASE}/index.php`],
  ['https://sgh5-cdn.shiyuegame.com/sgh5/formal/mling/newminipatch/', `${HTTP_BASE}/patch/`],
  ['https://sgh5-cdn.shiyuegame.com/sgh5/formal/mlingtest/newminipatch/', `${HTTP_BASE}/patch/`],
];
let jsChanged = 0;
if (fs.existsSync(jsDir)) {
  for (const f of fs.readdirSync(jsDir)) {
    if (!f.endsWith('.js')) continue;
    const p = path.join(jsDir, f);
    let text = fs.readFileSync(p, 'utf8');
    let hit = 0;
    for (const [from, to] of replacements) {
      if (text.includes(from)) {
        hit += text.split(from).length - 1;
        text = text.split(from).join(to);
      }
    }
    if (hit > 0) {
      fs.writeFileSync(p, text);
      jsChanged += hit;
      note(`[3/3] ${f}: 替换 ${hit} 处官方地址`);
    }
  }
}
if (jsChanged === 0) note('[3/3] JS 中未发现需要替换的官方域名');

/* ---------- 报告 ---------- */
const outDir = path.join(path.dirname(ROOT), 'docs');
fs.mkdirSync(outDir, { recursive: true });
const reportPath = path.join(outDir, 'client-patch-report.json');
fs.writeFileSync(
  reportPath,
  JSON.stringify(
    { root: ROOT, host, httpPort: HTTP_PORT, wsPort: WS_PORT, patchedAt: new Date().toISOString(), steps: report },
    null,
    1
  )
);
console.log(`\n完成。报告: ${reportPath}`);
console.log(`\n下一步: 用 apktool 重新打包签名。`);
console.log(`  客户端将连接 ws://${host}:${WS_PORT}，HTTP 接口 ${HTTP_BASE}`);
