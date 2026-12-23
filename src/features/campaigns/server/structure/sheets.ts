import { DomainError } from "@/lib/api/route"
import { mergeAliases, nameKey } from "../../journal/aliases"
import { JOURNAL_LIMITS as J, type JournalEntryKind } from "../../journal/constants"
import { detailsOf, emptyDetails, JOURNAL_DETAIL_LIMITS as D, type JournalDetails } from "../../journal/details"
import { entryLink } from "../../journal/links"
import { journalEntryInputSchema, type JournalEntryInput } from "../../journal/schema"
import type { JournalEntryDoc } from "../../models/journal"
import type { Segment, StructureContent } from "../../structure/types"
import type { recordOf } from "../analysis/records"
import { sharedInCopy } from "../journal/approval"
import { journalLinkTargets, rewriteJournalLinks, withoutJournalLinks } from "../journal/markdown"
import { subjectRef } from "../journal/subjects"
import { isPending } from "../journal/visibility"
import type { StoredItem } from "./items"

/** Uma ficha proposta como entrada do diário, comum à estruturação (DND-128) e à preparação de capítulos (DND-129). */

export const longText = (title: string, max: number) => new DomainError(400, `O texto de “${title}” passou de ${max} caracteres. Encurte antes de aprovar.`, "STRUCTURE_TOO_LONG")
export const textOf = (segments: readonly Segment[]) => segments.map((segment) => segment.text).join("\n\n")

/** Id da proposta → entrada que existe hoje. O que não foi aprovado, ou foi excluído, não tem destino. */
export type Resolve = (id: string) => { id: string; kind: JournalEntryKind } | null

export const linksIn = (text: string) => journalLinkTargets(text).flatMap((target) => ("entryId" in target ? [target.entryId] : []))
export const linked = (text: string, resolve: Resolve) =>
    rewriteJournalLinks(text, (target) => {
        const entry = "entryId" in target ? resolve(target.entryId) : null
        return entry && entryLink(entry.kind, entry.id)
    })
export const plain = (text: string) => withoutJournalLinks(text).trim()

export const inputOf = (doc: JournalEntryDoc): JournalEntryInput => {
    const { draft } = doc
    return {
        kind: doc.kind,
        status: draft.status ?? null,
        title: draft.title,
        body: draft.body,
        tags: [...draft.tags],
        aliases: (draft.aliases ?? []).map(({ name, secret }) => ({ name, secret })),
        relations: draft.relations.map((row) => ({ entryId: row.entryId, label: row.label ?? "" })),
        attachments: [...draft.attachments],
        subject: draft.subject ? subjectRef(draft.subject) : null,
        catalog: draft.catalog ? { kind: draft.catalog.kind, id: draft.catalog.id } : null,
        sources: draft.sources.map((row) => ({ kind: "recording" as const, recordingId: row.recordingId, at: row.at ?? null, lineId: row.lineId ?? null })),
        timeline: draft.timeline ? { order: draft.timeline.order, label: draft.timeline.label ?? "" } : null,
        details: draft.details ?? null,
        visibility: { mode: doc.visibility.mode, memberIds: [...doc.visibility.memberIds] },
    }
}

/** A entrada com o compartilhamento que já vale para os jogadores: o que o mestre marcou sem salvar não conta numa aprovação. */
export function readersInput(doc: JournalEntryDoc): JournalEntryInput {
    const input = inputOf(doc)
    const copy = isPending(doc) ? doc.publication : null
    if (!copy || !input.details) return input
    const shared = sharedInCopy(copy)
    return { ...input, details: { ...input.details, shared: input.details.shared.filter((field) => shared.includes(field)) } }
}

/** Ficha nova, só com o nome: textos, links e relações esperam todas as do conjunto existirem. */
export const blankSheet = (kind: string, title: string, record: ReturnType<typeof recordOf>) => journalEntryInputSchema.parse({ kind: record?.kind ?? kind, title: title.slice(0, J.title), subject: record?.subject ?? null })

/** Troca um texto que já está na entrada, mesmo que alguns nomes dele ainda não fossem links; `null` se o mestre o mudou. */
function swapParagraphs(body: string, from: string, to: string | ((found: string) => string)): string | null {
    if (!from) return null
    const [rows, wanted] = [body.split("\n\n"), from.split("\n\n").map(plain)]
    const at = rows.findIndex((_, i) => wanted.every((text, j) => rows[i + j] !== undefined && plain(rows[i + j]!) === text))
    if (at < 0) return null
    const text = typeof to === "string" ? to : to(rows.slice(at, at + wanted.length).join("\n\n"))
    return [...rows.slice(0, at), ...(text ? [text] : []), ...rows.slice(at + wanted.length)].join("\n\n")
}

/** Motivação que não cabe no campo. Segue a regra dele: sem o mestre compartilhar a motivação, vira um bloco só para ele. */
const motivationText = (text: string, shared: boolean, marker = "[!segredo] ") =>
    shared
        ? `**Motivação:** ${text}`
        : [`${marker}Motivação`, ...text.split(/\r?\n/)].map((line) => `> ${line}`.trimEnd()).join("\n")

/** Põe ou troca a motivação longa no texto. A que não mudou fica como o mestre a deixou, mesmo que ele a tenha revelado. */
function placeMotivation(body: string, from: string, to: string, shared: boolean): string {
    const kept = plain(from) === plain(to)
    for (const open of [false, true]) {
        const text = (found: string) => (!to ? "" : kept ? motivationText(to, open, /^> (\[![^\]]+\] )?/.exec(found)?.[1] ?? "") : motivationText(to, shared))
        const swapped = from ? swapParagraphs(body, motivationText(from, open), text) : null
        if (swapped !== null) return swapped
    }
    const present = !to || nameKey(plain(body).replace(/^>[ \t]?/gm, "")).includes(nameKey(plain(to)))
    return present ? body : [body.trim(), motivationText(to, shared)].filter(Boolean).join("\n\n")
}

/**
 * A ficha por cima do que a entrada já tem: acrescenta texto e completa o que está vazio, sem apagar nada do mestre. Com
 * `forReaders`, é o texto de onde sai a cópia dos jogadores: não é gravado, e o tamanho só é conferido depois de tirar o que é do mestre.
 */
export function sheetInput(item: { applied?: Pick<NonNullable<StoredItem["applied"]>, "entryId"> }, content: StructureContent, base: JournalEntryInput, resolve: Resolve, previous: StructureContent | null = null, forReaders = false): JournalEntryInput {
    const { kind } = base
    const details: JournalDetails = { ...emptyDetails(), ...base.details }
    const fill = (field: "motivation" | "reward", value: string) => {
        if (value && (!details[field] || (previous && details[field] === detailText(previous, field)))) details[field] = value
    }
    const motivation = detailText(content, "motivation")
    // O campo é curto; uma motivação longa continua inteira no texto.
    const isLong = (value: StructureContent) => detailText(value, "motivation").length > D.text
    fill("motivation", isLong(content) ? "" : motivation)
    fill("reward", content.reward)
    if (content.steps.length && (!details.steps.length || (previous && previous.steps.join("\n") === details.steps.map((step) => step.text).join("\n")))) details.steps = content.steps.map((text) => ({ text, done: false }))
    const place = content.location && resolve(content.location)
    if (place && place.kind === "location" && !details.location) details.location = place.id

    const render = (value: StructureContent) => linked(textOf(value.segments), resolve)
    const longMotivation = (value: StructureContent) => (isLong(value) ? linked(value.motivation!.text.trim(), resolve) : "")
    const text = render(content)
    const present = !text || nameKey(plain(base.body)).includes(nameKey(plain(text)))
    const described = swapParagraphs(base.body, render(previous ?? content), text) ?? (present ? base.body : [base.body.trim(), text].filter(Boolean).join("\n\n"))
    const body = placeMotivation(described, longMotivation(previous ?? content), longMotivation(content), details.shared.includes("motivation"))

    const relations = [...base.relations]
    for (const row of content.relations) {
        const entry = resolve(row.id)
        if (entry && entry.id !== item.applied?.entryId && !relations.some((other) => other.entryId === entry.id)) relations.push({ entryId: entry.id, label: row.label })
    }
    // Apelido vindo de um livro pode ser justamente a identidade escondida: nasce secreto.
    const aliases = mergeAliases(base.aliases, content.aliases.filter((name) => name.trim().length > 1).map((name) => ({ name: name.trim().slice(0, J.alias), secret: true })), base.title).slice(0, J.aliases)
    if (!forReaders && body.length > J.body) throw longText(content.title, J.body)
    const parsed = journalEntryInputSchema.safeParse({ ...base, body: forReaders ? "" : body, aliases, relations: relations.slice(0, J.relations), details: detailsOf(kind, details) })
    if (!parsed.success) throw new DomainError(400, `“${content.title}”: ${parsed.error.issues[0]?.message ?? "confira os dados da ficha."}`)
    return forReaders ? { ...parsed.data, body: body.trim() } : parsed.data
}
const detailText = (content: StructureContent, field: "motivation" | "reward") => (field === "reward" ? content.reward : content.motivation ? plain(content.motivation.text) : "")
