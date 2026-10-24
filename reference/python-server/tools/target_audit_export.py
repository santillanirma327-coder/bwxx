"""Export the full roster comparison and browser evidence without UI access."""
import collections
import csv
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from gamedata import gd
from systems import battle
from tests.test_skill_targets import team

OUT = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'tests', 'output', 'CRITICAL-1')


def export():
    rows = []
    for bid, base in gd.table('hero_data')['heroBase'].items():
        for field in ('normal_skill', 'anger_skill'):
            sid = int(base[field])
            skill = gd.table('skill_data')['skillData'][str(sid)]
            actor = battle._make_unit({'id': 1, 'base_id': int(bid)}, 1, 1)
            targets, info = battle._select_targets(actor, team(), sid)
            clause = skill['desc'].split('，', 1)[0]
            wrong = clause not in ('攻击敌方单体', '攻击敌方生命最少的1名单位')
            rows.append({'base_id': int(bid), 'hero': base['name'], 'kind': field,
                         'skill_id': sid, 'skill': skill['name'], 'description': skill['desc'],
                         'scope': info['scope'], 'count': len(targets),
                         'sample_positions': [u['pos'] for u in targets],
                         'old_target': 'enemy minimum-current-HP x1',
                         'target_rule_defect': wrong})
    with open(os.path.join(OUT, 'all-200-skills.json'), 'w', encoding='utf-8') as f:
        json.dump(rows, f, ensure_ascii=False, indent=2)
    with open(os.path.join(OUT, 'all-200-skills.csv'), 'w', encoding='utf-8-sig', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    referenced = {str(r['skill_id']) for r in rows}
    other_skills = [{'skill_id': sid, **skill} for sid, skill in
                    gd.table('skill_data')['skillData'].items() if sid not in referenced]
    with open(os.path.join(OUT, 'other-86-skills.json'), 'w', encoding='utf-8') as f:
        json.dump(other_skills, f, ensure_ascii=False, indent=2)
    wrong = [r for r in rows if r['target_rule_defect']]
    summary = {'hero_count': len(gd.table('hero_data')['heroBase']), 'active_skills': len(rows),
               'primary_target_defects': len(wrong), 'affected_heroes': len({r['base_id'] for r in wrong}),
               'target_types': dict(collections.Counter(r['scope'] for r in rows)),
               'all_skill_entries': len(gd.table('skill_data')['skillData']),
               'manifest_crc': gd.manifest['game/skill_data.json']}
    with open(os.path.join(OUT, 'audit-summary.json'), 'w', encoding='utf-8') as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    with open(os.path.join(OUT, '全武将主目标审计表.md'), 'w', encoding='utf-8') as f:
        f.write('# 全武将主目标审计表\n\n')
        f.write('固定六人测试阵列；随机目标显示一次抽样，执行器使用无放回抽样。\n\n')
        f.write('| 武将 | 技能ID | 类型 | 游戏目标描述 | 修复后示例站位 | 旧规则存在缺陷 |\n')
        f.write('|---|---|---|---|---|---|\n')
        for r in rows:
            clause = r['description'].split('，', 1)[0]
            f.write(f"| {r['hero']} | {r['skill_id']} | {'普攻' if r['kind'] == 'normal_skill' else '怒气技'} | {clause} | {r['sample_positions']} | {'是' if r['target_rule_defect'] else '否'} |\n")
    browser_rows = []
    for filename in sorted(os.listdir(OUT)):
        if not filename.endswith('-R14002.json'):
            continue
        with open(os.path.join(OUT, filename), encoding='utf-8') as f:
            record = json.load(f)
        heroes = {(r['group'], h['id']): h for r in record['role_list'] for h in r['hero_list']}
        for rnd in record['round_list']:
            for action in rnd['skill_action_list']:
                plays = action['skill_play_list']
                if not plays or plays[0]['self_group'] != 1:
                    continue
                source = heroes[(1, plays[0]['self_id'])]
                browser_rows.append({'scene': filename, 'hero': source['name'],
                                     'skill_id': plays[0]['skill_id'],
                                     'targets': [{'group': p['target_group'],
                                                  'pos': heroes[(p['target_group'], p['target_id'])]['pos'],
                                                  'sub_order': p['sub_order'],
                                                  'effects': p['target_change_effs']} for p in plays]})
    with open(os.path.join(OUT, 'browser-targets.json'), 'w', encoding='utf-8') as f:
        json.dump(browser_rows, f, ensure_ascii=False, indent=2)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print('Browser records:', len(browser_rows))


if __name__ == '__main__':
    export()
