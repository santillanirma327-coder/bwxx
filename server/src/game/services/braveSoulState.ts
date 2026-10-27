import type {GameData} from '../../data/configLoader.ts';
import type {HeroEntity} from '../modules/hero.ts';
/** Native getSoulRealLev: preserve ownership, but inactive / low-star soul strength cannot leak into combat. */
export function braveSoulEffective(data:GameData,hero:HeroEntity):HeroEntity {
 if(hero.brave_soul_status!==1)return hero;
 const info=data.sheet<any>('hero_brave_soul_data','soul_info'),open=data.record<any>('hero_brave_soul_data','soul_data',hero.base_id)?.is_open===1;
 if(['active_star','active_wake_lev','threshold_star','threshold_lev'].some(k=>!Number.isSafeInteger(info[k]?.val)||info[k].val<1)||!Number.isSafeInteger(hero.brave_soul_lev)||hero.brave_soul_lev!<0||hero.brave_soul_lev!>35)return{...hero,brave_soul_status:0};
 if(!open||hero.star<Number(info.active_star?.val)||hero.wake_lev<Number(info.active_wake_lev?.val))return{...hero,brave_soul_status:0};
 if(hero.star<Number(info.threshold_star?.val)&&Number(hero.brave_soul_lev)>Number(info.threshold_lev?.val))return{...hero,brave_soul_lev:Number(info.threshold_lev.val)};
 return hero;
}
