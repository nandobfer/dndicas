import { isSheet, STRUCTURE_KINDS } from "./constants"
import { effective, emptyContent, type StructureItem } from "./types"

/** O que entra junto numa aprovação e o que ela não consegue levar (DND-128). A tela mostra; o servidor recalcula. Módulo puro. */

export interface ApprovalPreview {
    /** Tudo o que será aplicado, na ordem em que precisa existir: fichas, história, arcos, capítulos e marcos. */
    ids: string[]
    /** Entraram porque algum dos escolhidos depende deles. */
    added: string[]
    /** Ficam de fora: eles, ou algo de que dependem, têm mais de um registro possível. */
    blocked: { id: string; by: string }[]
}

/**
 * Itens sem os quais este perde o sentido. Relações, alternativas e links no texto não contam: puxariam o elenco inteiro, e
 * ficam como texto até o outro lado existir. Num item já aprovado, só conta o que a atualização sugerida traz.
 */
export function needsOf(item: StructureItem): string[] {
    const { parent, arcs, involved, requires, location } = item.status === "approved" ? { ...emptyContent(""), ...item.update } : effective(item)
    return [...new Set([...(parent ? [parent] : []), ...arcs, ...requires, ...involved, ...(location ? [location] : [])])].filter((id) => id !== item.id)
}

const RANK = new Map<string, number>([...STRUCTURE_KINDS].sort((a, b) => Number(isSheet(b)) - Number(isSheet(a))).map((kind, i) => [kind, i]))

export function previewApproval(ids: readonly string[], items: readonly StructureItem[]): ApprovalPreview {
    const byId = new Map(items.map((item) => [item.id, item]))
    const open = (id: string) => {
        const item = byId.get(id)
        // Aprovado já existe; rejeitado sai da referência; o que não está na proposta é registro da campanha.
        return item?.status === "pending" ? item : null
    }
    const updates = (id: string) => byId.get(id)?.status === "approved" && Boolean(byId.get(id)!.update)
    const chosen = new Set(ids.filter((id) => open(id) || updates(id)))
    const all = new Set(chosen)
    for (const id of all) for (const need of needsOf(byId.get(id)!)) if (open(need)) all.add(need)

    const blockers = new Map<string, string>()
    for (const id of all) {
        const item = byId.get(id)!
        if (isSheet(item.kind) && item.status === "pending" && item.target === null) blockers.set(id, id)
    }
    // Até estabilizar: marcos podem depender uns dos outros em cadeia, até em círculo.
    for (let grew = true; grew; ) {
        grew = false
        for (const id of all) {
            const by = blockers.has(id) ? undefined : needsOf(byId.get(id)!).find((need) => blockers.has(need))
            if (!by) continue
            blockers.set(id, blockers.get(by)!)
            grew = true
        }
    }
    // Dependência que só servia a um bloqueado também fica para depois.
    const kept = new Set([...chosen].filter((id) => !blockers.has(id)))
    for (const id of kept) for (const need of needsOf(byId.get(id)!)) if (all.has(need)) kept.add(need)
    const order = (id: string) => RANK.get(byId.get(id)!.kind)!
    return {
        ids: [...kept].sort((a, b) => order(a) - order(b) || effective(byId.get(a)!).order - effective(byId.get(b)!).order),
        added: [...kept].filter((id) => !chosen.has(id)),
        blocked: [...chosen].flatMap((id) => (blockers.has(id) ? [{ id, by: blockers.get(id)! }] : [])),
    }
}

/** Tudo o que uma aprovação aplica: os itens novos com o que precisam e as atualizações dos já aprovados. É a lista que a tela confirma. */
export function approvalList(ids: readonly string[], items: readonly StructureItem[]): string[] {
    return previewApproval(ids, items).ids
}

/** Cor própria de cada arco, espaçada pelo ângulo de ouro para que vizinhos nunca se pareçam. */
export function arcColor(index: number) {
    const hue = (index * 137.508) % 360
    const channel = (n: number) => {
        const k = (n + hue / 30) % 12
        return Math.round(255 * (0.62 - 0.27 * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
            .toString(16)
            .padStart(2, "0")
    }
    return `#${channel(0)}${channel(8)}${channel(4)}`
}
