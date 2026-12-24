import type { Shape } from "./schema"
/** Por que Mostrar e Ocultar não valem para o token: ele já é privado por outro motivo. */
export type Exclusion = "pseudo" | "master" | "missing"
type Item = Pick<Shape, "kind" | "layer" | "hidden"> & { missing?: boolean }
/** Regra única do menu e do servidor. `missing`: o personagem, NPC ou imagem do token não existe mais. */
export function exclusion(t: Item, missing = !!t.missing): Exclusion | undefined {
    if (t.kind === "pseudo") return "pseudo"
    if (t.layer === "master") return "master"
    return missing ? "missing" : undefined
}
/** Separa quem muda de visibilidade de quem fica de fora, com o estado atual de cada lado. */
export function visibilityOf<T extends Item>(items: T[]) {
    const eligible = items.filter((t) => !exclusion(t)),
        excluded: Partial<Record<Exclusion, number>> = {}
    for (const t of items) {
        const why = exclusion(t)
        if (why) excluded[why] = (excluded[why] ?? 0) + 1
    }
    return { eligible, excluded, hidden: eligible.filter((t) => t.hidden).length, shown: eligible.filter((t) => !t.hidden).length }
}
const reasons: Record<Exclusion, [string, string]> = {
    pseudo: ["marcador privado", "marcadores privados"],
    master: ["na camada Mestre", "na camada Mestre"],
    missing: ["sem vínculo", "sem vínculo"],
}
/** "1 fica de fora: marcador privado"; `undefined` quando a ação vale para todos. */
export function excludedText(excluded: Partial<Record<Exclusion, number>>) {
    const rows = (Object.keys(reasons) as Exclusion[]).flatMap((why) => (excluded[why] ? [{ why, count: excluded[why] }] : [])),
        total = rows.reduce((sum, { count }) => sum + count, 0)
    if (!total) return undefined
    const list = rows.map(({ why, count }) => (rows.length > 1 ? `${count} ` : "") + reasons[why][count > 1 ? 1 : 0])
    return `${total} ${total > 1 ? "ficam" : "fica"} de fora: ${list.join(", ")}`
}
const states: Record<Exclusion, string> = {
    pseudo: "Marcador privado, só o mestre vê",
    master: "Na camada Mestre, só o mestre vê",
    missing: "Sem vínculo, os jogadores não veem",
}
export const visibilityLabel = (t: Item) => {
    const why = exclusion(t)
    return why ? states[why] : t.hidden ? "Oculto dos jogadores" : "Visível aos jogadores"
}
