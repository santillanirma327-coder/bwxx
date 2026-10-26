import {ErrorCode} from '../../core/errorCode.ts';
export class ConsumableError extends Error {
 code:number;
 constructor(message:string,code:number=ErrorCode.BAD_PARAM){super(message);this.code=code;}
}
