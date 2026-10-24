# 霸王雄心 本地网页测试 - 静态资源服务器
# 直接serve原包 assets/game 目录, 但拦截两个配置 JSON:
#   DynamicConfig.json    -> platformEx 改为 "inside" (内部测试模式)
#   InsideListConfig.json -> 服列表指向本机游戏服务器
# 用法: python web.py [--port 8000] [--game-port 55010]
# 浏览器打开: http://127.0.0.1:8000/index.html
# 局域网朋友访问: http://<你的局域网IP>:8000/index.html (服列表IP会自动跟随访问地址)
import argparse
import functools
import http.server
import json
import os

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
GAME_ROOT = os.path.normpath(os.path.join(
    BASE_DIR, '..', '霸王雄心_1.01.92', 'assets', 'game'))
# 朋友补齐的热更资源 (589MB, 按我们的哈希命名), 原包缺失时回退到这里
OVERLAY_ROOT = os.path.normpath(os.path.join(
    BASE_DIR, '..', 'default-workspace', 'server', 'data', 'client_patch'))
# 我们自己的改造版文件 (指向 192.168.1.7 的 js/服务器列表), 优先级最高
OUR_OVERLAY_ROOT = os.path.normpath(os.path.join(
    BASE_DIR, 'data', 'client_patch'))
# 替身补齐层 (8827wan 考古后确认 CDN 无真身, 邻近资源占位)
EXTRA_OVERLAY_ROOT = os.path.normpath(os.path.join(
    BASE_DIR, 'data', 'client_patch_extra'))
# 新版本清单独有的真身资源 (logical_map.json 逻辑名->哈希)
EXTRA_NEWVER_ROOT = os.path.normpath(os.path.join(
    BASE_DIR, 'data', 'client_patch_newver'))

# 1x1 白色 JPEG —— 原生启动器拉的启动闪屏图, 本地没有时兜底
TINY_JPEG_B64 = (
    '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q=='
)

DYNAMIC_CONFIG_PATH = '/resource/config/2fa64823.json'
SERVER_LIST_PATH = '/resource/config/d1d02e59.json'
INDEX_PATH = '/index.html'
ERR_PATH = '/__err'

# 注入到 index.html 开头的错误捕获: 把 window.onerror / Promise 异常 / console.error 回报给服务器
ERR_HOOK = '''<script>
(function () {
    // 隐藏标签页 rAF 被冻结, 仅在隐藏时用 setTimeout 顶替
    if (document.hidden) {
        window.requestAnimationFrame = function (cb) {
            return setTimeout(function () { cb(performance.now()); }, 16);
        };
        window.cancelAnimationFrame = function (id) { clearTimeout(id); };
    }
    var report = function (body) {
        try { navigator.sendBeacon('/__err', body); } catch (x) {
            var xhr = new XMLHttpRequest(); xhr.open('POST', '/__err', true); xhr.send(body);
        }
    };
    window.onerror = function (m, s, l, c, e) {
        report('onerror: ' + m + ' @ ' + s + ':' + l + ':' + c + (e && e.stack ? '\\n' + e.stack : ''));
        return false;
    };
    window.addEventListener('unhandledrejection', function (ev) {
        var r = ev.reason;
        report('unhandledrejection: ' + (r && (r.stack || r.message) || String(r)));
    });
    var origErr = console.error.bind(console);
    console.error = function () {
        report('console.error: ' + Array.prototype.map.call(arguments, String).join(' ').slice(0, 2000));
        origErr.apply(null, arguments);
    };
    setTimeout(function () {
        var c = document.querySelectorAll('canvas');
        var info = 'probe: canvas=' + c.length
            + ' egret=' + (typeof egret)
            + ' Main=' + (typeof Main);
        if (c.length) info += ' size=' + c[0].width + 'x' + c[0].height;
        try {
            var st = '(n/a)';
            try { st = String(StateMgr.gInst().m_curState); } catch (e1) { st = 'err:' + e1.message; }
            info += ' | state=' + st + ' hidden=' + document.hidden + ' visState=' + document.visibilityState;
        } catch (e3) { info += ' | probe2err:' + e3.message; }
        var rafCount = 0;
        var rafTick = function () { rafCount++; if (rafCount < 60) requestAnimationFrame(rafTick); };
        requestAnimationFrame(rafTick);
    setTimeout(function () { report(info + ' | rAF_per_sec=' + rafCount); }, 1000);
    }, 6000);

    // 布阵界面 spy: 每 3 秒报一次模型填充状态
    setInterval(function () {
        try {
            if (typeof ViewMgr === 'undefined' || typeof EmbattleCtrl === 'undefined') return;
            var v = ViewMgr.gInst().getViewByName('embattleUi');
            if (!v || !v.modelItemList) return;
            var filled = 0, noView = 0;
            for (var i = 0; i < v.modelItemList.length; i++) {
                var it = v.modelItemList[i];
                if (it.getItemData && it.getItemData()) filled++;
                if (!it.m_itemView) noView++;
            }
            var ctrl = EmbattleCtrl.gInst();
            report('spy: embUi filled=' + filled + '/' + v.modelItemList.length
                + ' noView=' + noView
                + ' temp=' + (ctrl.m_temp_embattle_hero_list ? ctrl.m_temp_embattle_hero_list.length : 'null')
                + ' embObj=' + (ctrl.embObj ? ctrl.embObj.itemList.length : 'null')
                + ' heroes=' + (HeroCtrl.gInst().getHeroDataByRealm(0) || []).length);
        } catch (e) { report('spy err: ' + e.message); }
    }, 3000);
})();
</script>
'''


def build_dynamic_config():
    with open(os.path.join(GAME_ROOT, 'resource', 'config', '2fa64823.json'),
              encoding='utf-8') as f:
        cfg = json.load(f)
    cfg['platformEx'] = 'inside'
    return json.dumps(cfg, ensure_ascii=False).encode('utf-8')


def build_server_list(host, game_port):
    return json.dumps({
        'success': True,
        'message': {
            'is_white': 1,
            'server_list': [{
                'platform': 'release', 'zone_id': 1, 'zone_name': '局域网1服',
                'ip': host, 'port2': str(game_port),
                'isnew': 1, 'recomed': 1, 'is_maintain': '0',
            }],
        },
    }, ensure_ascii=False).encode('utf-8')


_EXTRA_MAP_CACHE = None


def _extra_logical_map():
    """新版本清单里独有的逻辑名 -> 哈希 (client_patch_newver/logical_map.json)。"""
    global _EXTRA_MAP_CACHE
    if _EXTRA_MAP_CACHE is None:
        p = os.path.join(EXTRA_NEWVER_ROOT, 'logical_map.json')
        if os.path.isfile(p):
            with open(p, encoding='utf-8') as f:
                _EXTRA_MAP_CACHE = json.load(f)
        else:
            _EXTRA_MAP_CACHE = {}
    return _EXTRA_MAP_CACHE


_MANIFEST_CACHE = None


def _manifest():
    """逻辑名 -> 哈希 映射 (版本清单), 供逻辑路径资源寻址。"""
    global _MANIFEST_CACHE
    if _MANIFEST_CACHE is None:
        import glob
        hits = glob.glob(os.path.join(GAME_ROOT, 'resource', '*_version.json'))
        with open(hits[0], encoding='utf-8') as f:
            _MANIFEST_CACHE = json.load(f)
    return _MANIFEST_CACHE


class Handler(http.server.SimpleHTTPRequestHandler):
    game_port = 55010
    _dynamic_config = None

    def log_message(self, fmt, *args):
        import sys
        sys.stderr.write('%s - %s\n' % (self.address_string(), fmt % args))

    def do_GET(self):
        path = self.path.split('?')[0]
        if path == INDEX_PATH or path == '/':
            with open(os.path.join(GAME_ROOT, 'index.html'), 'rb') as f:
                html = f.read()
            return self._send_html(ERR_HOOK.encode('utf-8') + html)
        if path == DYNAMIC_CONFIG_PATH:
            if Handler._dynamic_config is None:
                Handler._dynamic_config = build_dynamic_config()
            return self._send_json(Handler._dynamic_config)
        if path == '/resource/global/notice.json':
            # INSIDE 平台公告: VersionController 会把 config/ 前缀剥掉,
            # 实际请求 resource/global/notice.json. 返回客户端约定的
            # {error:'success', data:[{type,content}]} 格式 (PlatformMgr.recvNoticeContent).
            notice = {'error': 'success', 'data': [
                {'type': 1, 'content': '<font color="#ffba00">欢迎来到霸王雄心 (局域网私服)</font>'},
                {'type': 2, 'content': '本服由爱好者自行搭建, 用于研究游戏机制, 请勿用于商业用途。'},
            ]}
            return self._send_json(json.dumps(notice, ensure_ascii=False).encode('utf-8'))
        if path == SERVER_LIST_PATH:
            host = self.headers.get('Host', '127.0.0.1').split(':')[0]
            return self._send_json(build_server_list(host, Handler.game_port))
        # 原生启动器(实机 APK)从 CDN 路径热加载整个游戏, 映射到本地目录
        # /sgh5/formal/mling/mini/<rest> -> assets/game/<rest> (缺失资源同样走回退层)
        if path == '/sgh5/formal/mling/flash.jpg':
            for root in (GAME_ROOT, OUR_OVERLAY_ROOT, OVERLAY_ROOT):
                flash = os.path.join(root, 'resource', 'assets', '8a354d75.png')
                if os.path.isfile(flash):
                    return self._send_file(flash)
            # 本地没有闪屏图资源, 回 1x1 白图 (与朋友服务端行为一致)
            import base64
            body = base64.b64decode(TINY_JPEG_B64)
            self.send_response(200)
            self.send_header('Content-Type', 'image/jpeg')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'public, max-age=86400')
            self.end_headers()
            self.wfile.write(body)
            return
        MINI_PREFIX = '/sgh5/formal/mling/mini/'
        if path.startswith(MINI_PREFIX):
            import urllib.parse
            rel = urllib.parse.unquote(path[len(MINI_PREFIX):])
            if not rel or rel.endswith('/'):
                rel += 'index.html'
            if rel == 'index.html':
                with open(os.path.join(GAME_ROOT, 'index.html'), 'rb') as f:
                    html = f.read()
                return self._send_html(ERR_HOOK.encode('utf-8') + html)
            norm = os.path.normpath(rel)
            if not norm.startswith('..'):
                # 我们的改造版(指向 192.168.1.7) 优先, 其次原包, 最后朋友的热更回退
                for root in (OUR_OVERLAY_ROOT, GAME_ROOT, OVERLAY_ROOT, EXTRA_OVERLAY_ROOT):
                    fs_path = os.path.join(root, norm)
                    if os.path.isfile(fs_path):
                        return self._send_file(fs_path)
                self.send_error(404)
                return
        # 原包没有的资源, 回退到朋友补齐的 client_patch (仅 resource/ 路径)
        if path.startswith('/resource/'):
            import urllib.parse
            rel = os.path.normpath(urllib.parse.unquote(path).lstrip('/'))
            if not rel.startswith('..'):
                fs_path = os.path.join(GAME_ROOT, rel)
                if not os.path.isfile(fs_path):
                    # 逻辑路径 (如 resource/icon/item/1100040007.png) 先经版本清单翻译成哈希名
                    logical = rel.replace(os.sep, '/')[len('resource/'):] if rel.replace(os.sep, '/').startswith('resource/') else None
                    if logical:
                        crc = _manifest().get(logical)
                        if crc:
                            ext = logical.rsplit('.', 1)[-1]
                            hashed = f'resource/assets/{crc}.{ext}'
                            for root in (GAME_ROOT, OUR_OVERLAY_ROOT, OVERLAY_ROOT, EXTRA_OVERLAY_ROOT):
                                alt = os.path.join(root, *hashed.split('/'))
                                if os.path.isfile(alt):
                                    return self._send_file(alt)
                        # 1.01.92 之后才加的资源: 查新版本逻辑映射
                        nhash = _extra_logical_map().get(logical)
                        if nhash:
                            ext = logical.rsplit('.', 1)[-1]
                            alt = os.path.join(EXTRA_NEWVER_ROOT, 'resource', 'assets', f'{nhash}.{ext}')
                            if os.path.isfile(alt):
                                return self._send_file(alt)
                    for root in (OVERLAY_ROOT, EXTRA_OVERLAY_ROOT):
                        alt = os.path.join(root, rel)
                        if os.path.isfile(alt):
                            return self._send_file(alt)
        super().do_GET()

    def _send_file(self, fs_path):
        import mimetypes
        ctype = mimetypes.guess_type(fs_path)[0] or 'application/octet-stream'
        with open(fs_path, 'rb') as f:
            body = f.read()
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        # 配置类 json (DynamicConfig/服列表/资源清单) 禁缓存, 保证改造内容即时生效
        if ctype == 'application/json' or fs_path.endswith(('.json', '.manifest')):
            self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path.split('?')[0] == ERR_PATH:
            ln = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(ln).decode('utf-8', 'replace')
            import sys
            sys.stderr.write('\n===== 页面 JS 错误 =====\n%s\n======================\n' % body)
            self.send_response(204)
            self.end_headers()
            return
        self.send_error(404)

    def _send_html(self, body):
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def _send_json(self, body):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        # 允许跨域, 方便调试
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8000)
    ap.add_argument('--game-port', type=int, default=55010)
    args = ap.parse_args()

    Handler.game_port = args.game_port
    handler = functools.partial(Handler, directory=GAME_ROOT)
    with http.server.ThreadingHTTPServer(('0.0.0.0', args.port), handler) as srv:
        print(f'静态服务器已启动: http://127.0.0.1:{args.port}/index.html')
        print(f'游戏服列表将指向: <访问主机>:{args.game_port}')
        srv.serve_forever()


if __name__ == '__main__':
    main()
