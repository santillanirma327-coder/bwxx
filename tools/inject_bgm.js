/**
 * 往 `index.html` 注入**浏览器原生背景音乐**（绕开客户端的 `SoundMgr` / `ResMgr`）。
 *
 * ## 为什么必须这么做（排查记录）
 *
 * 用户要求把 MP3 作为主城/战斗音乐。逐层排查后：
 * 1. 文件放好了（多个位置，HTTP 200 / `audio/mpeg`）✅
 * 2. 素材是真 MP3 而客户端写死 `.m4a` → 打过补丁，**后来已回滚**
 * 3. 音量 / 静音标志 → 已排除
 * 4. ★★ **开 `logLevel: debug` 抓 HTTP 请求 → 客户端从始至终没有请求过音乐**
 *    （同一时间它正常请求了一堆 `resource/assets/<hash>.jpg` 和 `.m4a` 音效）
 *
 * → `playMusic("city")` 确实被调用（`SoundMgr.m_curMusicName` 有值），
 *   但 `createSoundByUrl` → `ResMgr.loadGameRemoteRes` **不发请求**。
 *   这是客户端内部行为，**服务端改不了**。
 *
 * ## 做法
 *
 * 在 `index.html` 里用原生 `Audio` 播放，并 **hook 客户端 `SoundMgr.playMusic`**：
 * 客户端切场景（`playMusic("city")` / `playMusic("fight")`）时，
 * 我们跟着切自己的音轨，**并吞掉原调用**（避免两套系统打架）；
 * 其他音乐名原样透传给客户端。
 *
 * ## 关键点
 * - 浏览器自动播放策略：**必须先有用户交互**才能 `play()`。
 *   监听 `pointerdown`/`touchend`/`mousedown`/`keydown`（一次性），首次交互启动。
 * - 全程 `try/catch` —— **绝不能让音频问题把游戏搞崩**。
 *
 * ## 素材与哈希名（来自 `apk_src/assets/game/resource/1_01.92_version.json`）
 * | 原始路径 | 哈希名 | 说明 |
 * |---|---|---|
 * | `audio/music/city.m4a` | `f1c74ec2` | 主城 |
 * | `audio/music/fight.m4a` | `597e59fc` | 征战/战斗 |
 *
 * 用法:
 *   node tools/inject_bgm.js                 # dry-run
 *   node tools/inject_bgm.js --apply         # 写入（会先自动 revert 旧注入）
 *   node tools/inject_bgm.js --revert        # 回滚
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
/** `gameWebRoot` = apk_src/assets/game；补丁目录可选 */
const TARGETS = [
  path.join(ROOT, 'apk_src/assets/game/index.html'),
  path.join(ROOT, 'server/data/client_patch/index.html'),
];

/**
 * 音轨表：`客户端 playMusic 的名字` → `我们的音频文件`。
 *
 * ⚠️ 用**哈希名路径** —— 那是客户端清单里真实存在的资源名。
 */
const TRACKS = {
  city: 'resource/assets/f1c74ec2.mp3',
  fight: 'resource/assets/597e59fc.mp3',
};

/** 默认音量 */
const DEFAULT_VOL = 0.6;

/**
 * 是否注入「游历加速按钮修复」。
 *
 * ## 为什么需要
 * 客户端 `TravelItemUi` 的按钮绑定有 bug：
 * ```js
 * CommonUtils.addTapLit(this.excuteGroup, this.btnClick, this)   // ★ 只绑了 excuteGroup
 * ```
 * 而 `status == 1`（派遣中）时可见的是 **`speedBtn`（加速按钮）**，
 * **它从未绑定任何处理函数** → 点【加速】完全没反应（用户报「加速不了」）。
 *
 * egret 的 `addTapLit` 只对绑定对象本身生效，**同级/子节点点击不会触发**，
 * 所以这里用**全局捕获监听**兜底：点到名字含 `speedBtn`/`expedite` 的节点时，
 * 自己发 `S30203 { id }`（服务端已支持提前完成，见 `travel.ts` 的 `onClaim`）。
 */
const INJECT_TRAVEL_SPEED = true;

const MARK_BEGIN = '<!-- BWXX_BGM_INJECT_BEGIN -->';
const MARK_END = '<!-- BWXX_BGM_INJECT_END -->';

/**
 * ★★★ 注入「武将模型资源映射表」—— `window.__BWXX_HERO_MODELS`
 *
 * ## 为什么需要
 * 客户端请求资源的 URL 是 **`resource/assets/<哈希>.<ext>`**，
 * 哈希名查 `apk_src/assets/game/resource/1_01.92_version.json`
 * （`model/hero/<base_id>_ske.json` → `xxxxxxx`）。
 *
 * 导出脚本要在浏览器里**自己 fetch 这三个文件**（绕过 McMgr，因为 McMgr 只支持
 * egret MovieClip 格式，**不支持 DragonBones 骨骼**），所以必须知道哈希名。
 *
 * 结构：`{ "203020": { ske: "…", tex: "…", data: "…" }, … }`
 */
function heroModelMap() {
  const file = path.join(ROOT, 'apk_src/assets/game/resource/1_01.92_version.json');
  if (!fs.existsSync(file)) return {};
  const v = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = {};
  for (const [k, hash] of Object.entries(v)) {
    const m = /^model\/hero\/(\d+)_(ske\.json|tex\.json|tex\.png)$/.exec(k);
    if (!m) continue;
    const id = m[1];
    const ext = m[2].endsWith('.png') ? '.png' : '.json';
    const slot = m[2] === 'ske.json' ? 'ske' : m[2] === 'tex.json' ? 'data' : 'tex';
    (out[id] ??= {})[slot] = `resource/assets/${hash}${ext}`;
  }
  return out;
}

/**
 * ★★★ 把「武将立绘导出脚本」也注入进去，注册成全局函数
 * `window.__bwxxExportPortraits()` —— 这样用户在 Console 里**只需敲一行**，
 * 不用复制粘贴 150 行脚本。
 *
 * 脚本源文件：`docs/hero-portrait-snippet.js`
 * （内容原样注入；它内部是个 IIFE，这里改成"定义函数但不立即执行"）
 *
 * ⚠️ 同时注入 `window.__BWXX_HERO_MODELS`（哈希映射表），脚本靠它拼文件 URL。
 */
function exportScriptTag() {
  const file = path.join(ROOT, 'docs/hero-portrait-snippet.js');
  if (!fs.existsSync(file)) return '';
  const models = JSON.stringify(heroModelMap());
  let src = fs.readFileSync(file, 'utf8');
  /**
   * 源文件用 `(function () { … })();` 立即执行 —— 改成具名函数挂到 window，
   * 让用户自己挑时机调用（必须**进游戏后**才有武将数据）。
   */
  src = src.replace(/^\s*\(function \(\) \{/m, 'window.__bwxxExportPortraits = function () {');
  src = src.replace(/\}\)\(\);\s*$/m, '};');
  return `<script>
/* === 霸王雄心自建服: 武将模型资源映射表（哈希名）================================
 * 由 tools/inject_bgm.js 从 resource/1_01.92_version.json 生成。
 * 结构: { "<base_id>": { ske: "resource/assets/<hash>.json",
 *                        data:"resource/assets/<hash>.json",
 *                        tex: "resource/assets/<hash>.png" }, … }
 * ========================================================================== */
window.__BWXX_HERO_MODELS = ${models};
</script>
<script>
/* === 霸王雄心自建服: 武将立绘导出（Console 敲 __bwxxExportPortraits() 触发）=====
 * 源文件 docs/hero-portrait-snippet.js，由 tools/inject_bgm.js 注入。
 * ⚠️ 依赖上面的 preserveDrawingBuffer 注入（否则抓到空白）。
 * ========================================================================== */
${src}
console.log('[立绘] 已就绪 —— 进游戏后在 Console 敲: __bwxxExportPortraits()');
</script>
`;
}
const SNIPPET = `${MARK_BEGIN}
<script>
/* === 霸王雄心自建服: WebGL preserveDrawingBuffer (由 tools/inject_bgm.js 注入) ======
 * ★★★ **任何"把画面导出成 PNG"的方案都依赖它**。
 *
 * egret 创建 WebGL 上下文时**没有**开 \`preserveDrawingBuffer\`，
 * 默认情况下绘制缓冲区在合成后就被清空 → \`readPixels()\` / \`toDataURL()\`
 * **拿到的是空白**（WebGL 的经典坑）。
 *
 * 这里在**游戏脚本加载之前**劫持 \`HTMLCanvasElement.prototype.getContext\`，
 * 强制打开这个开关。代价是**略微降低渲染性能**（可接受）。
 *
 * 用途：武将立绘导出（见 docs/hero-portrait-snippet.js）。
 * 想关掉: window.__BWXX_NO_PRESERVE = true（要在本脚本执行前设，基本用不到）。
 * ============================================================================ */
(function () {
    if (window.__BWXX_NO_PRESERVE) return;
    try {
        var orig = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, attrs) {
            try {
                if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
                    attrs = attrs || {};
                    attrs.preserveDrawingBuffer = true;
                }
            } catch (e) { /* ignore */ }
            return orig.call(this, type, attrs);
        };
        console.log('[GL] 已开启 preserveDrawingBuffer（导出立绘需要）');
    } catch (e) { /* ignore */ }
})();
</script>
<script>
/* === 霸王雄心自建服: 浏览器原生背景音乐 (由 tools/inject_bgm.js 注入) ============
 * 客户端 SoundMgr 不请求 assets/audio/music/*.mp3（已用 debug HTTP 日志证实），
 * 所以这里用原生 Audio 播放，并 hook SoundMgr.playMusic 跟随场景切换。
 * 换音乐: 改下面的 TRACKS。想整体关掉: window.__BWXX_BGM_OFF = true。
 * ============================================================================ */
(function () {
    if (window.__BWXX_BGM_OFF) return;
    var TRACKS = ${JSON.stringify(TRACKS, null, 8)};
    var VOL = ${DEFAULT_VOL};
    try {
        var players = {};      /* name -> Audio */
        var unlocked = false;  /* 是否已获得用户交互许可 */
        var cur = null;        /* 当前该播放的名字 */

        var mk = function (name) {
            if (players[name]) return players[name];
            var url = TRACKS[name];
            if (!url) return null;
            var a = new Audio();
            a.src = url;
            a.loop = true;
            a.volume = VOL;
            a.preload = 'auto';
            players[name] = a;
            return a;
        };

        /** 播放指定音轨（暂停其他），未解锁则只记下，等首次交互 */
        var play = function (name) {
            cur = name;
            if (!unlocked) return;
            try {
                for (var k in players) if (k !== name) players[k].pause();
                var a = mk(name);
                if (a) { var p = a.play(); if (p && p.catch) p.catch(function () {}); }
            } catch (e) { /* ignore */ }
        };

        /** 首次用户交互 → 解锁并播放 */
        var go = function () {
            if (unlocked) return;
            unlocked = true;
            try {
                document.removeEventListener('pointerdown', go);
                document.removeEventListener('touchend', go);
                document.removeEventListener('mousedown', go);
                document.removeEventListener('keydown', go);
            } catch (e) { /* ignore */ }
            if (cur) play(cur);
        };
        document.addEventListener('pointerdown', go, { once: true });
        document.addEventListener('touchend', go, { once: true });
        document.addEventListener('mousedown', go, { once: true });
        document.addEventListener('keydown', go, { once: true });

        /**
         * hook 客户端的 playMusic：
         * 传进来的名字在我们的 TRACKS 里 → 用自己的音轨 + 吞掉原调用；
         * 否则原样透传（保持客户端原有行为，零风险）。
         */
        var hooked = false;
        var tryHook = function () {
            if (hooked) return true;
            try {
                if (typeof SoundMgr === 'undefined' || !SoundMgr.gInst) return false;
                var sm = SoundMgr.gInst();
                if (!sm || sm.__bwxxBgmHooked) return false;
                var orig = sm.playMusic;
                sm.playMusic = function (name) {
                    try {
                        if (Object.prototype.hasOwnProperty.call(TRACKS, name)) {
                            play(name);
                            return;               /* 吞掉，避免和原生系统打架 */
                        }
                    } catch (e) { /* ignore */ }
                    return orig.apply(this, arguments);
                };
                sm.__bwxxBgmHooked = true;
                hooked = true;
                console.log('[BGM] 已 hook SoundMgr.playMusic，音轨: ' + Object.keys(TRACKS).join(', '));
                return true;
            } catch (e) { return false; }
        };

        /* 立刻试一次，失败就轮询（SoundMgr 可能在游戏脚本加载后才存在） */
        if (!tryHook()) {
            var n = 0;
            var timer = setInterval(function () {
                if (tryHook() || ++n > 120) clearInterval(timer);   /* 最多等 60 秒 */
            }, 500);
        }

        /* 兜底：默认先放主城，保证"进游戏就有音乐" */
        play('city');
        console.log('[BGM] 已装载，等待首次交互后播放');
    } catch (e) { /* 绝不让音频影响游戏 */ }
})();
</script>
<script>
/* === 霸王雄心自建服: 游历加速按钮修复 (由 tools/inject_bgm.js 注入) ==============
 * 客户端 TravelItemUi 只给 excuteGroup 绑了点击，status==1 时可见的 speedBtn
 * 从未绑定处理函数 → 点【加速】没反应。
 * 这里用全局捕获监听兜底：点到 speedBtn/expedite 节点时自己发 S30203{id}。
 * 想关掉: window.__BWXX_TRAVEL_SPEED_OFF = true。
 * ============================================================================ */
(function () {
    if (!${INJECT_TRAVEL_SPEED} || window.__BWXX_TRAVEL_SPEED_OFF) return;
    try {
        /** 从被点的节点往上找，取名字里带 speed/expedite 的那个 */
        var findSpeedNode = function (node, depth) {
            while (node && depth-- > 0) {
                try {
                    var n = node.name;
                    if (n && /speed|expedite/i.test(String(n))) return node;
                } catch (e) { /* ignore */ }
                node = node.parent;
            }
            return null;
        };
        /** 从 TravelItemUi 实例里拿事件 id —— 依次试几个常见字段名 */
        var findEventId = function (node, depth) {
            while (node && depth-- > 0) {
                try {
                    var info = node.info || (node.data && node.data.info);
                    if (info && typeof info.id === 'number' && info.id > 0 &&
                        typeof info.finish_time === 'number') {
                        return info.id;
                    }
                    /** 有些渲染器把数据挂在 data 上 */
                    var d = node.data;
                    if (d && typeof d.id === 'number' && d.id > 0 &&
                        typeof d.finish_time === 'number') {
                        return d.id;
                    }
                } catch (e) { /* ignore */ }
                node = node.parent;
            }
            return 0;
        };
        document.addEventListener('pointerdown', function (ev) {
            try {
                var target = ev.target;
                var node = findSpeedNode(target, 12);
                if (!node) return;
                var id = findEventId(target, 12) || findEventId(node, 12);
                if (!id) { console.log('[游历加速] 找到加速按钮但取不到事件 id'); return; }
                console.log('[游历加速] 发送 S30203 id=' + id);
                if (typeof NetMgr !== 'undefined' && NetMgr.gInst) {
                    NetMgr.gInst().sendMsg(NProtoNum.S30203, { id: id });
                }
            } catch (e) { /* 绝不影响游戏 */ }
        }, true);
        console.log('[游历加速] 已装载（点加速按钮会直接发 S30203）');
    } catch (e) { /* ignore */ }
})();
</script>
<script>
/* === 霸王雄心自建服: 头像框「更换」按钮修复 (由 tools/inject_bgm.js 注入) =========
 * 客户端 bug：点【更换】时别的都对，只有协议号发错了 ——
 *   SettingUi.btnClick: t.currentTarget==this.changeBorderHeadBtn →
 *       … 找 selected 的框 → this.m_curCtrl.send12223(e)     ← ★ 应是 S12222
 * 而 12222 = 穿戴(onWear)，12223 = 解锁(onUnlock，只解锁不穿)。
 *
 * ★★ 实现方式（第一版用 DOM 事件找 egret 节点，**根本找不到** ——
 *    egret 画在 canvas 上，不是 DOM 元素，所以没生效）：
 *    改成 **hook SettingCtrl.send12223** —— 和 hook SoundMgr.playMusic 同一个套路。
 *    · 先把 send12222(id) 发出去（真正穿戴）
 *    · 再让原来的 send12223(id) 照常执行（解锁，幂等无害）
 *    · 用 __bwxx 标记避免重复 hook
 * 想关掉: window.__BWXX_FRAME_OFF = true。
 * ============================================================================ */
(function () {
    if (window.__BWXX_FRAME_OFF) return;
    try {
        var hooked = false;
        var tryHook = function () {
            if (hooked) return true;
            try {
                if (typeof SettingCtrl === 'undefined' || !SettingCtrl.gInst) return false;
                var sc = SettingCtrl.gInst();
                if (!sc || !sc.send12223 || sc.send12223.__bwxx) return false;
                var orig22 = sc.send12222;
                var orig23 = sc.send12223;
                var self = sc;
                sc.send12223 = function (id) {
                    try {
                        console.log('[头像框] 拦截 send12223(' + id + ') → 改发 send12222(穿戴)');
                        if (orig22) orig22.call(self, id);      /* ★ 真正穿上 */
                    } catch (e) { /* ignore */ }
                    return orig23.apply(self, arguments);       /* 解锁，照常（幂等） */
                };
                sc.send12223.__bwxx = true;
                hooked = true;
                console.log('[头像框] 已 hook SettingCtrl.send12223');
                return true;
            } catch (e) { return false; }
        };
        if (!tryHook()) {
            var n = 0;
            var timer = setInterval(function () {
                if (tryHook() || ++n > 120) clearInterval(timer);
            }, 500);
        }
    } catch (e) { /* 绝不影响游戏 */ }
})();
</script>
${exportScriptTag()}${MARK_END}
`;

const mode = process.argv.includes('--revert')
  ? 'revert'
  : process.argv.includes('--apply')
    ? 'apply'
    : 'dry';

/** 移除已有注入（用于 apply 前先清掉旧的） */
function stripMarks(html) {
  return html.replace(new RegExp(`${MARK_BEGIN}[\\s\\S]*?${MARK_END}\\n?`), '');
}

for (const target of TARGETS) {
  const bak = target + '.before-bgm';
  console.log(`\n=== ${path.relative(ROOT, target)} ===`);
  if (!fs.existsSync(target)) {
    console.log('  （不存在，跳过）');
    continue;
  }
  let src = fs.readFileSync(target, 'utf8');

  if (mode === 'revert') {
    if (src.includes(MARK_BEGIN)) {
      const out = stripMarks(src);
      fs.writeFileSync(target, out);
      console.log(`  ✅ 已移除注入（${src.length} → ${out.length}）`);
    } else {
      console.log('  （没有注入痕迹，跳过）');
    }
    continue;
  }

  /** apply 时先清掉旧注入（支持反复调整 TRACKS） */
  if (src.includes(MARK_BEGIN)) {
    src = stripMarks(src);
    console.log('  （已移除旧注入，准备重写）');
  }

  const anchor = '</head>';
  const at = src.indexOf(anchor);
  if (at < 0) {
    console.log('  ❌ 找不到 </head>');
    continue;
  }
  const out = src.slice(0, at) + SNIPPET + src.slice(at);
  console.log(`  注入点: </head> @${at}；长度 ${src.length} → ${out.length}`);
  console.log(`  音轨: ${Object.entries(TRACKS).map(([k, v]) => `${k} → ${v}`).join('  |  ')}`);

  if (mode === 'apply') {
    if (!fs.existsSync(bak)) {
      fs.copyFileSync(target, bak);
      console.log(`  已备份 → ${path.basename(bak)}`);
    }
    fs.writeFileSync(target, out);
    console.log('  ✅ 已写入');
  }
}

if (mode === 'dry') console.log('\n（dry-run）加 --apply 才写入；--revert 回滚');
