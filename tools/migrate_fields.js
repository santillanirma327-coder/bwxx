#!/usr/bin/env node
/**
 * 一次性迁移：给存量存档补齐新加字段。
 *   - 武将 `eqm_list[].exattr` -> []
 *   - 擂台 `logs[].s_looks / t_looks` -> []
 *
 * 注意：服务端**正在运行**时会持有数据库；这个脚本请先停服务端再跑。
 * 更稳的做法是服务端 `onEnter` 里的懒迁移（见 modules 里的 migrateSaveFields）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const { DatabaseSync } = require('node:sqlite');

const dbFile = path.join(root, 'server/data/save/game.db');
const db = new DatabaseSync(dbFile);
const rows = db.prepare('select rid, module, data from role_module').all();
let touched = 0;
let fields = 0;

for (const r of rows) {
  let d;
  try {
    d = JSON.parse(r.data);
  } catch {
    continue;
  }
  let changed = false;

  if (r.module === 'hero' && Array.isArray(d.heroes)) {
    for (const h of d.heroes) {
      if (!Array.isArray(h.eqm_list)) continue;
      for (const e of h.eqm_list) {
        if (e && e.exattr === undefined) {
          e.exattr = [];
          fields++;
          changed = true;
        }
      }
    }
  }

  if (r.module === 'arena' && Array.isArray(d.logs)) {
    for (const l of d.logs) {
      if (l && l.s_looks === undefined) {
        l.s_looks = [];
        l.t_looks = [];
        fields += 2;
        changed = true;
      }
    }
  }

  if (changed) {
    db.prepare('update role_module set data=? where rid=? and module=?').run(JSON.stringify(d), r.rid, r.module);
    touched++;
  }
}
console.log(`迁移完成：涉及 ${touched} 条模块存档，补齐 ${fields} 个字段`);
db.close();
void fs;
