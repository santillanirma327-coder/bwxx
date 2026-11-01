/** Allocators must stay above owned instances; field_list IDs are hero fields, not equipment. */
export function highestEquipmentId(roster: any, bag?: any): number {
    let max = 0;
    const take = (entry: any) => { if (entry && Number.isSafeInteger(entry.id) && entry.id > max)
        max = entry.id; };
    if (Array.isArray(bag?.items))
        for (const entry of bag.items)
            take(entry);
    if (Array.isArray(roster?.heroes))
        for (const hero of roster.heroes) {
            if (!hero || typeof hero !== 'object')
                continue;
            for (const [key, list] of Object.entries(hero))
                if (key !== 'field_list' && key.endsWith('_list') && Array.isArray(list))
                    for (const entry of list)
                        take(entry);
        }
    return max;
}
