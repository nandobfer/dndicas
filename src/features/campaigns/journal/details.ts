import { z } from "zod"
import type { JournalEntryKind } from "./constants"

/**
 * Detalhes por tipo de uma entrada do diário (DND-125): o que o tooltip, a leitura e as próximas entregas usam sem ler o
 * texto. Cada campo nasce só do mestre; vai para a publicação apenas o que estiver em `shared`. Módulo puro.
 */
export const JOURNAL_DETAIL_FIELDS = ["location", "bond", "motivation", "roleplay", "steps", "reward", "scope", "rarity", "holder", "map", "participants"] as const
export type JournalDetailField = (typeof JOURNAL_DETAIL_FIELDS)[number]

export const JOURNAL_DETAIL_LABELS: Record<JournalDetailField, string> = {
    location: "Local",
    bond: "Relação com o grupo",
    motivation: "Motivação",
    roleplay: "Interpretação",
    steps: "Etapas",
    reward: "Recompensa",
    scope: "Importância",
    rarity: "Raridade",
    holder: "Com quem está",
    map: "Mapa da campanha",
    participants: "Participantes",
}

const BEING = ["location", "bond", "motivation", "roleplay"] as const
const FIELDS_OF: Partial<Record<JournalEntryKind, readonly JournalDetailField[]>> = {
    npc: BEING,
    character: BEING,
    faction: ["motivation"],
    quest: ["steps", "reward", "scope"],
    item: ["rarity", "holder"],
    location: ["map"],
    encounter: ["participants"],
}
export const detailFieldsOf = (kind: JournalEntryKind): readonly JournalDetailField[] => FIELDS_OF[kind] ?? []
/** O mapa da preparação nunca vai para os jogadores. */
export const canShareDetail = (field: JournalDetailField) => field !== "map"

/** Tipos de entrada que cada campo de referência aceita. */
export const DETAIL_TARGET_KINDS = {
    location: ["location"],
    holder: ["character", "npc", "faction", "location"],
    participants: ["character", "npc", "faction"],
} as const satisfies Partial<Record<JournalDetailField, readonly JournalEntryKind[]>>

export const JOURNAL_DETAIL_LIMITS = { text: 1000, short: 120, steps: 20, step: 200, participants: 20, count: 99 } as const
const L = JOURNAL_DETAIL_LIMITS

/** Missão que move a história ou que o grupo pode ignorar (DND-129). */
export const QUEST_SCOPES = ["main", "side"] as const
export type QuestScope = (typeof QUEST_SCOPES)[number]
export const QUEST_SCOPE_LABELS: Record<QuestScope, string> = { main: "Principal", side: "Secundária" }

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido.").toLowerCase()
const text = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`).default("")

export const journalDetailsSchema = z.strictObject({
    location: objectId.nullable().default(null),
    bond: text(L.text),
    motivation: text(L.text),
    roleplay: text(L.text),
    steps: z.array(z.strictObject({ text: z.string().trim().min(1, "Escreva a etapa.").max(L.step, `Use até ${L.step} caracteres.`), done: z.boolean().default(false) })).max(L.steps).default([]),
    reward: text(L.text),
    scope: z.enum(QUEST_SCOPES).nullable().default(null),
    rarity: text(L.short),
    holder: objectId.nullable().default(null),
    map: objectId.nullable().default(null),
    participants: z
        .array(z.strictObject({ kind: z.enum(["entry", "monster"]), id: objectId, count: z.number().int().min(1).max(L.count).default(1) }))
        .max(L.participants)
        .default([]),
    shared: z.array(z.enum(JOURNAL_DETAIL_FIELDS)).max(JOURNAL_DETAIL_FIELDS.length).default([]),
})
export type JournalDetails = z.infer<typeof journalDetailsSchema>

export const emptyDetails = (): JournalDetails => ({ location: null, bond: "", motivation: "", roleplay: "", steps: [], reward: "", scope: null, rarity: "", holder: null, map: null, participants: [], shared: [] })
export const hasDetail = (details: JournalDetails, field: JournalDetailField) => {
    const value = details[field]
    return Array.isArray(value) ? value.length > 0 : Boolean(value)
}

/** Só os campos pedidos; os demais voltam ao vazio. `null` = nada preenchido. */
export function pickDetails(details: JournalDetails | null | undefined, fields: readonly JournalDetailField[]): JournalDetails | null {
    if (!details) return null
    const picked = { ...emptyDetails(), ...Object.fromEntries(fields.map((field) => [field, details[field] ?? emptyDetails()[field]])) } as JournalDetails
    picked.shared = fields.filter((field) => canShareDetail(field) && details.shared?.includes(field))
    return fields.some((field) => hasDetail(picked, field)) || picked.shared.length ? picked : null
}

/** O que o tipo da entrada aceita (o editor guarda os demais enquanto o mestre troca de tipo). */
export const detailsOf = (kind: JournalEntryKind, details: JournalDetails | null | undefined) => pickDetails(details, detailFieldsOf(kind))
/** O que os jogadores podem receber: só os campos marcados, sem dizer que há outros. */
export function sharedDetails(details: JournalDetails | null | undefined): JournalDetails | null {
    const picked = pickDetails(details, (details?.shared ?? []).filter(canShareDetail))
    return picked && { ...picked, shared: [] }
}

/** Entradas citadas nos campos de referência. */
export const detailEntries = (details: JournalDetails | null | undefined) =>
    details ? [details.location, details.holder, ...details.participants.map((item) => (item.kind === "entry" ? item.id : null))].filter((id): id is string => !!id) : []

/** Aplica `fn` a todo texto livre (ocultar apelidos, retirar blocos). */
export function mapDetailTexts(details: JournalDetails, fn: (text: string) => string): JournalDetails {
    return {
        ...details,
        bond: fn(details.bond),
        motivation: fn(details.motivation),
        roleplay: fn(details.roleplay),
        reward: fn(details.reward),
        rarity: fn(details.rarity),
        steps: details.steps.map((step) => ({ text: fn(step.text), done: step.done })),
    }
}
export const detailTexts = (details: JournalDetails | null | undefined) => (details ? [details.bond, details.motivation, details.roleplay, details.reward, details.rarity, ...details.steps.map((step) => step.text)].filter(Boolean) : [])
