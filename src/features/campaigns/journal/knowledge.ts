import { z } from "zod"
import type { PlayWhen } from "../play/when"
import { hasHiddenMarker } from "./blocks"
import { JOURNAL_LIMITS } from "./constants"
import type { JournalMentionDto } from "./types"

/**
 * O que se sabe sobre uma entrada (DND-142): cada informação é uma afirmação, com quem a recebeu e como descobriu. A verdade e o que cada
 * NPC sabe são só do mestre: nada no que o jogador recebe indica que uma informação é falsa. Módulo puro: tela e servidor.
 */

/** `presence`: a descoberta da própria entrada ("encontraram a taverna"), que pode não ter texto. */
export const KNOWLEDGE_KINDS = ["fact", "identity", "presence"] as const
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number]
export const KNOWLEDGE_KIND_LABELS: Record<KnowledgeKind, string> = { fact: "Fato", identity: "Identidade", presence: "Descoberta" }

/** Como a informação é apresentada a quem a recebe. */
export const KNOWLEDGE_SHOWN = ["confirmed", "rumor", "belief"] as const
export type KnowledgeShown = (typeof KNOWLEDGE_SHOWN)[number]
export const KNOWLEDGE_SHOWN_LABELS: Record<KnowledgeShown, string> = { confirmed: "Confirmada", rumor: "Rumor", belief: "Crença de alguém" }

export const KNOWLEDGE_TRUTHS = ["true", "false", "unknown"] as const
export type KnowledgeTruth = (typeof KNOWLEDGE_TRUTHS)[number]
export const KNOWLEDGE_TRUTH_LABELS: Record<KnowledgeTruth, string> = { true: "Verdadeira", false: "Falsa", unknown: "Indefinida" }

export const KNOWLEDGE_STANCES = ["knows", "believes", "suspects", "denies"] as const
export type KnowledgeStance = (typeof KNOWLEDGE_STANCES)[number]
export const KNOWLEDGE_STANCE_LABELS: Record<KnowledgeStance, string> = { knows: "Sabe", believes: "Acredita", suspects: "Suspeita", denies: "Nega" }

export const KNOWLEDGE_ACTIONS = ["create", "edit", "revoke", "leave"] as const
export type KnowledgeAction = (typeof KNOWLEDGE_ACTIONS)[number]
export const KNOWLEDGE_ACTION_LABELS: Record<KnowledgeAction, string> = { create: "Registrada", edit: "Corrigida", revoke: "Retirada", leave: "Jogador saiu da campanha" }

export const KNOWLEDGE_LIMITS = {
    text: 2000,
    how: 300,
    npcs: 30,
    npcNote: 300,
    /** Destinatários: o grupo e os jogadores. */
    grants: 51,
    history: 50,
    perEntry: 100,
    alias: 80,
    /** Sessões por página da linha do tempo. */
    sessions: 8,
} as const

/** Quem recebe: o grupo todo (quem entrar depois também) ou um jogador. */
export const PARTY = "party"

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido.").toLowerCase()
/** Como nas notas: sem publicação que retire os blocos do mestre, eles não entram no texto. */
const text = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`).refine((value) => !hasHiddenMarker(value), "Blocos privados e reveláveis só funcionam no texto das entradas.")

const grantSchema = z.strictObject({
    to: z.union([z.literal(PARTY), objectId]),
    how: text(KNOWLEDGE_LIMITS.how).default(""),
    /** Partida, gravação ou análise em que foi descoberta. */
    session: z.string().trim().min(1).max(80).nullable().default(null),
    by: z.array(objectId).max(KNOWLEDGE_LIMITS.grants).default([]),
})
export type KnowledgeGrantInput = z.infer<typeof grantSchema>

export const knowledgeInputSchema = z
    .strictObject({
        kind: z.enum(KNOWLEDGE_KINDS),
        text: text(KNOWLEDGE_LIMITS.text).default(""),
        /** De onde sai o nome revelado: um apelido desta entrada ou outra entrada, com o nome que o mestre viu ao confirmar. */
        identity: z
            .union([z.strictObject({ alias: z.string().trim().min(2).max(KNOWLEDGE_LIMITS.alias) }), z.strictObject({ entryId: objectId, name: z.string().trim().min(1).max(JOURNAL_LIMITS.title).optional() })])
            .nullable()
            .default(null),
        shown: z.enum(KNOWLEDGE_SHOWN).default("confirmed"),
        believerId: objectId.nullable().default(null),
        truth: z.enum(KNOWLEDGE_TRUTHS).default("unknown"),
        npcs: z.array(z.strictObject({ entryId: objectId, stance: z.enum(KNOWLEDGE_STANCES), note: text(KNOWLEDGE_LIMITS.npcNote).default("") })).max(KNOWLEDGE_LIMITS.npcs).default([]),
        grants: z.array(grantSchema).max(KNOWLEDGE_LIMITS.grants).default([]),
    })
    .superRefine((value, ctx) => {
        const issue = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message })
        if (value.kind === "fact" && !value.text) issue("text", "Escreva a informação.")
        if (value.kind === "identity" && !value.identity) issue("identity", "Escolha a identidade revelada.")
        if (value.kind !== "identity" && value.identity) issue("identity", "Só uma identidade aponta para um apelido ou outra entrada.")
        if (value.shown !== "belief" && value.believerId) issue("believerId", "Só uma crença tem de quem é.")
        if (new Set(value.grants.map((grant) => grant.to)).size !== value.grants.length) issue("grants", "Há destinatários repetidos.")
        if (new Set(value.npcs.map((npc) => npc.entryId)).size !== value.npcs.length) issue("npcs", "Há NPCs repetidos.")
    })
export type KnowledgeInput = z.infer<typeof knowledgeInputSchema>

/** `release`: revisão da entrada que o mestre aceitou liberar junto, para quem recebe a informação poder vê-la. */
const release = z.number().int().positive().nullable().default(null)
export const knowledgeWriteSchema = z.strictObject({ knowledge: knowledgeInputSchema, release })
/** `clue`: a pista do roteiro que está sendo contada pelo Escudo (DND-178). */
export const knowledgeCreateSchema = knowledgeWriteSchema.extend({ clue: z.uuid().nullable().default(null) })
export const knowledgeRevokeSchema = z.strictObject({ from: z.union([z.literal("all"), z.array(z.union([z.literal(PARTY), objectId])).min(1).max(KNOWLEDGE_LIMITS.grants)]) })
export const knowledgePreviewSchema = z.strictObject({ knowledge: knowledgeInputSchema, memberId: objectId })

/** Quando foi: a data da sessão. */
export interface KnowledgeSessionDto {
    id: string
    startedAt: number
    when?: PlayWhen
}

/** O que uma pessoa recebe. Os mesmos campos para qualquer informação, verdadeira ou não. */
export interface JournalKnowledgeDto {
    id: string
    kind: KnowledgeKind
    text: string
    mentions: JournalMentionDto[]
    catalogImages?: Record<string, string>
    shown: KnowledgeShown
    /** De quem é a crença, se o leitor vê essa entrada. */
    believer: JournalMentionDto | null
    /** Nome revelado; `entry` quando ele é outra entrada que o leitor vê. */
    identity: { name: string; entry: JournalMentionDto | null } | null
    discovery: {
        how: string
        session: KnowledgeSessionDto | null
        /** Quando o mestre contou. */
        at: string
        /** `you`: o próprio leitor descobriu; `group`: a informação é do grupo todo. */
        who: "you" | "group" | null
        /** Quem descobriu: só numa informação do grupo todo. */
        names: string[]
    }
    /** Só para o mestre. */
    master?: { truth: KnowledgeTruth; to: string[] }
}

export interface KnowledgeGrantDto extends Omit<KnowledgeGrantInput, "session"> {
    session: KnowledgeSessionDto | null
    at: string
    /** Outras descobertas desta pessoa; ela lê a principal. */
    also?: Omit<KnowledgeGrantDto, "to" | "also">[]
}
export interface KnowledgeHistoryDto {
    at: string
    by: string
    action: KnowledgeAction
    /** Texto que valia antes desta mudança; ausente quando ele não mudou. */
    text?: string
    added: string[]
    removed: string[]
}
/** O registro completo, só do mestre. */
export interface MasterKnowledgeDto {
    id: string
    entryId: string
    kind: KnowledgeKind
    text: string
    mentions: JournalMentionDto[]
    identity: { alias: string } | { entryId: string } | null
    /** Nome que os destinatários leem; nulo quando o apelido ou a entrada não existe mais. */
    identityName: string | null
    /** Nome da outra entrada, quando mudou depois da revelação: só chega aos jogadores se o mestre confirmar. */
    identityNow: string | null
    shown: KnowledgeShown
    believer: JournalMentionDto | null
    truth: KnowledgeTruth
    npcs: { entry: JournalMentionDto; stance: KnowledgeStance; note: string }[]
    grants: KnowledgeGrantDto[]
    /** Destinatários que não veem a entrada: não recebem nada até ela ser liberada. */
    waiting: string[]
    history: KnowledgeHistoryDto[]
    revision: number
    updatedAt: string
}
export interface EntryKnowledgeDto {
    /** Revisão da entrada, para liberá-la junto. */
    revision: number
    /** Jogadores que veem a entrada; `null` = o grupo todo. */
    readers: readonly string[] | null
    items: MasterKnowledgeDto[]
    /** O que esta entrada (um NPC) sabe, acredita, suspeita ou nega sobre outras. */
    known: { id: string; entry: JournalMentionDto; stance: KnowledgeStance; note: string; text: string }[]
    /** Sessões em que algo pode ter sido descoberto, da mais recente para a mais antiga. */
    sessions: (KnowledgeSessionDto & { title: string; /** A partida, para chegar aqui pelo Escudo. */ play?: string })[]
}

/** Quem vê a entrada: `null` = o grupo todo. */
export const readersOf = ({ mode, memberIds }: { mode: "party" | "members" | "master"; memberIds: readonly string[] }): readonly string[] | null => (mode === "party" ? null : mode === "master" ? [] : memberIds)
/** Destinatários que ainda não veem a entrada. */
export function waitingFor(grants: readonly { to: string }[], visibility: Parameters<typeof readersOf>[0]): string[] {
    const readers = readersOf(visibility)
    return readers === null ? [] : grants.flatMap(({ to }) => (readers.includes(to) ? [] : [to]))
}
/** "Quem vê" depois de incluir os destinatários. Nunca tira ninguém. */
export function widened(visibility: { mode: "party" | "members" | "master"; memberIds: string[] }, grants: readonly { to: string }[]): { mode: "party" | "members" | "master"; memberIds: string[] } {
    if (!grants.length || visibility.mode === "party") return visibility
    if (grants.some(({ to }) => to === PARTY)) return { mode: "party", memberIds: [] }
    return { mode: "members", memberIds: [...new Set([...(visibility.mode === "members" ? visibility.memberIds : []), ...grants.map(({ to }) => to)])] }
}
