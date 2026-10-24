# 存档系统: 账号 -> 角色, JSON 落盘
import json
import os
import time

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SAVE_PATH = os.path.join(BASE_DIR, 'data', 'saves.json')


class SaveStore:
    def __init__(self, path=SAVE_PATH):
        self.path = path
        self.data = {'accounts': {}, 'next_rid': 100000}
        self._load()

    def _load(self):
        if os.path.exists(self.path):
            try:
                with open(self.path, encoding='utf-8') as f:
                    self.data = json.load(f)
            except Exception:
                pass

    def save(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        # 轮换备份 (防误写丢档): saves.json.bak1 最新 ... bak5 最旧
        if os.path.exists(self.path):
            for i in range(4, 0, -1):
                older = self.path + f'.bak{i}'
                newer = self.path + f'.bak{i + 1}'
                if os.path.exists(older):
                    os.replace(older, newer)
            import shutil
            shutil.copy2(self.path, self.path + '.bak1')
        tmp = self.path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(self.data, f, ensure_ascii=False, indent=1)
        os.replace(tmp, self.path)

    def get_role(self, account):
        return self.data['accounts'].get(account, {}).get('role')

    def create_role(self, account, name, career, sex):
        rid = self.data['next_rid']
        self.data['next_rid'] += 1
        role = {
            'rid': rid, 'name': name, 'career': career, 'sex': sex,
            'lev': 1, 'vip_lev': 10, 'gold': 0, 'reg_time': int(time.time()),
            # 各系统的存档分片由对应 systems/*.py 惰性填充
        }
        self.data['accounts'].setdefault(account, {})['role'] = role
        self.save()
        return role


    def find_role_by_name(self, name):
        for a in self.data['accounts'].values():
            r = a.get('role')
            if r and r.get('name') == name:
                return r
        return None

    def find_role_by_rid(self, rid):
        for a in self.data['accounts'].values():
            r = a.get('role')
            if r and r.get('rid') == rid:
                return r
        return None

    def all_roles(self):
        return [a['role'] for a in self.data['accounts'].values() if a.get('role')]


store = SaveStore()
