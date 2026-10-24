// Diagnose native HP divergence against the wire frames, without modifying saves.
const fs = require('node:fs');
const path = require('node:path');
const [dir, name = 'death-revival-events', id = '1'] = process.argv.slice(2);
const rec = JSON.parse(fs.readFileSync(path.join(dir, name + '-record.json')));
const trace = JSON.parse(fs.readFileSync(path.join(dir, name + '-trace.json')));
let hp = rec.role_list[0].hero_list.find(h => h.id === +id).hp;
const max = rec.role_list[0].hero_list.find(h => h.id === +id).hp_max;
let shield = 0;
for (const r of rec.round_list) for (const a of [...r.skill_action_list, ...r.buff_action_list].sort((a,b) => a.order-b.order)) {
  const before = hp;
  const relevant = [];
  for (const p of a.skill_play_list ?? a.buff_play_list) {
    const sets = a.skill_play_list ? [[p.self_group, p.self_id, p.self_change_effs], [p.target_group,p.target_id,p.target_change_effs]] : [[p.target_group,p.target_id,p.target_change_effs]];
    for (const [group, target, effects] of sets) if (group === 1 && target === +id) for (const e of effects) {
      if (e.key === 44) shield = Math.max(0, Math.min(max, shield + e.val));
      if ([13,39].includes(e.key)) hp = e.val;
      if ([2,3,5,27,31].includes(e.key)) {
        let delta = e.val;
        if (delta < 0 && e.key !== 31) { const absorbed = Math.min(shield,-delta); shield -= absorbed; delta += absorbed; }
        hp = Math.max(0, Math.min(max, hp + delta));
      }
      relevant.push(e);
    }
  }
  const samples = trace.filter(t => t.round === r.round-1 && t.order === a.order).map(t=>t.actors.find(h=>h.group===1 && h.id===+id)?.hp);
  if (relevant.some(e=>[2,3,5,27,31,13,39,44,14,40].includes(e.key))) console.log(JSON.stringify({round:r.round,order:a.order,before,hp,shield,samples,plays:a.skill_play_list ?? a.buff_play_list}));
}
