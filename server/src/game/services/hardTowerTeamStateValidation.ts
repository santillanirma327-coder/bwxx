function fail():never {throw Error('困难塔布阵存档异常，请联系管理员修复');}

/** Saved identity shape is independent of current ownership and editable team positions. */
export function assertHardTowerTeamSave(raw:unknown,previous?:unknown):void {
  for(const value of [raw,previous]){
    if(value===undefined)continue;
    if(!value||typeof value!=='object'||Array.isArray(value))return fail();
    const emb=(value as {emb?:unknown}).emb;if(emb===undefined)continue;
    if(!emb||typeof emb!=='object'||Array.isArray(emb))return fail();
    const heroes=new Set<number>();
    for(const [type,team] of Object.entries(emb)){
      if((type!=='44'&&type!=='45')||!team||typeof team!=='object'||Array.isArray(team)||Object.keys(team).length>6)return fail();
      for(const [position,id] of Object.entries(team)){
        if(!/^[1-6]$/.test(position)||typeof id!=='number'||!Number.isSafeInteger(id)||id<=0||id>0x7fffffff||heroes.has(id))return fail();
        heroes.add(id);
      }
    }
  }
}
