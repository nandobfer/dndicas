import { isOpen } from "./constants"
import { itemTarget, targetItem } from "./identity"
import { effective, historySourceKey, sourceId, type HistoryContent, type HistoryDraft, type HistoryItem } from "./types"

/**
 * Nova rodada sobre a mesma proposta (DND-145): o que o mestre decidiu não volta como novidade, e nada é duplicado. Um item é o
 * mesmo quando cita os mesmos trechos ou fala do mesmo registro. Módulo puro.
 */
const keysOf = (sources: HistoryItem["sources"]) => new Set(sources.map(historySourceKey))
const sameKeys = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((key) => b.has(key))

/** Item que cada rascunho atualiza: a mesma identidade primeiro, depois o que divide mais trechos com ele. */
function matchDrafts(stored: readonly HistoryItem[], drafts: readonly HistoryDraft[]): Map<HistoryDraft, HistoryItem> {
    const pairs = new Map<HistoryDraft, HistoryItem>()
    const free = new Set(stored)
    const take = (draft: HistoryDraft, item: HistoryItem | undefined) => {
        if (!item) return
        pairs.set(draft, item)
        free.delete(item)
    }
    const played = (item: HistoryItem) => item.applied?.play?.id ?? item.machine.play
    for (const draft of drafts) if (draft.kind === "session" && draft.machine.play) take(draft, [...free].find((item) => item.kind === "session" && played(item) === draft.machine.play))
    for (const draft of drafts) if (!pairs.has(draft)) take(draft, [...free].find((item) => item.kind === draft.kind && item.fingerprint === draft.fingerprint))
    const cited = new Map(stored.map((item) => [item, keysOf(item.sources)]))
    const shared = drafts
        // O nome é a identidade de quem é quem: dois nomes podem vir da mesma frase.
        .filter((draft) => !pairs.has(draft) && (draft.kind === "event" || draft.kind === "session" || draft.kind === "contradiction"))
        .flatMap((draft) => {
            const keys = keysOf(draft.sources)
            return [...free].filter((item) => item.kind === draft.kind).map((item) => ({ draft, item, count: [...cited.get(item)!].filter((key) => keys.has(key)).length }))
        })
        .filter((row) => row.count > 0)
        .sort((a, b) => b.count - a.count)
    for (const { draft, item } of shared) if (!pairs.has(draft) && free.has(item)) take(draft, item)
    // Nenhum trecho em comum, mas é o mesmo documento falando da mesma entrada: o texto da fonte mudou.
    const documents = (sources: HistoryItem["sources"]) => new Set(sources.map((source) => `${source.kind}:${sourceId(source)}`))
    for (const draft of drafts) {
        if (pairs.has(draft) || draft.kind !== "event" || !draft.target?.startsWith("entry:")) continue
        const from = documents(draft.sources)
        take(draft, [...free].find((item) => item.kind === "event" && item.applied?.entry && `entry:${item.applied.entry.id}` === draft.target && [...documents(item.sources)].some((id) => from.has(id))))
    }
    return pairs
}

const remap = (content: HistoryContent, idOf: (key: string) => string | null): HistoryContent => ({
    ...content,
    session: content.session && idOf(content.session),
    involved: content.involved.flatMap((key) => idOf(key) ?? []),
    sides: content.sides && [
        { ...content.sides[0], item: content.sides[0].item && idOf(content.sides[0].item) },
        { ...content.sides[1], item: content.sides[1].item && idOf(content.sides[1].item) },
    ],
})

/** A sessão que o mestre escolheu saiu da proposta: a das fontes é só sugestão, e o item espera ele escolher de novo. */
function cleanEdit({ edit, alerts }: HistoryItem, alive: (id: string) => boolean): Partial<HistoryItem> {
    if (!edit) return {}
    const { session, ...rest } = edit
    const lost = Boolean(session && !alive(session))
    if (!lost && (edit.involved ?? []).every(alive)) return {}
    const next = { ...(lost ? rest : edit), ...(edit.involved ? { involved: edit.involved.filter(alive) } : {}) }
    return { edit: Object.keys(next).length ? next : null, ...(lost && !alerts.includes("lost-session") ? { alerts: [...alerts, "lost-session"] } : {}) }
}

export interface Merged {
    items: HistoryItem[]
    removed: string[]
}
/** `kinds`: o que esta rodada refez; os outros tipos ficam como estão. `lost`: itens que dependiam de uma nota indisponível e só ficam se as fontes de agora os contarem. */
export function mergeHistory(stored: readonly HistoryItem[], drafts: readonly HistoryDraft[], newId: () => string, kinds?: ReadonlySet<HistoryItem["kind"]>, lost: ReadonlySet<string> = new Set()): Merged {
    const scope = kinds ? stored.filter((item) => kinds.has(item.kind)) : stored
    const pairs = matchDrafts(scope, drafts)
    const ids = new Map(drafts.map((draft) => [draft.key, pairs.get(draft)?.id ?? newId()]))
    const live = new Set(stored.map((item) => item.id))
    const idOf = (key: string) => ids.get(key) ?? (live.has(key) ? key : null)
    const targetOf = (target: string) => {
        const key = targetItem(target)
        const id = key && idOf(key)
        return key ? (id ? itemTarget(id) : null) : target
    }
    const matched = new Set([...pairs.values()].map((item) => item.id))
    const items = drafts.map((draft): HistoryItem => {
        const machine = remap(draft.machine, idOf)
        const options = draft.options.flatMap((option) => targetOf(option) ?? [])
        const proposal = { kind: draft.kind, fingerprint: draft.fingerprint, certainty: draft.certainty, machine, sources: draft.sources, options, alerts: draft.alerts }
        const item = pairs.get(draft)
        if (!item) return { id: ids.get(draft.key)!, ...proposal, status: draft.known ? "known" : "pending", edit: null, target: draft.target && targetOf(draft.target), chosen: false, choice: null, update: null, applied: null, revision: 1 }
        if (item.status === "rejected") return item
        if (item.status === "approved") {
            // Só outra fonte ou outro trecho é novidade: a mesma fonte contada com outras palavras não é.
            const fresh = !draft.known && item.kind !== "point" && item.kind !== "next" && !sameKeys(keysOf(item.sources), keysOf(draft.sources))
            // Fontes que não decidem a sessão não desfazem a que o mestre aprovou.
            const settled = draft.alerts.includes("session") && machine.session === null ? { ...machine, session: effective(item).session } : machine
            return fresh ? { ...item, update: { machine: settled, sources: draft.sources }, revision: item.revision + 1 } : item
        }
        // Continua aberto: a proposta é a nova, e o que o mestre escreveu ou escolheu fica por cima.
        // A escolha que se perdeu numa rodada anterior continua pedida até ele responder.
        const alerts = item.alerts.includes("lost-session") && item.edit?.session === undefined ? [...draft.alerts, "lost-session" as const] : draft.alerts
        return { ...item, ...proposal, alerts, status: draft.known ? "known" : item.status === "known" ? "pending" : item.status, target: item.chosen ? item.target : draft.target && targetOf(draft.target), revision: item.revision + 1 }
    })
    const removed: string[] = []
    const kept = stored.flatMap((item): HistoryItem[] => {
        if (matched.has(item.id)) return []
        if (!scope.includes(item) || !(isOpen(item.status) || item.status === "known")) return [item]
        // A sessão que ele escolheu e saiu também é uma decisão: sem o item, a pergunta se perderia.
        if (!lost.has(item.id) && (item.edit || item.chosen || item.choice || item.status === "later" || item.alerts.includes("lost-session"))) return [item.alerts.includes("gone") ? item : { ...item, alerts: [...item.alerts, "gone"], revision: item.revision + 1 }]
        removed.push(item.id)
        return []
    })
    const gone = new Set(removed)
    const alive = (id: string) => !gone.has(id)
    // O que saiu da proposta não pode continuar citado por quem ficou.
    return {
        removed,
        items: [...items, ...kept].map((item) => {
            const { session, involved } = item.machine
            const pointed = targetItem(item.target)
            const clean = { ...item.machine, session: session && alive(session) ? session : null, involved: involved.filter(alive) }
            const change: Partial<HistoryItem> = { ...cleanEdit(item, alive), ...(session === clean.session && involved.length === clean.involved.length ? {} : { machine: clean }), ...(pointed && !alive(pointed) ? { target: null, chosen: false } : {}) }
            // Mudou o que a aprovação gravaria: a revisão que o mestre viu não vale mais.
            return Object.keys(change).length ? { ...item, ...change, revision: item.revision + 1 } : item
        }),
    }
}
