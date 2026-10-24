# 协议处理器注册表 + 自动导入 systems/ 下所有模块
#
# 新增系统模块约定 (systems/xxx.py):
#   from systems import handle
#
#   @handle(14101)            # S14101 的处理器
#   async def hangup_base(s, d):
#       # s: Session (s.send(cmd, data) / s.role / s.account / s.save_role())
#       # d: 解码后的请求 dict
#       await s.send(14101, {...})
#
# 未注册的协议由 main.py 的自动空响应器兜底 (code/res=1, 其余零值)。
import importlib
import os
import pkgutil

HANDLERS = {}


def handle(cmd):
    def deco(fn):
        HANDLERS[cmd] = fn
        return fn
    return deco


def load_all():
    pkg_dir = os.path.dirname(os.path.abspath(__file__))
    for mod in pkgutil.iter_modules([pkg_dir]):
        if mod.name.startswith('_'):
            continue
        importlib.import_module(f'systems.{mod.name}')
