/** Detached module reads for derived-attribute previews. No save, dirty marker or side effect reaches the real player. */
import type {Player} from '../player.ts';
export function previewPlayer(player:Player,overrides:Record<string,unknown>={}):Player {
 const values=new Map<string,unknown>(Object.entries(structuredClone(overrides))),view=Object.create(player);
 const read=(key:string)=>{if(!values.has(key))values.set(key,structuredClone(player.read(key)));return values.get(key);};
 Object.defineProperty(view,'row',{value:structuredClone(player.row)});
 view.read=read;view.peek=read;view.get=(key:string,factory:()=>unknown)=>{const value=read(key);if(value!==undefined)return value;const fresh=factory();values.set(key,fresh);return fresh;};
 view.set=(key:string,value:unknown)=>values.set(key,structuredClone(value));view.markDirty=()=>{};
 view.afterCommit=()=>{};view.flush=()=>{throw Error('Attribute previews cannot save');};view.commitMutation=()=>{throw Error('Attribute previews cannot transact');};
 return view;
}
