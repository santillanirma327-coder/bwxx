# 在线会话注册表: rid -> Session (供跨玩家推送: 聊天广播/好友在线状态/军团通知)
ONLINE = {}


def register(rid, session):
    ONLINE[rid] = session


def unregister(rid, session):
    if ONLINE.get(rid) is session:
        del ONLINE[rid]


def get(rid):
    return ONLINE.get(rid)


def is_online(rid):
    return rid in ONLINE


def online_rids():
    return list(ONLINE)


async def push(rid, cmd, data):
    s = ONLINE.get(rid)
    if s:
        await s.send(cmd, data)
        return True
    return False


async def broadcast(cmd, data, exclude_rid=None):
    for rid, s in list(ONLINE.items()):
        if rid != exclude_rid:
            await s.send(cmd, data)
