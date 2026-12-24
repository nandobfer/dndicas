import { z } from "zod"
import { mergeAliases, nameKey, type JournalAlias } from "../journal/aliases"
import { JOURNAL_LIMITS as L, JOURNAL_PROPOSAL_KINDS, statusesOf, type JournalEntryKind, type JournalEntryStatus } from "../journal/constants"
import { RELATION_TYPES, type RelationType } from "../journal/relations"
import { detailFieldsOf, JOURNAL_DETAIL_LIMITS as D } from "../journal/details"

/** Proposta de mudança no diário (DND-103): o que a máquina sugere e o que o mestre pode corrigir. Módulo puro. */
export const wikiGroups = {
    people: { label: "personagens e NPCs", kinds: ["character", "npc"] },
    places: { label: "locais, facções e itens", kinds: ["location", "faction", "item"] },
    quests: { label: "missões", kinds: ["quest"] },
    story: { label: "acontecimentos marcantes", kinds: ["event", "chapter"] },
    findings: { label: "pistas encontradas e segredos revelados", kinds: ["clue", "secret"] },
} as const satisfies Record<string, { label: string; kinds: readonly JournalEntryKind[] }>
export type WikiGroup = keyof typeof wikiGroups
export const WIKI_GROUPS = Object.keys(wikiGroups) as WikiGroup[]
export const wikiGroupOf = (kind: JournalEntryKind) => WIKI_GROUPS.find((group) => (wikiGroups[group].kinds as readonly JournalEntryKind[]).includes(kind)) ?? null

/** Campos da ficha que a sessão mudou (DND-132). Posse e local vão pelo nome, como as relações. */
export type WikiDetails = { holder: string | null; location: string | null; bond: string; steps: { text: string; done: boolean }[] }
/** Só o que o tipo da entrada aceita; `null` = nada mudou. */
export function wikiDetailsOf(kind: JournalEntryKind, { holder, location, bond, steps }: { holder?: string | null; location?: string | null; bond?: string | null; steps?: WikiDetails["steps"] }): WikiDetails | null {
    const fields = detailFieldsOf(kind)
    const details = { holder: fields.includes("holder") ? (holder ?? null) : null, location: fields.includes("location") ? (location ?? null) : null, bond: fields.includes("bond") ? (bond ?? "") : "", steps: fields.includes("steps") ? (steps ?? []) : [] }
    return details.holder || details.location || details.bond || details.steps.length ? details : null
}
/** Etapas já conhecidas só avançam; as novas entram no fim. */
export function mergeSteps(before: WikiDetails["steps"], after: WikiDetails["steps"]): WikiDetails["steps"] {
    const steps = new Map(before.map((step) => [nameKey(step.text), step]))
    for (const step of after) {
        const known = steps.get(nameKey(step.text))
        steps.set(nameKey(step.text), known ? { text: known.text, done: known.done || step.done } : step)
    }
    return [...steps.values()].slice(0, D.steps)
}

export type WikiContent = {
    title: string
    kind: JournalEntryKind
    text: string
    status: JournalEntryStatus | null
    aliases: JournalAlias[]
    /** Pelo nome: a entrada citada pode nascer desta mesma revisão. */
    relations: { name: string; label: string; type?: RelationType | null }[]
    /** Sem ordem, entra no fim da cronologia. */
    timeline: { order: number | null; label: string } | null
    /** Ausente nas propostas de antes da DND-132 e quando nada mudou. */
    details?: WikiDetails | null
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
        relations: z.array(z.strictObject({ name: line(L.title).min(1), label: line(L.relationLabel), type: z.enum(RELATION_TYPES).nullish() })).max(L.relations),
        timeline: z.strictObject({ order: z.int().min(-1_000_000).max(1_000_000).nullable(), label: line(L.timelineLabel) }).nullable(),
        details: z
            .strictObject({
                holder: line(L.title).nullable(),
                location: line(L.title).nullable(),
                bond: line(D.text),
                steps: z.array(z.strictObject({ text: line(D.step).min(1, "Escreva a etapa."), done: z.boolean() })).max(D.steps),
            })
            .nullable()
            .optional(),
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
    const [mine, theirs] = [a.details, b.details]
    const details = mine && theirs ? { holder: theirs.holder ?? mine.holder, location: theirs.location ?? mine.location, bond: theirs.bond || mine.bond, steps: mergeSteps(mine.steps, theirs.steps) } : (theirs ?? mine)
    return {
        ...a,
        ...(details ? { details } : {}),
        text: nameKey(a.text).includes(nameKey(b.text)) ? a.text : appendText(a.text, b.text),
        status: b.status ?? a.status,
        aliases: mergeAliases(a.aliases, b.aliases, a.title),
        relations: relations.filter((relation, i) => relations.findIndex((other) => nameKey(other.name) === nameKey(relation.name) && (!other.type || !relation.type || other.type === relation.type)) === i),
        timeline: a.timeline ?? b.timeline,
        options: [...new Set([...a.options, ...b.options])],
        conflict: a.conflict || b.conflict,
    }
}
