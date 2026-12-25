import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { copyFile } from "@/lib/storage/s3"
import { hideAliases, mentions } from "../../journal/aliases"
import { canShareDetail, mapDetailTexts, sharedDetails } from "../../journal/details"
import { relationKey, relationOf } from "../../journal/relations"
import { JOURNAL_LIMITS, type JournalEntryKind } from "../../journal/constants"
import { JournalEntries, type JournalEntryContent, type JournalEntryDoc, type JournalPublication } from "../../models/journal"
import { Characters, Npcs } from "../../models/preparation"
import { cleanup } from "../covers"
import { requireSharedImages } from "../exposure"
import { approvedDraft, sharedInCopy } from "./approval"
import { maskLabels, publicAttachments, publicText, sealedOf, secretNames } from "./blocks"
import { bodyIndex, targetSecrets } from "./dto"
import { plainJournalText, withoutJournalLinks } from "./markdown"
import { notifyJournal, type JournalAudience } from "./realtime"
import { subjectKey } from "./subjects"
import { publicOf } from "./visibility"

/**
 * Cópia que os jogadores leem (DND-153). Toda gravação de uma entrada passa por `nextPublication`, na mesma transação: "Só mestre"
 * não tem cópia, e as demais têm a do texto salvo, sem o que é só do mestre. O jogador nunca lê o `draft`.
 */

type Subject = JournalEntryContent["subject"]
type Before = Pick<JournalEntryDoc, "draft" | "publication" | "visibility" | "dirty">

export interface PublicCopy {
    publication: JournalPublication | null
    /** Os jogadores continuam lendo o texto anterior. */
    dirty: boolean
    audience: JournalAudience
    /** Cópia de retrato que ficou sem uso: apagada depois do commit. */
    dropped: string | null
}
/** O que falta fazer por uma entrada depois do commit. */
export type EntryChange = { id: string } & Pick<PublicCopy, "audience" | "dropped">

const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical)
    if (!value || typeof value !== "object") return value
    return Object.fromEntries(
        Object.entries(value)
            .filter(([, item]) => item !== null && item !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, item]) => [key, canonical(item)]),
    )
}
/** Compara conteúdos sem depender da ordem dos campos nem de nulo × ausente. */
export const contentKey = (kind: JournalEntryKind, { status, title, body, tags, aliases, relations, attachments, sources, timeline, details }: JournalEntryContent, subject: unknown) =>
    JSON.stringify(canonical({ kind, status, title, body, tags, aliases: aliases ?? [], relations, attachments, sources, timeline, details, subject }))

const readKey = (content: JournalPublication, portrait: boolean) => contentKey(content.kind, content, content.subject && { kind: content.subject.kind, id: content.subject.id.toLowerCase(), portrait: portrait ? content.subject.portraitSource : null })

/**
 * Ficha vinculada na cópia. O arquivo do retrato é próprio (o original é apagado quando o mestre o troca) e só é refeito quando a
 * imagem de origem muda: `portraitKey` vazio com `portraitSource` é a cópia que `syncPortrait` ainda precisa fazer.
 */
async function subjectCopy(campaignId: string, { subject, aliases }: JournalEntryContent, old: Subject | undefined, session: ClientSession): Promise<Subject> {
    if (!subject) return null
    const find = { _id: subject.id, campaignId, active: true }
    const row =
        subject.kind === "character"
            ? await Characters.findOne(find).select({ "sheet.name": 1, portraitKey: 1 }).session(session).lean()
            : await Npcs.findOne(find).select({ "statBlock.name": 1, portraitKey: 1 }).session(session).lean()
    if (!row) return null
    const source = ("sheet" in row ? row.sheet : "statBlock" in row ? row.statBlock : undefined) as { name?: string } | undefined
    // Nome da ficha que é apelido secreto: o vínculo (nome, retrato ou id) revelaria quem é.
    if (aliases?.some((alias) => alias.secret && mentions(source?.name ?? "", alias.name))) return null
    const portraitSource = row.portraitKey ?? null
    const kept = old && portraitSource && old.portraitSource === portraitSource && subjectKey(old) === subjectKey(subject)
    return { kind: subject.kind, id: subject.id, name: source?.name || (subject.kind === "character" ? "Personagem" : "NPC"), portraitSource, portraitKey: kept ? (old.portraitKey ?? null) : null }
}

/** O que os jogadores podem receber do texto do mestre: sem blocos dele, detalhes não compartilhados e apelidos secretos. */
async function publicContent(campaignId: string, draft: JournalEntryContent, session: ClientSession): Promise<JournalEntryContent> {
    const aliases = (draft.aliases ?? []).filter((alias) => !alias.secret)
    const secrets = secretNames(draft)
    if (secrets.some((name) => mentions(draft.title, name))) throw new DomainError(400, "O título contém um apelido secreto. Mude o título ou o apelido, ou deixe a entrada só para o mestre.", "INVALID_REFERENCE")
    const hide = (text: string) => hideAliases(text, secrets)
    // Texto simples: um link colado ali não pode levar o destino.
    const plain = (text: string) => withoutJournalLinks(publicText(text, secrets))
    const visible = publicText(draft.body, secrets)
    const details = sharedDetails(draft.details)
    const open = draft.relations.flatMap((relation) => (relation.hidden ? [] : [{ ...relation, label: hide(relation.label ?? ""), context: publicText(relation.context ?? "", secrets) }]))
    const theirs = await targetSecrets(campaignId, [visible, ...open.flatMap(({ label, context }) => [label, context])], session)
    const body = maskLabels(visible, theirs)
    const base = {
        title: draft.title,
        body,
        attachments: publicAttachments(draft.attachments, draft.body, body),
        tags: draft.tags.filter((tag) => hide(tag) === tag),
        aliases,
        details: details && mapDetailTexts(details, plain),
        // O contexto guarda os links, como o corpo: a leitura confere de novo os apelidos de quem ele cita e só então os retira.
        relations: open.map((relation) => relationOf({ ...relation, label: plainJournalText(maskLabels(relation.label, theirs)), context: maskLabels(relation.context, theirs) })),
    }
    return {
        ...draft,
        ...base,
        ...bodyIndex(base),
        // De onde o mestre tirou a criatura ou o item pode ser spoiler: fica só no texto dele.
        catalog: undefined,
        timeline: draft.timeline ? { order: draft.timeline.order, label: hide(draft.timeline.label ?? "") } : null,
    }
}

/** A ficha que os jogadores já conhecem, a menos que o nome dela tenha virado apelido secreto. */
const knownSubject = (subject: Subject, draft: JournalEntryContent): Subject => (subject && secretNames(draft).some((name) => mentions(subject.name ?? "", name)) ? null : subject)

/** A limpeza recusou o texto: numa entrada pendente, os jogadores continuam com o anterior até o mestre salvar. */
const unlessRefused = (error: unknown): null => {
    if (error instanceof DomainError && error.status === 400) return null
    throw error
}

/** A cópia que os jogadores já tinham, sem as relações que esta gravação ocultou ou excluiu: a recusa do texto não pode segurá-las. */
function heldCopy(was: JournalPublication, before: Before, next: JournalEntryContent): PublicCopy {
    const open = new Set(next.relations.flatMap((relation) => (relation.hidden ? [] : [relationKey(relation)])))
    const lost = new Set(before.draft.relations.map(relationKey).filter((key) => !open.has(key)))
    const relations = was.relations.filter((relation) => !lost.has(relationKey(relation)))
    if (relations.length === was.relations.length) return { publication: was, dirty: true, audience: { kind: "owner" }, dropped: null }
    return { publication: { ...was, relations, version: was.version + 1, publishedAt: new Date() }, dirty: true, audience: { kind: "visibility", before: before.visibility, after: before.visibility }, dropped: null }
}

const sameReaders = (a: Before["visibility"], b: Before["visibility"]) => a.mode === b.mode && [...a.memberIds].sort().join() === [...b.memberIds].sort().join()

/**
 * A cópia dos jogadores para o que vai ser gravado. `review`: o texto que o mestre aprovou numa proposta, sem abrir a entrada. Vale na hora, mas o
 * retrato que eles veem não muda. Numa entrada que já estava pendente, só o que a proposta mudou chega a eles, e ela continua pendente:
 * a aprovação não libera alterações antigas que ele ainda não salvou. `keepSubject`: o retrato que eles veem não muda nesta gravação.
 */
export async function nextPublication(campaignId: string, before: Before | null, next: Pick<JournalEntryDoc, "kind" | "draft" | "visibility">, session: ClientSession, { review = null, keepSubject = false }: { review?: JournalEntryContent | null; keepSubject?: boolean } = {}): Promise<PublicCopy> {
    const old = before?.publication ?? null
    const was = before && publicOf(before)
    const droppedBy = (kept: JournalPublication | null) => (old?.subject?.portraitKey && old.subject.portraitKey !== kept?.subject?.portraitKey ? old.subject.portraitKey : null)
    if (next.visibility.mode === "master") return { publication: null, dirty: false, audience: was ? { kind: "visibility", before: before!.visibility, after: null } : { kind: "owner" }, dropped: droppedBy(null) }

    const pending = review !== null && Boolean(was && before!.dirty)
    const held = was && before ? heldCopy(was, before, next.draft) : { publication: null, dirty: true, audience: { kind: "owner" as const }, dropped: null }
    const source = pending ? await approvedDraft(campaignId, was!, before!.draft, review, session).catch(unlessRefused) : next.draft
    if (!source) return held
    const readable = async () => {
        const content = await publicContent(campaignId, source, session)
        await requireSharedImages(campaignId, content.images, was && sameReaders(before!.visibility, next.visibility) ? was.images : [], session)
        return content
    }
    const content = pending ? await readable().catch(unlessRefused) : await readable()
    // O limite vale para o que os jogadores leem, já sem o que é só do mestre.
    if (!content || (pending && content.body.length > JOURNAL_LIMITS.body)) return held
    const subject = was && review ? knownSubject(was.subject, next.draft) : was && keepSubject ? was.subject : await subjectCopy(campaignId, next.draft, was?.subject, session)
    const built: JournalPublication = { ...content, kind: pending ? was!.kind : next.kind, subject, sealed: sealedOf(source), sharedFields: pending ? sharedInCopy(was!) : (next.draft.details?.shared ?? []).filter(canShareDetail), version: (old?.version ?? 0) + 1, publishedAt: new Date() }
    // Cópias de antes da DND-153 não dizem de que imagem vieram: o retrato delas não conta como mudança.
    const portrait = !was?.subject?.portraitKey || Boolean(was.subject.portraitSource)
    const changed = !was || readKey(was, portrait) !== readKey(built, portrait)
    // Mudou só o que é do mestre: a ordem da lista dos jogadores continua a mesma e ninguém é avisado.
    const publication = changed ? built : { ...built, version: was.version, publishedAt: was.publishedAt }
    const audience: JournalAudience = !changed && sameReaders(before!.visibility, next.visibility) ? { kind: "owner" } : { kind: "visibility", before: was ? before!.visibility : null, after: next.visibility }
    return { publication, dirty: pending, audience, dropped: droppedBy(publication) }
}

/**
 * Copia no storage o retrato que a entrada passou a mostrar e apaga o que ela deixou de usar. Roda depois do commit. Se falhar, a
 * entrada fica sem retrato para os jogadores, o mestre vê o aviso no cartão e salvar de novo repete a tentativa.
 */
export async function syncPortrait(campaignId: string, entryId: string, dropped: string | null = null): Promise<void> {
    if (dropped) await cleanup(dropped)
    let key: string | null = null
    try {
        const doc = await JournalEntries.findOne({ campaignId, _id: entryId, deletedAt: null }).select({ visibility: 1, "publication.subject": 1 }).lean<Pick<JournalEntryDoc, "publication" | "visibility">>()
        const subject = doc && publicOf(doc)?.subject
        if (!subject?.portraitSource || subject.portraitKey) return
        key = `campaigns/${campaignId}/journal/${randomUUID()}`
        await copyFile(subject.portraitSource, key)
        const saved = await JournalEntries.updateOne(
            { _id: entryId, deletedAt: null, "visibility.mode": { $ne: "master" }, "publication.subject.portraitSource": subject.portraitSource, "publication.subject.portraitKey": null },
            { $set: { "publication.subject.portraitKey": key } },
            // Não é uma edição do mestre: nem a revisão nem a data dele mudam.
            { timestamps: false },
        )
        if (!saved.modifiedCount) await cleanup(key)
    } catch (err) {
        logger.warn({ err, campaignId, entryId }, "Retrato da entrada do diário não copiado para os jogadores")
        if (key) await cleanup(key)
    }
}

/** Retratos e avisos de uma ou mais entradas, depois do commit. */
export async function settleChanges({ campaignId, ownerId }: { campaignId: string; ownerId: string }, changes: readonly EntryChange[], measured = false) {
    for (const { id, dropped } of changes) await syncPortrait(campaignId, id, dropped)
    const read = changes.filter((change) => change.audience.kind !== "owner")
    if (!read.length) return notifyJournal(campaignId, ownerId, { kind: "owner" })
    for (const { audience } of read) await notifyJournal(campaignId, ownerId, audience, measured)
}
