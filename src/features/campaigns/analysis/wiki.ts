import { z } from "zod"
import { mergeAliases, nameKey, type JournalAlias } from "../journal/aliases"
import { JOURNAL_LIMITS as L, JOURNAL_PROPOSAL_KINDS, statusesOf, type JournalEntryKind, type JournalEntryStatus } from "../journal/constants"

/** Proposta de mudança no diário (DND-103): o que a máquina sugere e o que o mestre pode corrigir. Módulo puro. */
export const wikiGroups = {
    people: { label: "personagens e NPCs", kinds: ["character", "npc"] },
    places: { label: "locais, facções e itens", kinds: ["location", "faction", "item"] },
    quests: { label: "missões", kinds: ["quest"] },
    story: { label: "acontecimentos marcantes", kinds: ["event", "chapter"] },
} as const satisfies Record<string, { label: string; kinds: readonly JournalEntryKind[] }>
export type WikiGroup = keyof typeof wikiGroups
export const WIKI_GROUPS = Object.keys(wikiGroups) as WikiGroup[]
export const wikiGroupOf = (kind: JournalEntryKind) => WIKI_GROUPS.find((group) => (wikiGroups[group].kinds as readonly JournalEntryKind[]).includes(kind)) ?? null

export type WikiContent = {
    title: string
    kind: JournalEntryKind
    text: string
    status: JournalEntryStatus | null
    aliases: JournalAlias[]
    /** Pelo nome: a entrada citada pode nascer desta mesma revisão. */
    relations: { name: string; label: string }[]
    /** Sem ordem, entra no fim da cronologia. */
    timeline: { order: number | null; label: string } | null
    /** Ilustrações da sessão escolhidas pelo mestre. */
    attachments: string[]
    /** Texto existente recebe acréscimo; substituir é escolha do mestre. */
    mode: "append" | "replace"
    /** `new`, `entry:<id>`, `character:<id>` ou `npc:<id>`; `null` = o mestre precisa escolher. */
    target: string | null
    options: string[]
    /** Trecho do diário que a sessão contradiz. */
    conflict: string
    /** Revisão da entrada quando a proposta foi feita. */
    base: number | null
}

const target = z.union([z.literal("new"), z.string().regex(/^(entry|character|npc):[a-f0-9]{24}$/)])
const line = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
export const wikiEditSchema = z
    .strictObject({
        title: line(L.title).min(1, "Dê um título à entrada."),
        kind: z.enum(JOURNAL_PROPOSAL_KINDS),
        text: line(L.body),
        status: z.string().nullable(),
        aliases: z.array(z.strictObject({ name: line(L.alias).min(2, "Use ao menos 2 caracteres no apelido."), secret: z.boolean() })).max(L.aliases),
        relations: z.array(z.strictObject({ name: line(L.title).min(1), label: line(L.relationLabel) })).max(L.relations),
        timeline: z.strictObject({ order: z.int().min(-1_000_000).max(1_000_000).nullable(), label: line(L.timelineLabel) }).nullable(),
        attachments: z.array(z.string().regex(/^[a-f0-9]{24}$/)).max(L.attachments),
        mode: z.enum(["append", "replace"]),
        target: target.nullable(),
    })
    .superRefine((value, ctx) => {
        if (value.status && !(statusesOf(value.kind) as readonly string[]).includes(value.status)) ctx.addIssue({ code: "custom", path: ["status"], message: "Situação inválida para este tipo." })
        if (value.mode === "replace" && !value.text) ctx.addIssue({ code: "custom", path: ["text"], message: "Escreva o texto que substitui o atual." })
    })
export type WikiEdit = z.infer<typeof wikiEditSchema>

export const appendText = (body: string, text: string) => (text ? (body.trim() ? `${body.trimEnd()}\n\n${text}` : text) : body)
/** Corpo que a entrada terá depois de aprovar a proposta. */
export const nextBody = (body: string, proposal: Pick<WikiContent, "mode" | "text">) => (proposal.mode === "replace" ? proposal.text : appendText(body, proposal.text))

const REOPENED: Partial<Record<JournalEntryStatus, JournalEntryStatus[]>> = { dead: ["alive"], done: ["active", "failed"], failed: ["active", "done"] }
/** Situação que desmente a registrada (o morto que aparece vivo), e não a que só avança. */
export const contradicts = (before: JournalEntryStatus | null, after: JournalEntryStatus | null) => !!before && !!after && (REOPENED[before]?.includes(after) ?? false)

/** Duas propostas sobre a mesma coisa viram uma só. */
export function mergeProposals(a: WikiContent, b: WikiContent): WikiContent {
    const relations = [...a.relations, ...b.relations]
    return {
        ...a,
        text: nameKey(a.text).includes(nameKey(b.text)) ? a.text : appendText(a.text, b.text),
        status: b.status ?? a.status,
        aliases: mergeAliases(a.aliases, b.aliases, a.title),
        relations: relations.filter((relation, i) => relations.findIndex((other) => nameKey(other.name) === nameKey(relation.name)) === i),
        timeline: a.timeline ?? b.timeline,
        options: [...new Set([...a.options, ...b.options])],
        conflict: a.conflict || b.conflict,
    }
}
