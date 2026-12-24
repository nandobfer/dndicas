import type { JournalSource } from "../models/journal"
import { sourceOf } from "./sources"

/**
 * Relação de uma entrada com outra (DND-139). Mora na entrada de origem, e tudo além de `entryId` e `label` é opcional: o que tem o
 * valor padrão fica ausente, para uma relação antiga salva de novo continuar igual. Módulo puro.
 */
export const RELATION_TYPES = ["kinship", "alliance", "rivalry", "debt", "promise", "possession", "influence", "secret", "knowledge", "membership"] as const
export type RelationType = (typeof RELATION_TYPES)[number]

export const RELATION_TYPE_LABELS: Record<RelationType, string> = {
    kinship: "Parentesco",
    alliance: "Aliança",
    rivalry: "Rivalidade",
    debt: "Dívida",
    promise: "Promessa",
    possession: "Posse",
    influence: "Influência",
    secret: "Segredo",
    knowledge: "Conhecimento",
    membership: "Pertencimento",
}
export const UNTYPED_RELATION = "Sem natureza definida"
export const isRelationType = (value: unknown): value is RelationType => (RELATION_TYPES as readonly unknown[]).includes(value)

export interface JournalRelation {
    entryId: string
    label: string
    /** Ausente nas relações de antes da DND-139: a identidade delas é o destino. */
    id?: string
    type?: RelationType
    /** Vale nos dois sentidos. Sem ele, vai da entrada para o destino. */
    mutual?: true
    context?: string
    doubtful?: true
    /** Só do mestre: nunca entra na cópia dos jogadores. */
    hidden?: true
    /** Sessão em que começou e em que terminou. */
    since?: JournalSource
    until?: JournalSource
}

type Loose = { [K in keyof JournalRelation]?: JournalRelation[K] | boolean | string | null }
type Stored = Omit<Loose, "entryId" | "since" | "until"> & { entryId: string; since?: JournalSource | null; until?: JournalSource | null }

/** Cópia limpa, sem os campos que o banco acrescenta nem os que têm o valor padrão. Toda gravação passa por aqui. */
export function relationOf(row: Stored): JournalRelation {
    return {
        entryId: row.entryId,
        label: typeof row.label === "string" ? row.label : "",
        ...(typeof row.id === "string" && row.id ? { id: row.id } : {}),
        ...(isRelationType(row.type) ? { type: row.type } : {}),
        ...(row.mutual ? { mutual: true as const } : {}),
        ...(typeof row.context === "string" && row.context ? { context: row.context } : {}),
        ...(row.doubtful ? { doubtful: true as const } : {}),
        ...(row.hidden ? { hidden: true as const } : {}),
        ...(row.since ? { since: sourceOf(row.since) } : {}),
        ...(row.until ? { until: sourceOf(row.until) } : {}),
    }
}

/** Identidade da relação dentro da entrada. */
export const relationKey = (relation: Pick<JournalRelation, "id" | "entryId">) => relation.id ?? relation.entryId
export const sameRelation = (a: JournalRelation, b: JournalRelation) => JSON.stringify(relationOf(a)) === JSON.stringify(relationOf(b))
/** Uma de cada identidade; a última vale, no lugar da primeira. */
export const uniqueRelations = (relations: readonly JournalRelation[]) => [...new Map(relations.map((relation) => [relationKey(relation), relationOf(relation)])).values()]

/** Só destino e descrição, como eram todas antes da DND-139. */
export const isPlainRelation = (relation: JournalRelation) => Object.keys(relationOf(relation)).length === 2

/** O papel de alguém num lugar do atlas tem identidade própria: não se confunde com os outros vínculos do par. */
export const placeRoleId = (person: string) => `papel-${person}`
/** O papel que vale hoje. O gravado antes de ele ter identidade é a relação só com descrição. */
export function placeRole(relations: readonly JournalRelation[], person: string): JournalRelation | undefined {
    const active = relations.filter((relation) => relation.entryId === person && !relation.until)
    return active.find((relation) => relation.id?.startsWith(placeRoleId(person))) ?? active.find(isPlainRelation)
}

/** Já existe uma relação que conta o mesmo: a encerrada não impede uma nova, e a sem natureza cobre qualquer uma. */
export const coversRelation = (known: JournalRelation, added: JournalRelation) => (!!added.id && known.id === added.id) || (known.entryId === added.entryId && !known.until && (!known.type || !added.type || known.type === added.type))

/** "Aliança: jurou proteger", "Aliança" ou só a descrição. Vazio quando não há nem natureza nem descrição. */
export const relationText = ({ type, label }: { type?: RelationType | null; label: string }) => [type ? RELATION_TYPE_LABELS[type] : "", label].filter(Boolean).join(": ")
