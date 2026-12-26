import { nameKey } from "../journal/aliases"
import { keepClauses } from "../structure/merge"
import { aliveIn, placeBlock } from "./arrange"
import { isTextBlock, type PrepBlockKind, type PrepRewrite } from "./constants"
import type { PrepContent } from "./schema"
import { sameRef, type BlockDraft, type PrepBlock, type PrepSuggestion } from "./types"

/**
 * O que acontece com cada bloco quando a sessão, ou uma cena dela, é preparada de novo (DND-130): o intocado é trocado, o que o
 * mestre escreveu ganha uma sugestão ao lado, o bloqueado não muda e o removido não volta. Módulo puro.
 */

/** Um só por lugar; os demais são reconhecidos pelo código da IA, pelo registro ou pelo nome. */
const SINGLE: ReadonlySet<PrepBlockKind> = new Set(["recap", "resume", "opening", "aloud", "development", "notes", "pace"])
/** Aparecem uma vez na sessão, mesmo que o mestre os leve para outra cena. Um NPC pode estar em várias. */
const UNIQUE: ReadonlySet<PrepBlockKind> = new Set(["clue", "encounter", "reward"])

const refOf = (content: PrepContent) => ("ref" in content ? content.ref : null)
const alike = (a: PrepContent, b: PrepContent) => {
    const [x, y] = [refOf(a), refOf(b)]
    if (x && y) return sameRef(x, y)
    return Boolean(a.title && b.title) && nameKey(a.title) === nameKey(b.title)
}

/** Qual bloco cada rascunho atualiza. */
export function matchBlocks(blocks: readonly PrepBlock[], drafts: readonly BlockDraft[]): (PrepBlock | null)[] {
    const free = new Map(blocks.map((block) => [block.id, block]))
    const take = (block: PrepBlock | undefined) => {
        if (block) free.delete(block.id)
        return block ?? null
    }
    // Primeiro todos os códigos: um nome parecido não pode tomar o bloco que outro rascunho cita.
    const claimed = drafts.map((draft) => {
        const block = draft.is ? free.get(draft.is) : undefined
        return take(block?.content.kind === draft.content.kind ? block : undefined)
    })
    return drafts.map((draft, i) => {
        if (claimed[i]) return claimed[i]
        const { kind } = draft.content
        const peers = [...free.values()].filter((block) => block.content.kind === kind)
        const here = peers.filter((block) => block.sceneId === draft.sceneId)
        if (SINGLE.has(kind)) return take(here[0])
        const near = here.filter((block) => alike(block.content, draft.content))
        const found = near.length || !UNIQUE.has(kind) ? near : peers.filter((block) => alike(block.content, draft.content))
        return take(found.length === 1 ? found[0] : undefined)
    })
}

/** As linhas de mesmo texto ou nome mantêm o id: só o que mudou de fato é novidade. */
export function keepRows<T extends PrepContent>(before: PrepContent, after: T): T {
    if (before.kind !== after.kind) return after
    const named = <R extends { id: string; name: string }>(old: readonly R[], next: readonly R[]) => {
        const kept = keepClauses(old.map((row) => ({ id: row.id, text: row.name })), next.map((row) => ({ id: row.id, text: row.name })))
        return next.map((row, i) => ({ ...row, id: kept[i]!.id }))
    }
    if (before.kind === "clue" && after.kind === "clue") return { ...after, ways: keepClauses(before.ways, after.ways) }
    if (before.kind === "encounter" && after.kind === "encounter") return { ...after, participants: named(before.participants, after.participants), checks: keepClauses(before.checks, after.checks) }
    if (before.kind === "reward" && after.kind === "reward") {
        const items = named(before.items, after.items)
        // A IA não conhece os documentos do diário: a linha mantida continua com o seu. Com homônimos no trecho, não dá para saber qual é.
        const only = (rows: readonly { name: string }[], name: string) => rows.filter((row) => nameKey(row.name) === nameKey(name)).length === 1
        const refOfRow = (row: (typeof items)[number]) => (only(before.items, row.name) && only(items, row.name) ? before.items.find((old) => old.id === row.id && old.type === "document")?.ref : null) ?? null
        return { ...after, items: items.map((row) => (row.type === "document" && !row.ref ? { ...row, ref: refOfRow(row) } : row)) }
    }
    return after
}

/** Compara pelo valor: a ordem das chaves muda ao passar pelo banco. */
function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical)
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => [key, canonical(item)]))
    return value
}
export const sameContent = (a: PrepContent, b: PrepContent) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

export const suggested = (block: PrepBlock, draft: Pick<BlockDraft, "content" | "trace" | "alerts">, reason: PrepSuggestion["reason"]): PrepBlock => {
    const content = keepRows(block.content, draft.content)
    return sameContent(block.content, content) ? block : { ...block, suggestion: { content, trace: draft.trace, alerts: draft.alerts, reason } }
}

export function mergeBlock(block: PrepBlock, draft: BlockDraft, reason: PrepSuggestion["reason"] = "update"): PrepBlock {
    if (block.locked || block.removed) return block
    if (block.edited) return suggested(block, draft, reason)
    return { ...block, content: keepRows(block.content, draft.content), trace: draft.trace, alerts: draft.alerts, suggestion: null }
}

/**
 * Os blocos depois de uma rodada. `known`: os que existiam quando ela começou; o que o mestre criou ou mudou de lá para cá está em
 * `edited` e fica. A ordem dos que já existiam é a que ele deixou; os novos entram depois do vizinho que a IA pôs antes deles.
 */
export function mergeBlocks(blocks: readonly PrepBlock[], drafts: readonly BlockDraft[], create: () => string, sessionId: string): PrepBlock[] {
    const matches = matchBlocks(blocks, drafts)
    const seen = new Set(matches.flatMap((block) => (block ? [block.id] : [])))
    const kept = blocks.filter((block) => seen.has(block.id) || block.edited || block.locked || block.removed)
    const updates = new Map(matches.flatMap((block, i) => (block ? [[block.id, mergeBlock(block, drafts[i]!)] as const] : [])))
    const places = new Map<string | null, PrepBlock[]>()
    for (const block of [...kept].sort((a, b) => a.order - b.order)) places.set(block.sceneId, [...(places.get(block.sceneId) ?? []), updates.get(block.id) ?? block])
    const last = new Map<string | null, string>()
    drafts.forEach((draft, i) => {
        const match = matches[i]
        if (match) {
            last.set(match.sceneId, match.id)
            return
        }
        const list = places.get(draft.sceneId) ?? []
        const previous = last.get(draft.sceneId)
        const added = newBlock(draft, create(), sessionId, draft.sceneId)
        list.splice(previous ? list.findIndex((block) => block.id === previous) + 1 : list.length, 0, added)
        places.set(draft.sceneId, list)
        last.set(draft.sceneId, added.id)
    })
    return [...places.values()].flatMap((list) => list.map((block, order) => ({ ...block, order })))
}

type Piece = Pick<BlockDraft, "content" | "trace" | "alerts">
const pieceOf = ({ content, trace, alerts }: Piece): Piece => ({ content, trace, alerts })
const newBlock = ({ content, trace, alerts }: Piece, id: string, sessionId: string | null, sceneId: string | null): PrepBlock => ({ id, sessionId, sceneId, order: 0, content, trace, alerts, edited: false, locked: false, removed: false, suggestion: null, revision: 1 })

/** O trecho trocado e, logo depois dele, o que não coube. */
function withRest(blocks: readonly PrepBlock[], block: PrepBlock, rest: readonly Piece[], create: () => string): PrepBlock[] {
    const next = blocks.map((row) => (row.id === block.id ? block : row))
    const at = aliveIn(next, block.sceneId).findIndex((row) => row.id === block.id)
    return rest.reduce((list, piece, i) => placeBlock(list, { ...newBlock(piece, create(), block.sessionId, block.sceneId), ...(block.home ? { home: block.home } : {}) }, block.sceneId, at + 1 + i), next)
}

/** O mestre respondeu à dúvida sobre a cena: a do trecho e a da sugestão que já esperava por ele acabam. A de uma sugestão futura é outra. */
export function settledPlace(block: PrepBlock): PrepBlock {
    const sure = <T extends Pick<BlockDraft, "alerts">>(row: T): T => ({ ...row, alerts: row.alerts.filter((alert) => alert !== "scene") })
    const { suggestion } = block
    return { ...sure(block), suggestion: suggestion && { ...sure(suggestion), ...(suggestion.more ? { more: suggestion.more.map(sure) } : {}) } }
}

/** Refazer um trecho só. O que passa do espaço dele continua em outros; no texto do mestre, tudo espera a decisão dele. */
export function rewriteBlock(blocks: readonly PrepBlock[], id: string, drafts: readonly BlockDraft[], mode: PrepRewrite, create: () => string): PrepBlock[] {
    const block = blocks.find((row) => row.id === id)
    // Refazer não escolhe a cena pelo mestre: a dúvida que o trecho ainda tem continua, também no que não coube nele.
    const [first, ...rest] = block?.alerts.includes("scene") ? drafts.map((draft): BlockDraft => ({ ...draft, alerts: [...draft.alerts, "scene"] })) : drafts
    if (!block || !first || block.locked || block.removed) return [...blocks]
    if (mode !== "alternative" && !block.edited) return withRest(blocks, mergeBlock(block, first, mode), rest, create)
    const next = suggested(block, first, mode)
    const more = rest.map(pieceOf)
    return blocks.map((row) => (row !== block ? row : !more.length ? next : { ...block, suggestion: { ...pieceOf(first), content: keepRows(block.content, first.content), reason: mode, more } }))
}

/** O mestre fica com a versão sugerida, inteira, com os avisos dela: aceitar o texto não escolhe a cena de uma pista (`settledPlace`). */
export function acceptSuggestion(blocks: readonly PrepBlock[], block: PrepBlock, { content, trace, alerts, more = [] }: PrepSuggestion, create: () => string): PrepBlock[] {
    return withRest(blocks, { ...block, content, trace, alerts, suggestion: null }, more, create)
}

/** Aprofundar acrescenta: o texto do mestre continua inteiro, e o novo vem depois. Nulo: os dois não cabem num trecho só. */
export function deepened(before: PrepContent, after: PrepContent, max: number): PrepContent | null {
    if (!isTextBlock(before.kind) || !("text" in before) || !("text" in after)) return after
    if (after.text.includes(before.text.trim()) || !before.text.trim()) return { ...before, text: after.text }
    const text = `${before.text.trimEnd()}\n\n${after.text}`
    return text.length > max ? null : { ...before, text }
}
