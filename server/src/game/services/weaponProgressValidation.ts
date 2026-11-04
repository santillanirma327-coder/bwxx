/** Native weapons read the inventory level, then the legacy type-2 attribute. */
export function assertWeaponInstanceProgress(item: Record<string, unknown>): void {
  const fail = () => { throw Error('神兵等级来源存档异常，请联系管理员修复'); };
  const level = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  if (item.lev !== undefined && !level(item.lev)) fail();
  if (item.exattr === undefined) return;
  if (!Array.isArray(item.exattr)) return fail();
  for (const attr of item.exattr) {
    if (!attr || typeof attr !== 'object' || Array.isArray(attr)) return fail();
    if (Number(attr.type) === 2 && (attr.type !== 2 || !level(attr.value))) fail();
  }
}
