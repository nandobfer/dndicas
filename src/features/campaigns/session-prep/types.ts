import type { Segment } from "../structure/types"
import { hasCoins } from "../rewards/rules"
import { isTextBlock, type PrepAlert, type PrepBlockKind, type PrepRewrite } from "./constants"
import type { PrepContent, PrepContentOf, PrepRef } from "./schema"

/** Trecho que a IA escreveu e de onde ele saiu. Continua guardado depois que o mestre muda o texto, para ele poder conferir. */
export type PrepTrace = Segment & { field: string }

export interface PrepSuggestion {
    content: PrepContent
    trace: PrepTrace[]
    alerts: PrepAlert[]
    /** `update`: a sessão ou a cena foi preparada de novo; os demais, o pedido do mestre. */
    reason: "update" | PrepRewrite
    /** O que não coube no trecho: vira outros, logo depois dele, se o mestre usar esta versão. */
    more?: Pick<BlockDraft, "content" | "trace" | "alerts">[]
}

/** Um trecho do roteiro. O de cena segue a cena para onde ela for; `sceneId` nulo é da própria sessão. */
export interface PrepBlock {
    id: string
    sessionId: string | null
    /** A sessão em que nasceu, enquanto ela está unida a outra: é para onde ele volta se a união for desfeita. */
    home?: string
    sceneId: string | null
    order: number
    content: PrepContent
    trace: PrepTrace[]
    alerts: PrepAlert[]
    /** O mestre escreveu ou mudou: preparar de novo só sugere. */
    edited: boolean
    locked: boolean
    /** O mestre tirou: não volta sozinho. */
    removed: boolean
    suggestion: PrepSuggestion | null
    revision: number
}

/** O que a IA propôs para um lugar do roteiro. */
export interface BlockDraft {
    /** Bloco que ela disse estar atualizando. */
    is: string | null
    sceneId: string | null
    content: PrepContent
    trace: PrepTrace[]
    alerts: PrepAlert[]
}

/** Campos de texto de cada tipo, na ordem em que se lê. */
type FieldRow = { key: string; label: string }
const TEXT: readonly FieldRow[] = [{ key: "text", label: "Texto" }]
const FIELDS: Partial<Record<PrepBlockKind, readonly FieldRow[]>> = {
    npc: [
        { key: "objective", label: "O que quer" },
        { key: "attitude", label: "Atitude com o grupo" },
        { key: "knows", label: "O que sabe" },
        { key: "hides", label: "O que esconde" },
        { key: "play", label: "Como interpretar" },
    ],
    clue: [
        { key: "truth", label: "A verdade" },
        { key: "reveals", label: "O que revela aos jogadores" },
    ],
    encounter: [
        { key: "objective", label: "O que está em jogo" },
        { key: "terrain", label: "Lugar" },
        { key: "strategies", label: "Como agem" },
        { key: "escape", label: "Fuga" },
        { key: "surrender", label: "Rendição ou acordo" },
        { key: "effects", label: "O que muda depois" },
    ],
}
export const fieldsOf = (kind: PrepBlockKind): readonly FieldRow[] => FIELDS[kind] ?? TEXT
export const fieldValue = (content: PrepContent, key: string): string => {
    const value = (content as unknown as Record<string, unknown>)[key]
    return typeof value === "string" ? value : ""
}
export const withField = <T extends PrepContent>(content: T, key: string, value: string): T => ({ ...content, [key]: value })

export function emptyBlock<K extends PrepBlockKind>(kind: K, title = ""): PrepContentOf<K> {
    const build = (): PrepContent => {
        if (kind === "pace") return { kind: "pace", title, text: "", type: "exploration", required: true, minutes: null }
        if (kind === "npc") return { kind: "npc", title, ref: null, objective: "", knows: "", hides: "", attitude: "", play: "" }
        if (kind === "clue") return { kind: "clue", title, ref: null, important: false, truth: "", reveals: "", ways: [] }
        if (kind === "encounter") return { kind: "encounter", title, ref: null, type: "social", participants: [], objective: "", terrain: "", checks: [], strategies: "", escape: "", surrender: "", effects: "" }
        if (kind === "reward") return { kind: "reward", title, text: "", items: [] }
        return { kind, title, text: "" } as PrepContent
    }
    return build() as PrepContentOf<K>
}

/** Todos os textos do bloco, para busca, pedidos e links. */
export function textsOf(content: PrepContent): string[] {
    const own = fieldsOf(content.kind).map((row) => fieldValue(content, row.key))
    if (content.kind === "clue") own.push(...content.ways.map((way) => way.text))
    if (content.kind === "encounter") own.push(...content.checks.map((row) => row.text), ...content.participants.map((row) => row.role))
    return own.filter(Boolean)
}
export function refsOf(content: PrepContent): PrepRef[] {
    if (content.kind === "npc") return content.ref ? [content.ref] : []
    if (content.kind === "clue") return [content.ref, ...content.ways.map((way) => way.source)].flatMap((ref) => ref ?? [])
    if (content.kind === "encounter") return [content.ref, ...content.participants.map((row) => row.ref)].flatMap((ref) => ref ?? [])
    if (content.kind === "reward") return content.items.flatMap((row) => row.ref ?? [])
    return []
}
/** Nada escrito: não ocupa lugar no roteiro. O de ritmo vale pela duração, mesmo sem texto. */
export const isBlank = (content: PrepContent) => content.kind !== "pace" && !textsOf(content).length && (isTextBlock(content.kind) || !refsOf(content).length) && !(content.kind === "reward" && (content.items.length > 0 || hasCoins(content.coins))) && !(content.kind === "encounter" && content.participants.length > 0)

export const sameRef = (a: PrepRef | null, b: PrepRef | null) => (a && b ? a.type === b.type && a.id === b.id : a === b)
/** Formas de chegar à pista que não dependem da mesma pessoa, objeto ou registro. */
export const independentRoutes = (ways: PrepContentOf<"clue">["ways"]) => new Set(ways.map((way) => (way.source ? `${way.source.type}:${way.source.id}` : way.id))).size
