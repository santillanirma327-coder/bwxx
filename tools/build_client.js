/**
 * 一键改造客户端 —— 从原始包直接产出「指向自建服 + 已重新签名」的可安装 APK。
 *
 *   node tools/build_client.js <原始包> <输出APK> <服务器IP或域名> [HTTP端口] [WS端口] [选项]
 *
 * 选项:
 *   --no-sign            只产出未签名 APK
 *   --keystore <路径>     默认 build/bwxx.keystore
 *   --alias <别名>        默认 bwxx
 *   --pass <口令>         默认 123456
 *   --keep-outer-dir     保留外层目录
 *
 * 做的事:
 *   0. 若原始包把 APK 内容套在一层目录里（形如 霸王雄心_1.01.92/AndroidManifest.xml），
 *      自动剥离该层，让 AndroidManifest.xml / classes.dex / resources.arsc 回到根目录
 *   0b. 删除失效的旧 v1 签名（META-INF/*.RSA|*.SF|MANIFEST.MF），保留渠道标识文件
 *   1. 读资源清单，定位 DynamicConfig.json / InsideListConfig.json 的哈希文件名
 *   2. platformEx 改成 "inside"（内网模式: 服务器列表读本地 + 免渠道SDK登录）
 *   3. InsideListConfig.json 换成自建服的 ip/port2
 *   4. main.min js 里的官方域名全部替换成本地 HTTP 地址
 *   5. 只替换这几个条目重打包，其余文件逐字节保留（含 resources.arsc 对齐）
 *   6. jarsigner(JAR/v1) 重新签名并校验
 *
 * 为什么用 v1 签名: 本机可用的 Java 只有 Minecraft 自带的 JDK 21（有 keytool/jarsigner，没有 apksigner）。
 * 该 APK 的 compileSdkVersion=23，targetSdk 必然 < 30，v1 签名在 Android 11+ 上同样可安装。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const zlib = require('zlib');
const { readZip, writeZip, readEntryData, crc32 } = require('./apk_repack.js');
const { patchDex, verifyDexHeader } = require('./patch_dex_urls.js');

const JAVA_HOME =
  process.env.BWXX_JAVA_HOME ||
  path.join(os.homedir(), 'AppData', 'Roaming', '.minecraft', 'runtime', 'java-runtime-delta');
const JAVA = path.join(JAVA_HOME, 'bin', 'java.exe');
const KEYTOOL = path.join(JAVA_HOME, 'bin', 'keytool.exe');
const JARSIGNER = path.join(JAVA_HOME, 'bin', 'jarsigner.exe');

/* ------------------------------ 参数 ------------------------------ */

const argv = process.argv.slice(2);
const positional = argv.filter((a) => !a.startsWith('--'));
const [srcApk, outApk, host] = positional;
const httpPort = positional[3] || '9000';
const wsPort = positional[4] || '9001';
const opts = {
  sign: !argv.includes('--no-sign'),
  keepOuterDir: argv.includes('--keep-outer-dir'),
  keystore: argOf('--keystore') || path.resolve(__dirname, '..', 'build', 'bwxx.keystore'),
  alias: argOf('--alias') || 'bwxx',
  pass: argOf('--pass') || '123456',
};
function argOf(name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
}
if (!srcApk || !outApk || !host) {
  console.error('用法: node tools/build_client.js <原始包> <输出APK> <服务器IP或域名> [HTTP端口] [WS端口] [--no-sign]');
  process.exit(1);
}
const HTTP_BASE = `http://${host}:${httpPort}`;

/* ------------------------------ 临时文件 ------------------------------ */

let TMP = null;
function tmpPath() {
  if (!TMP) {
    TMP = path.join(os.tmpdir(), 'bwxx-build-' + Date.now().toString(36));
    fs.mkdirSync(TMP, { recursive: true });
  }
  return TMP;
}
function writeTmp(name, content) {
  const p = path.join(tmpPath(), path.basename(name));
  fs.writeFileSync(p, content, 'utf8');
  return p;
}
function writeTmpBuf(name, bufData) {
  const p = path.join(tmpPath(), path.basename(name));
  fs.writeFileSync(p, bufData);
  return p;
}

/* ------------------------------ 读包 ------------------------------ */

const buf = fs.readFileSync(srcApk);
const { entries, comment } = readZip(buf);
console.log(`原始包: ${path.basename(srcApk)}  ${(buf.length / 1048576).toFixed(1)} MB  ${entries.length} 个条目`);

function detectCommonPrefix(names) {
  if (names.length === 0) return '';
  const first = names.find((n) => n.includes('/'));
  if (!first) return '';
  const candidate = first.slice(0, first.lastIndexOf('/') + 1);
  return names.every((n) => n.startsWith(candidate)) ? candidate : '';
}
const prefix = detectCommonPrefix(entries.map((e) => e.name));
const relOf = (name) => (prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name);

const hasManifestAtRoot = entries.some((e) => e.name === 'AndroidManifest.xml');
const stripOuter = Boolean(prefix) && !opts.keepOuterDir && !hasManifestAtRoot;
if (prefix && !opts.keepOuterDir) {
  console.log(
    hasManifestAtRoot
      ? `检测到外层目录 ${prefix}（根目录已有 AndroidManifest.xml，保持原布局）`
      : `检测到外层目录 ${prefix} —— 不是可直接安装的 APK 布局，将剥离该层`
  );
}

/** 旧签名文件必须删除（改过文件后它们已失效） */
const OLD_SIGN = new Set([
  'META-INF/MANIFEST.MF',
  'META-INF/CERT.RSA',
  'META-INF/CERT.SF',
  'META-INF/6KWANKEY.RSA',
  'META-INF/6KWANKEY.SF',
]);

const byRel = new Map(entries.map((e) => [relOf(e.name), e]));
function readText(relName) {
  const e = byRel.get(relName);
  if (!e) return null;
  const { raw } = readEntryData(buf, e);
  return (e.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8');
}

/* ---------- 1. 资源清单 -> 哈希文件名 ---------- */
const versionEntry = entries.find((e) => /^assets\/game\/resource\/[^/]*_version\.json$/.test(relOf(e.name)));
if (!versionEntry) throw new Error('找不到资源清单 assets/game/resource/*_version.json');
const manifest = JSON.parse(readText(relOf(versionEntry.name)));
console.log(`资源清单: ${relOf(versionEntry.name)}（${Object.keys(manifest).length} 条）`);

function findResFile(logical) {
  const hash = manifest[logical];
  if (!hash) return null;
  for (const dir of ['config', 'assets', '']) {
    const n = `assets/game/resource/${dir ? dir + '/' : ''}${hash}.json`;
    if (byRel.has(n)) return n;
  }
  return null;
}

const replacements = {};
const summary = [];

/* ---------- 2. platformEx -> inside ---------- */
const dynName = findResFile('global/DynamicConfig.json');
if (dynName) {
  const dyn = JSON.parse(readText(dynName));
  const old = dyn.platformEx;
  dyn.platformEx = 'inside';
  replacements[dynName] = writeTmp(dynName, JSON.stringify(dyn));
  summary.push(`platformEx: "${old}" -> "inside"   (${dynName})`);
} else {
  summary.push('⚠ 未找到 DynamicConfig.json，platformEx 未修改');
}

/* ---------- 3. 服务器列表 ---------- */
const listName = findResFile('global/InsideListConfig.json');
if (listName) {
  const entry = {
    platform: 'release',
    zone_id: 1,
    zone_name: '霸王雄心一区',
    ip: host,
    port2: String(wsPort),
    isnew: 0,
    recomed: 1,
    is_maintain: '0',
  };
  const payload = { success: true, message: { is_white: 0, default_zone: entry, server_list: [entry] } };
  replacements[listName] = writeTmp(listName, JSON.stringify(payload));
  summary.push(`服务器列表 -> ws://${host}:${wsPort}   (${listName})`);
} else {
  summary.push('⚠ 未找到 InsideListConfig.json，服务器列表未修改');
}

/* ---------- 4. JS 里的官方域名 ---------- */
const domainMap = [
  ['http://register-sgh5.shiyuegame.com', HTTP_BASE],
  ['https://s1-release-sgh5.shiyuegame.com', HTTP_BASE],
  ['http://oss.api.shiyuegame.com/index.php', `${HTTP_BASE}/index.php`],
  ['http://local.oss.api.shiyuegame.com:23000/index.php', `${HTTP_BASE}/index.php`],
  ['https://s1-taptest-sgh5.shiyuegame.com', HTTP_BASE],
];
/** 兜底: 任何残留的 *.shiyuegame.com 域名一律换成自建服（保留其后路径） */
const CATCH_ALL = /https?:\/\/[A-Za-z0-9.-]*shiyuegame\.com/g;

let jsHits = 0;
for (const e of entries) {
  const rel = relOf(e.name);
  if (!/^assets\/game\/js\/.*\.js$/.test(rel)) continue;
  const text = readText(rel);
  if (!text) continue;
  let out = text;
  let hits = 0;
  for (const [from, to] of domainMap) {
    if (out.includes(from)) {
      hits += out.split(from).length - 1;
      out = out.split(from).join(to);
    }
  }
  const left = out.match(CATCH_ALL);
  if (left) {
    hits += left.length;
    out = out.replace(CATCH_ALL, HTTP_BASE);
  }
  // 兜底 2: 不带协议头的裸域名（客户端里有 `platform + "-sgh5.shiyuegame.com/api.php/..."` 这种拼接）
  if (out.includes('shiyuegame.com')) {
    hits += out.split('shiyuegame.com').length - 1;
    out = out.split('shiyuegame.com').join(host);
  }
  if (hits > 0) {
    replacements[rel] = writeTmp(rel, out);
    jsHits += hits;
    summary.push(`替换 ${hits} 处官方域名   (${rel})`);
  }
}
if (jsHits === 0) summary.push('⚠ 未在 JS 中找到需要替换的官方域名');

/* ---------- 5. 客户端 JS 功能补丁（内网模式下的体验修复） ---------- */
/**
 * 内网模式的账号是玩家在登录框里手输的，而客户端**完全不持久化**它:
 *   LoginUi.loginBtnClick: var e=this.input.textDisplay.text; this.m_curCtrl.startLogin(e)
 * 结果每次打开都是空框，玩家随手输一个 -> 服务端当成新账号 -> 新建角色。
 * 这里打两个补丁: 登录时把账号写进 localStorage，进入登录界面时回填。
 */
const JS_PATCHES = [
  {
    name: '记住登录账号',
    find: 'e.prototype.loginBtnClick=function(t){var e=this.input.textDisplay.text;this.m_curCtrl.startLogin(e)}',
    replace:
      'e.prototype.loginBtnClick=function(t){var e=this.input.textDisplay.text;try{egret.localStorage.setItem("bwxx_account",e)}catch(r){}this.m_curCtrl.startLogin(e)}',
  },
  {
    name: '登录界面自动回填账号',
    find: 'this.aDEvtLit(LoginConst.UPDATE_LOGIN_EVT,this.updateView,this),this.setIsNeedTween(!1)}',
    replace:
      'this.aDEvtLit(LoginConst.UPDATE_LOGIN_EVT,this.updateView,this),this.setIsNeedTween(!1);try{var bwxxAcc=egret.localStorage.getItem("bwxx_account");bwxxAcc&&(this.input.text=bwxxAcc)}catch(r){}}',
  },
];

const mainJsRel = 'assets/game/js/main.min_e2686cb9.js';
const mainJsEntry = entries.find((e) => relOf(e.name) === mainJsRel);
if (mainJsEntry) {
  let text = readText(mainJsRel);
  let applied = 0;
  for (const p of JS_PATCHES) {
    if (!text.includes(p.find)) {
      summary.push(`⚠ JS 补丁未命中（客户端版本可能不同）: ${p.name}`);
      continue;
    }
    text = text.split(p.find).join(p.replace);
    applied++;
    summary.push(`JS 补丁: ${p.name}`);
  }
  if (applied > 0) {
    // 这条 JS 同时要参与后面的域名替换，所以先合并再统一写盘
    const withDomains = applyDomainReplacements(text);
    replacements[mainJsRel] = writeTmp(mainJsRel, withDomains.text);
    jsHits += withDomains.hits;
    if (withDomains.hits > 0) summary.push(`替换 ${withDomains.hits} 处官方域名   (${mainJsRel})`);
  }
}

function applyDomainReplacements(text) {
  let out = text;
  let hits = 0;
  for (const [from, to] of domainMap) {
    if (out.includes(from)) {
      hits += out.split(from).length - 1;
      out = out.split(from).join(to);
    }
  }
  const left = out.match(CATCH_ALL);
  if (left) {
    hits += left.length;
    out = out.replace(CATCH_ALL, HTTP_BASE);
  }
  if (out.includes('shiyuegame.com')) {
    hits += out.split('shiyuegame.com').length - 1;
    out = out.split('shiyuegame.com').join(host);
  }
  return { text: out, hits };
}

/* ---------- 6. classes.dex 里原生启动器的硬编码地址 ---------- */
/**
 * 原生启动器（org.egret.launcher.sysgml.MainActivity）不读本地 assets，
 * 而是把**整个游戏**从 CDN 热加载:
 *     https://sgh5-cdn.shiyuegame.com/sgh5/formal/mling/flash.jpg        （启动闪屏图）
 *     https://sgh5-cdn.shiyuegame.com/sgh5/formal/mling/mini/index.html  （真正的启动页）
 * DEX 里没有本地 assets 的入口，egret.mc 又是加密的，所以只能原位等长替换这两个 URL，
 * 改由自建 HTTP 服务端托管游戏文件（服务端已实现 /sgh5/formal/mling/mini/ 静态路由）。
 */
const DEX_URL_ORIGIN = 'https://sgh5-cdn.shiyuegame.com';
const DEX_TARGETS = [
  `${DEX_URL_ORIGIN}/sgh5/formal/mling/flash.jpg`,
  `${DEX_URL_ORIGIN}/sgh5/formal/mling/mini/index.html`,
];

function padToSameLength(original, base) {
  let target = base;
  const need = Buffer.byteLength(original) - Buffer.byteLength(target);
  if (need < 0) throw new Error(`新地址比原地址长，无法原位替换:\n  ${original}\n  ${target}`);
  if (need > 0) {
    // 用查询串补齐长度；WebView 会忽略它，相对路径解析也不会带过去
    const prefix = target.includes('?') ? '&' : '?';
    const padLen = need - prefix.length - 2; // '?p=' 占 3 字节
    if (padLen < 0) throw new Error(`无法用查询串补齐 ${need} 字节`);
    target += `${prefix}p=${'x'.repeat(padLen)}`;
  }
  if (Buffer.byteLength(target) !== Buffer.byteLength(original)) {
    throw new Error(`补齐失败: ${Buffer.byteLength(target)} != ${Buffer.byteLength(original)}`);
  }
  return target;
}

const dexEntry = byRel.get('classes.dex');
if (dexEntry) {
  const dexBuf = Buffer.from(dexEntry.method === 0 ? readEntryData(buf, dexEntry).raw : zlib.inflateRawSync(readEntryData(buf, dexEntry).raw));
  const dexMap = {};
  for (const original of DEX_TARGETS) {
    const tail = original.slice(DEX_URL_ORIGIN.length);
    dexMap[original] = padToSameLength(original, `${HTTP_BASE}${tail}`);
  }
  const r = patchDex(dexBuf, dexMap);
  if (r.patched === 0) {
    summary.push('⚠ classes.dex 里未找到原生启动地址（可能是标准 APK 布局）');
  } else {
    replacements[relOf(dexEntry.name)] = writeTmpBuf('classes.dex', r.buf);
    for (const [from, to] of Object.entries(dexMap)) summary.push(`原生启动地址 ${from}\n        -> ${to}`);
    const v = verifyDexHeader(r.buf);
    summary.push(
      `DEX 头部已重算并校验: 签名${v.signatureOk ? 'OK' : '✗'} 校验和${v.checksumOk ? 'OK' : '✗'} 文件长度${v.fileSizeOk ? 'OK' : '✗'}`
    );
    if (!v.signatureOk || !v.checksumOk || !v.fileSizeOk) {
      throw new Error('DEX 头部校验失败，产物不可用');
    }
  }
} else {
  summary.push('⚠ 未找到 classes.dex，原生启动地址未修改');
}

/* ------------------------------ 重打包 ------------------------------ */

const result = [];
const stats = { replaced: 0, kept: 0, dropped: 0 };
for (const e of entries) {
  const rel = relOf(e.name);
  if (rel === '' || rel.endsWith('/')) {
    stats.dropped++; // 目录条目
    continue;
  }
  if (OLD_SIGN.has(rel)) {
    stats.dropped++; // 失效的旧签名
    continue;
  }
  const outName = stripOuter ? rel : e.name;
  if (Object.prototype.hasOwnProperty.call(replacements, rel)) {
    const newData = fs.readFileSync(replacements[rel]);
    const comp = e.method === 0 ? newData : zlib.deflateRawSync(newData, { level: 9 });
    result.push({
      ...e,
      name: outName,
      flags: e.flags & ~0x08,
      crc: crc32(newData),
      compSize: comp.length,
      uncompSize: newData.length,
      data: comp,
      localExtra: e.extra,
    });
    stats.replaced++;
  } else {
    const { raw, localExtra } = readEntryData(buf, e);
    result.push({ ...e, name: outName, data: raw, localExtra });
    stats.kept++;
  }
}

const out = writeZip(result, comment);
fs.mkdirSync(path.dirname(outApk), { recursive: true });
fs.writeFileSync(outApk, out);

/* ------------------------------ 同步到服务端托管目录 ------------------------------ */
/**
 * 客户端改造后，原生启动器是从自建 HTTP 服务端加载整个游戏的，
 * 所以必须把**改造版**的游戏文件同步到服务端的补丁覆盖目录，
 * 否则服务端会下发原版（platformEx=manlingmini + 官方服务器列表）。
 */
{
  const overrideRoot = path.resolve(__dirname, '..', 'server', 'data', 'client_patch');
  fs.mkdirSync(overrideRoot, { recursive: true });
  const synced = [];
  for (const [rel, tmpFile] of Object.entries(replacements)) {
    const marker = 'assets/game/';
    const idx = rel.indexOf(marker);
    if (idx < 0) continue; // classes.dex 等只影响 APK，不影响托管
    const sub = rel.slice(idx + marker.length);
    const dst = path.join(overrideRoot, sub);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(tmpFile, dst);
    synced.push(sub);
  }
  fs.writeFileSync(
    path.join(overrideRoot, '_manifest.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), host, httpPort, wsPort, files: synced }, null, 1)
  );
  console.log(`\n已同步 ${synced.length} 个改造版游戏文件到服务端托管覆盖目录:`);
  for (const s of synced) console.log('  ' + s);
}

console.log('\n===== 改造内容 =====');
for (const s of summary) console.log('  ' + s);
if (stripOuter) console.log(`  剥离外层目录 ${prefix}（APK 条目回到根目录）`);
console.log(`  移除目录条目 + 失效旧签名 ${stats.dropped} 条`);
console.log(
  `\n重打包完成: ${outApk}  (${(out.length / 1048576).toFixed(1)} MB, 替换 ${stats.replaced} 条, 原样保留 ${stats.kept} 条)`
);

/* ------------------------------ 自检 ------------------------------ */

function readTextFrom(zipEntries, rawBuf, relName) {
  const e = zipEntries.find((x) => x.name === relName);
  if (!e) return null;
  const { raw } = readEntryData(rawBuf, e);
  return (e.method === 0 ? raw : zlib.inflateRawSync(raw)).toString('utf8');
}

{
  const outBuf = fs.readFileSync(outApk);
  const outZip = readZip(outBuf);
  const problems = [];
  const outNames = new Set(outZip.entries.map((e) => e.name));

  for (const must of ['AndroidManifest.xml', 'classes.dex', 'resources.arsc']) {
    if (!outNames.has(must)) problems.push(`关键文件不在根目录: ${must}`);
  }
  if (outNames.has('META-INF/6KWANKEY.RSA')) problems.push('旧签名文件仍存在');

  const origByRel = new Map(entries.map((e) => [relOf(e.name), e]));
  let unchangedOk = 0;
  for (const e of outZip.entries) {
    if (e.name.startsWith('META-INF/') && /\.(RSA|SF|MF)$/.test(e.name)) continue; // 新签名
    const key = stripOuter ? e.name : relOf(e.name);
    const orig = origByRel.get(key);
    if (!orig) {
      problems.push(`多出条目: ${e.name}`);
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(replacements, key)) continue;
    if (e.crc !== orig.crc) problems.push(`未替换条目内容被改动: ${e.name}`);
    else unchangedOk++;
  }

  const patchedDyn = dynName ? readTextFrom(outZip.entries, outBuf, dynName) : null;
  const patchedList = listName ? readTextFrom(outZip.entries, outBuf, listName) : null;
  if (dynName && patchedDyn && JSON.parse(patchedDyn).platformEx !== 'inside') problems.push('platformEx 未生效');
  if (listName && patchedList) {
    const j = JSON.parse(patchedList);
    const s0 = j?.message?.server_list?.[0];
    if (s0?.ip !== host) problems.push(`服务器列表 IP 未生效: ${s0?.ip}`);
    if (String(s0?.port2) !== String(wsPort)) problems.push(`服务器列表端口未生效: ${s0?.port2}`);
  }
  const mainJs = readTextFrom(outZip.entries, outBuf, 'assets/game/js/main.min_e2686cb9.js');
  if (mainJs) {
    if (mainJs.includes('shiyuegame.com')) problems.push('JS 里仍残留官方域名');
    if (!mainJs.includes(`${host}:${httpPort}`)) problems.push('JS 里未写入自建服地址');
  }

  console.log('\n===== 自检 =====');
  console.log(`  条目数 ${outZip.entries.length}（原 ${entries.length}，丢弃 ${stats.dropped}）`);
  console.log(`  关键文件在根目录: ${['AndroidManifest.xml', 'classes.dex', 'resources.arsc'].every((n) => outNames.has(n)) ? '是' : '否'}`);
  console.log(`  未改动条目 CRC 一致: ${unchangedOk} 条`);
  console.log(`  改造项生效: ${problems.length === 0 ? '是' : '否'}`);
  if (problems.length > 0) {
    console.log('  ✗ 发现问题:');
    for (const p of problems.slice(0, 20)) console.log('    - ' + p);
    process.exitCode = 4;
  } else {
    console.log('  ✓ 自检通过');
  }
}

/* ------------------------------ 签名 ------------------------------ */

if (!opts.sign) {
  console.log('\n已跳过签名（--no-sign）。需要用 apksigner/apktool 签名后才能安装。');
  process.exit(process.exitCode || 0);
}
if (!fs.existsSync(JAVA)) {
  console.error(`\n✗ 找不到 Java: ${JAVA}\n  请设置 BWXX_JAVA_HOME 指向 JDK，或加 --no-sign`);
  process.exit(2);
}

if (!fs.existsSync(opts.keystore)) {
  console.log(`\n生成签名密钥库: ${opts.keystore}`);
  fs.mkdirSync(path.dirname(opts.keystore), { recursive: true });
  execFileSync(
    KEYTOOL,
    [
      '-genkeypair',
      '-keystore', opts.keystore,
      '-alias', opts.alias,
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', '10950',
      '-storepass', opts.pass,
      '-keypass', opts.pass,
      '-dname', 'CN=BWXX, OU=SelfHosted, O=BWXX, L=NA, ST=NA, C=CN',
    ],
    { stdio: 'inherit' }
  );
}

console.log('\n签名中（jarsigner / v1 JAR 签名）...');
execFileSync(
  JARSIGNER,
  ['-keystore', opts.keystore, '-storepass', opts.pass, '-keypass', opts.pass, '-sigalg', 'SHA256withRSA', '-digestalg', 'SHA-256', outApk, opts.alias],
  { stdio: 'inherit' }
);

console.log('\n校验签名...');
// 注意: 本机处于沙箱环境，用管道捕获子进程输出会被拒绝(EPERM)，
// 因此这里用 stdio:'inherit' 让 jarsigner 直接输出，只依据退出码判定。
let verifyOk = false;
try {
  execFileSync(JARSIGNER, ['-verify', '-certs', outApk], { stdio: 'inherit' });
  verifyOk = true;
} catch (err) {
  // 自签名证书会有 "self-signed" 警告，但 jarsigner 对有效签名仍返回 0
  verifyOk = err && err.status === 0;
  if (!verifyOk) console.log(`jarsigner 退出码: ${err && err.status}`);
}
console.log(verifyOk ? '\n✓ 签名有效（自签名证书，属预期）' : '\n✗ 签名校验未通过');
if (!verifyOk) process.exitCode = 3;

console.log(`\n✅ 完成: ${outApk}`);
console.log(`   客户端将连接 ws://${host}:${wsPort}，HTTP 接口 ${HTTP_BASE}`);
console.log('   安装前请先卸载手机上的原版（签名不同无法覆盖安装）。');
