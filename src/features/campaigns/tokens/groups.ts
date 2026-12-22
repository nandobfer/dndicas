/** Grupo de tokens: membros da mesma cena com o mesmo `groupId`. Um `groupId` sem par é ignorado. */
export type Member = { id: string; groupId?: string }
export const GROUP_LIMIT = 100

/** Todos os membros do grupo do token, inclusive ele; vazio quando não há grupo. */
export function membersOf<T extends Member>(items: Iterable<T>, t: Member) {
    const found = t.groupId ? [...items].filter((i) => i.groupId === t.groupId) : []
    return found.length > 1 ? found : []
}
/** Tokens escolhidos mais os demais membros dos grupos deles, sem repetição. */
export function joined<T extends Member>(items: Iterable<T>, picked: T[]) {
    const all = [...items]
    return [...new Map([...picked, ...picked.flatMap((t) => membersOf(all, t))].map((t) => [t.id, t])).values()]
}
/**
 * Um token por grupo, na ordem recebida: o primeiro da lista (o arrastado) sempre conduz o próprio grupo;
 * nos demais, tem preferência o primeiro que `movable` aceita, porque um membro travado só acompanha.
 */
export function leaders<T extends Member>(picked: T[], movable: (t: T) => boolean = () => true) {
    const chosen: T[] = []
    for (const t of picked) {
        const i = t.groupId ? chosen.findIndex((c) => c.groupId === t.groupId) : -1
        if (i < 0) chosen.push(t)
        else if (i > 0 && !movable(chosen[i]) && movable(t)) chosen[i] = t
    }
    return chosen
}
/** Membros que acompanham os tokens pegos. */
export function followers<T extends Member>(items: Iterable<T>, picked: Member[]) {
    const ids = new Set(picked.map((t) => t.id)),
        groups = new Set(picked.flatMap((t) => t.groupId ?? []))
    return groups.size ? [...items].filter((t) => t.groupId && groups.has(t.groupId) && !ids.has(t.id)) : []
}
/** Há o que agrupar: dois ou mais tokens que ainda não estão todos no mesmo grupo. */
export function canGroup(picked: Member[]) {
    return picked.length > 1 && !(picked[0].groupId && picked.every((t) => t.groupId === picked[0].groupId))
}
/** Só mostra o grupo quando dois ou mais membros estão na lista: um membro sozinho não revela que há outro oculto. */
export function shareGroups<T extends Member>(views: T[]) {
    const count = new Map<string, number>()
    for (const { groupId } of views) if (groupId) count.set(groupId, (count.get(groupId) ?? 0) + 1)
    return views.map((t) => (t.groupId && count.get(t.groupId) === 1 ? withoutGroup(t) : t))
}
export function withoutGroup<T extends Member>(t: T): T {
    const next = { ...t }
    delete next.groupId
    return next
}
