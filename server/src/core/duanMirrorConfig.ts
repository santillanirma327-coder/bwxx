/** Explicit one-off mirror scheduling. Missing configuration never repeats a historical event. */
export interface DuanMirrorEvent {id: string; start: number; end: number}

export function configuredDuanMirrorEvent(file: unknown, environment: string | undefined): DuanMirrorEvent | undefined {
  return parseDuanMirrorEvent(environment === undefined || environment === '' ? file : environment);
}

export function parseDuanMirrorEvent(input: unknown): DuanMirrorEvent | undefined {
  let value = input;
  if (typeof value === 'string') {
    try {value = JSON.parse(value);} catch {throw Error('镜像段位赛排期必须是JSON对象或null');}
  }
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw Error('镜像段位赛排期必须包含id/start/end');
  const event = value as Record<string, unknown>;
  if (Object.keys(event).length !== 3 || typeof event.id !== 'string' || !/^[-a-zA-Z0-9_]{1,80}$/.test(event.id) ||
      typeof event.start !== 'number' || !Number.isSafeInteger(event.start) || event.start < 0 ||
      typeof event.end !== 'number' || !Number.isSafeInteger(event.end) || event.end <= event.start || event.end > 0x7fffffff) {
    throw Error('镜像段位赛排期id或起止秒数无效');
  }
  return {id: event.id, start: event.start, end: event.end};
}
