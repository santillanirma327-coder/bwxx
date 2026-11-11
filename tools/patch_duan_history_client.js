// Preserve the original match_type and update the otherwise static combat-log label.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const changes=[
 ['a.logId=o.id,a.time=o.time;', 'a.logId=o.id,a.match_type=o.match_type,a.time=o.time;'],
 ['e.prototype.dataChanged=function(){if(this.data){var t=this.data;this.cp13.text=t.name1', 'e.prototype.updateMatchType=function(t){for(var e=0;e<this.numChildren;e++){var i=this.getChildAt(e);i instanceof eui.Label&&116==i.y&&(i.text=2==t?"王者赛":"常规赛")}},e.prototype.dataChanged=function(){if(this.data){var t=this.data;this.updateMatchType(t.match_type),this.cp13.text=t.name1']
];
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let source=fs.readFileSync(file,'utf8'),next=source;
 for(const [before,after]of changes){if(next.includes(after))continue;assert.equal(next.split(before).length-1,1,'exactly one original ranked history patch location');next=next.replace(before,after);}
 if(next!==source)fs.writeFileSync(file,next);console.log((next===source?'Unchanged: ':'Patched: ')+rel);
}
