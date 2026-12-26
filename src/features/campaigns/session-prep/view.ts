import { nameKey } from "../journal/aliases"
import { START_BLOCKS, type PrepAlert } from "./constants"
import type { PrepBlockDto, PrepRunDto, SessionPrepDto } from "./dto"
import type { PrepContent, PrepRef, RecordsInput } from "./schema"
import { fieldsOf, fieldValue, type PrepTrace } from "./types"

/** Como o roteiro é mostrado (DND-130): agrupamento, avisos e o que falta. Módulo puro, sem React. */

export const PREP_ALERT_TEXT: Record<PrepAlert, string> = {
    reference: "A IA citou algo que não existe na campanha nem nas fontes. A citação foi tirada: confira o texto.",
    ambiguous: "Há mais de um registro com este nome. Escolha de quem se trata.",
    single: "Só um caminho leva a esta pista importante. Se o grupo não passar por ele, perde a informação.",
    scene: "A IA ligou esta pista a uma cena pelo nome, e há mais de uma com ele. Confira se ela está na cena certa ou leve-a para a outra.",
}

export const blocksIn = (blocks: readonly PrepBlockDto[], sceneId: string | null) => blocks.filter((block) => block.sceneId === sceneId).sort((a, b) => a.order - b.order)

/** O que é da sessão, antes e depois das cenas. */
export function sessionEnds(blocks: readonly PrepBlockDto[]) {
    const own = blocksIn(blocks, null)
    return { start: own.filter((block) => START_BLOCKS.has(block.content.kind)), end: own.filter((block) => !START_BLOCKS.has(block.content.kind)) }
}

/** Posição no lugar inteiro (`all`) de quem foi solto na posição `to` do grupo que se vê (`shown`). */
export function indexInPlace(all: readonly string[], shown: readonly string[], id: string, to: number): number {
    const others = all.filter((other) => other !== id)
    const group = shown.filter((other) => other !== id)
    const next = group[to]
    if (next) return others.indexOf(next)
    const last = group.at(-1)
    return last ? others.indexOf(last) + 1 : others.length
}

/** Em que pé está a preparação de uma sessão, para a tela. O roteiro feito só pelo mestre não tem aviso. */
export const prepNotice = (run: Pick<PrepRunDto, "state" | "manual"> | null): "running" | "stopped" | "ready" | null => (!run || run.manual ? (run?.state === "running" ? "running" : null) : run.state === "running" ? "running" : run.state === "failed" || run.state === "canceled" ? "stopped" : "ready")

/** Trechos de um campo com a origem de cada um, enquanto o texto é o que a IA escreveu; depois de editado, nulo. */
export function tracedField(trace: readonly PrepTrace[], field: string, value: string): PrepTrace[] | null {
    const own = trace.filter((row) => row.field === field)
    return own.length && own.map((row) => row.text).join("\n\n") === value ? own : null
}
/** Textos em linhas próprias: as formas de descobrir uma pista e os testes de um encontro. */
const rowsOf = (content: PrepContent) => (content.kind === "clue" ? content.ways.map(({ text }) => ({ field: "ways", text })) : content.kind === "encounter" ? content.checks.map(({ text }) => ({ field: "checks", text })) : [])

/** A origem do trecho inteiro, quando todos os textos dele ainda são os da IA e vieram do mesmo lugar; senão, nulo. */
export function sharedOrigin(content: PrepContent, trace: readonly PrepTrace[]): PrepTrace | null {
    const fields = fieldsOf(content.kind)
        .map(({ key }) => ({ key, value: fieldValue(content, key) }))
        .filter(({ value }) => value.trim())
        .map(({ key, value }) => tracedField(trace, key, value))
    const rows = rowsOf(content).map((row) => trace.filter((own) => own.field === row.field && own.text === row.text))
    const all = [...fields, ...rows]
    if (!all.length || all.some((own) => !own?.length)) return null
    const [first, ...others] = all.flatMap((own) => own ?? [])
    const from = ({ origin, sources }: PrepTrace) => JSON.stringify([origin, sources])
    return first && others.every((row) => from(row) === from(first)) ? first : null
}
/** O que a IA havia escrito e o mestre mudou, para conferir as fontes. */
export const changedTraces = (content: PrepContent, trace: readonly PrepTrace[]) => {
    const live = new Set(fieldsOf(content.kind).filter(({ key }) => tracedField(trace, key, fieldValue(content, key))).map(({ key }) => key))
    const rows = rowsOf(content).map((row) => row.text)
    return trace.filter((row) => !live.has(row.field) && !rows.includes(row.text))
}

type Known = Pick<SessionPrepDto, "entries" | "catalog">
/** O nome de agora de quem o texto cita; o que foi excluído fica com o nome escrito. */
export const catalogKey = (ref: Extract<PrepRef, { type: "catalog" }>) => `${ref.kind}:${ref.id}`
export const isMissing = (ref: PrepRef | null, { entries, catalog }: Known) => Boolean(ref && (ref.type === "entry" ? !entries.some((entry) => entry.id === ref.id) : !(catalogKey(ref) in catalog)))

export interface MissingRecord {
    blockId: string
    rowId: string | null
    name: string
    kind: "npc" | "clue" | "encounter" | "item" | "document"
}
/** Quem ou o que o roteiro cita e ainda não tem ficha. Criatura do catálogo não precisa de uma; o mesmo nome conta uma vez, menos nos documentos: cada um é o seu. */
export function missingRecords(blocks: readonly PrepBlockDto[], known: Known): MissingRecord[] {
    const out = new Map<string, MissingRecord>()
    const put = (record: MissingRecord, ref: PrepRef | null) => {
        if (!record.name.trim() || (ref && !isMissing(ref, known))) return
        const key = record.kind === "document" ? `document:${record.rowId}` : `${record.kind}:${nameKey(record.name)}`
        if (!out.has(key)) out.set(key, record)
    }
    for (const { id: blockId, content } of blocks) {
        if (content.kind === "npc" || content.kind === "clue" || content.kind === "encounter") put({ blockId, rowId: null, name: content.title, kind: content.kind }, content.ref)
        if (content.kind === "encounter") for (const row of content.participants) put({ blockId, rowId: row.id, name: row.name, kind: "npc" }, row.ref)
        if (content.kind === "reward") for (const row of content.items) if (row.type !== "narrative") put({ blockId, rowId: row.id, name: row.name, kind: row.type === "document" ? "document" : "item" }, row.ref)
    }
    return [...out.values()]
}
export const recordItems = (rows: readonly MissingRecord[]): RecordsInput["items"] => rows.slice(0, 40).map(({ blockId, rowId }) => ({ blockId, rowId }))

export interface CastMember {
    key: string
    name: string
    ref: PrepRef | null
    count: number
    scenes: string[]
}
/** Todos os NPCs e criaturas do roteiro, com as cenas em que aparecem. */
export function castOf(blocks: readonly PrepBlockDto[], known: Known): CastMember[] {
    const out = new Map<string, CastMember>()
    const put = (name: string, ref: PrepRef | null, count: number, sceneId: string | null) => {
        if (!name.trim() && !ref) return
        const alive = isMissing(ref, known) ? null : ref
        const key = alive?.id ?? nameKey(name)
        const member = out.get(key) ?? { key, name, ref: alive, count: 0, scenes: [] }
        out.set(key, { ...member, count: Math.max(member.count, count), scenes: sceneId && !member.scenes.includes(sceneId) ? [...member.scenes, sceneId] : member.scenes })
    }
    for (const { content, sceneId } of blocks) {
        if (content.kind === "npc") put(content.title, content.ref, 1, sceneId)
        if (content.kind === "encounter") for (const row of content.participants) put(row.name, row.ref, row.count, sceneId)
    }
    return [...out.values()]
}
