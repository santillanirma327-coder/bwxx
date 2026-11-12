import type {GameContext} from '../types.ts';
import type {IntroSave} from './newbieActivityState.ts';
import {introActive} from './newbieActivityState.ts';
import {introInt as int,introObject as object} from './newbieActivityRules.ts';
import {assertWelfareState} from './welfareValidation.ts';
/** Real completed clears, actual onEnter dates, and the original supreme card. No role-age login estimate. */
export function introProgress(ctx:GameContext,save:IntroSave):void{
  const p=ctx.session.player!;
  const hangup=p.readValidated<{passCount?:number}>('hangup',raw=>{
    if(raw!==undefined&&(!object(raw)||raw.passCount!==undefined&&!int(raw.passCount)))throw Error('新人活动征战来源异常');
  });p.assertModuleSource('hangup');
  assertWelfareState(ctx);p.assertModuleSource('welfare');
  const cards=p.read<{cards?:{cardId:number;expire:number;buyTimes:number}[]}>('welfare')?.cards??[];
  if(new Set(cards.map(c=>c.cardId)).size!==cards.length)throw Error('新人活动月卡来源重复');
  if(!introActive(save))return;
  const card=cards.find(c=>c.cardId===103002);
  save.tasks[101].progress=Math.max(save.tasks[101].progress,Math.min(75,hangup?.passCount??0));
  save.tasks[102].progress=Math.min(2,save.logins.length);
  // Local eligibility: an actually purchased, currently active original card; no total-charge substitution.
  if(card&&card.buyTimes>0&&card.expire>save.observed&&card.expire<=0x7fffffff)save.tasks[103].progress=1;
}
