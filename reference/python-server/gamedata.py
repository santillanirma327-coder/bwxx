# 游戏配置表加载器
# 客户端 resource/1_01.92_version.json 是 逻辑名->CRC 映射:
#   'game/xxx.json' -> crc -> 实体文件 resource/config/<crc>.json (部分在 resource/assets/)
# 用法: gd.table('hero_data') 返回解析后的 dict
import glob
import json
import os

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RESOURCE_ROOT = os.path.normpath(os.path.join(
    BASE_DIR, '..', '霸王雄心_1.01.92', 'assets', 'game', 'resource'))


class GameData:
    def __init__(self, root=RESOURCE_ROOT):
        self.root = root
        self._manifest = None
        self._cache = {}

    @property
    def manifest(self):
        if self._manifest is None:
            hits = glob.glob(os.path.join(self.root, '*_version.json'))
            with open(hits[0], encoding='utf-8') as f:
                self._manifest = json.load(f)
        return self._manifest

    def table(self, name):
        """按逻辑名取配置表, 如 'hero_data' / 'game/hero_data.json'。"""
        if name in self._cache:
            return self._cache[name]
        key = name if '/' in name else f'game/{name}.json'
        crc = self.manifest.get(key)
        if crc is None:
            raise KeyError(f'配置表不存在: {key}')
        for sub in ('config', 'assets'):
            path = os.path.join(self.root, sub, f'{crc}.json')
            if os.path.exists(path):
                with open(path, encoding='utf-8') as f:
                    data = json.load(f)
                self._cache[name] = data
                return data
        raise FileNotFoundError(f'{key} -> {crc} 实体文件缺失')

    def table_names(self):
        return [k[5:-5] for k in self.manifest if k.startswith('game/')]


gd = GameData()
