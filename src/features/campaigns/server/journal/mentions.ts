import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { accentInsensitivePattern } from "@/features/campaign-shared/journal/search"
import { nameKey } from "../../journal/aliases"
import { bodyImages, withBlockIds } from "../../journal/blocks"
import { JOURNAL_LIMITS, type JournalEntryKind } from "../../journal/constants"
import type { JournalMentionOption } from "../../journal/types"
import { JournalEntries, type JournalEntryContent, type JournalEntryDoc } from "../../models/journal"
import { Assets } from "../../models/media"
import { catalogEntities } from "./catalog"
import { linkTargets, mentionDtos } from "./dto"
import { knowledgeMatching, knownNames } from "./knowledge-view"
import { catalogRefs, rewriteCatalogRefs, rewriteJournalLinks, type CatalogRef } from "./markdown"
import { contentOf, journalVisibilityFilter, kindField, recentSort, type JournalViewer } from "./visibility"

/** Menções do diário (DND-125): busca do `@` e conferência das referências ao salvar. */

/**
 * Entradas para o `@`, por título ou apelido. O mestre encontra também pelos apelidos secretos; o jogador busca só no que
 * ele lê e nas identidades que lhe contaram. Sem termo, as mais recentes; `kinds` limita aos tipos que um campo aceita.
 */
export async function searchMentions(viewer: JournalViewer, query: string, kinds: readonly JournalEntryKind[] = []): Promise<JournalMentionOption[]> {
    const limit = JOURNAL_LIMITS.mentions
    const root = viewer.owner ? "draft" : "publication"
    const term = nameKey(query)
    const name = { $regex: accentInsensitivePattern(term), $options: "i" }
    const told = term && !viewer.owner ? await knowledgeMatching(viewer, term, "identity") : new Map<string, never>()
    const match = term ? { $and: [{ $or: [{ [`${root}.title`]: name }, { [`${root}.aliases.name`]: name }, ...(told.size ? [{ _id: { $in: [...told.keys()] } }] : [])] }] } : {}
    const docs = await JournalEntries.find({ ...journalVisibilityFilter(viewer), ...(kinds.length ? { [kindField(viewer)]: { $in: kinds } } : {}), ...match })
        .sort(recentSort(viewer))
        .limit(term ? 60 : limit)
        .select({ kind: 1, publication: 1, "draft.title": 1, "draft.aliases": 1, "draft.status": 1, "draft.subject": 1 })
        .lean<JournalEntryDoc[]>()
    const rank = (value: string) => {
        const key = nameKey(value)
        return key === term ? 0 : key.startsWith(term) ? 1 : key.includes(` ${term}`) ? 2 : key.includes(term) ? 3 : 9
    }
    const found = docs
        .map((doc) => {
            const content = contentOf(doc, viewer)!
            const title = rank(content.title)
            const alias = term ? [...(content.aliases ?? []).map(({ name }) => name), ...knownNames(told.get(String(doc._id)))].map((name) => ({ name, rank: rank(name) })).sort((a, b) => a.rank - b.rank)[0] : undefined
            return { doc, rank: Math.min(title, alias?.rank ?? 9), alias: alias && alias.rank < title ? alias.name : null }
        })
        .sort((a, b) => a.rank - b.rank)
        .slice(0, limit)
    const dtos = await mentionDtos(viewer, found.map((item) => item.doc))
    return found.map((item, index) => ({ ...dtos[index]!, alias: item.alias }))
}

/**
 * Menções novas ao catálogo têm de existir no tipo que dizem ter. O rótulo é o nome da entidade (ou o original): um link colado
 * não mostra um nome e abre outro.
 */
async function normalizeCatalog(body: string, before: JournalEntryContent | null, removed: Set<string>, session: ClientSession): Promise<string> {
    const keyOf = (ref: CatalogRef) => `${ref.type}:${ref.id}`
    const known = new Set(before ? catalogRefs(before.body).map(keyOf) : [])
    const added = catalogRefs(body).filter((ref) => !known.has(keyOf(ref)))
    if (!added.length) return body
    const entities = await catalogEntities(added, { session, active: true })
    return rewriteCatalogRefs(body, (ref, label) => {
        if (known.has(keyOf(ref))) return label
        const entity = entities.get(ref)
        if (entity) return [entity.name, entity.originalName].some((name) => name && nameKey(name) === nameKey(label)) ? label : entity.name
        if (label) removed.add(label)
        return null
    })
}

/**
 * Referências novas têm de existir nesta campanha ou no catálogo: a que não existe vira texto e o nome volta em `removed`. A que
 * já estava no texto fica, mesmo que o alvo tenha sido apagado depois.
 */
export async function normalizeBody(campaignId: string, body: string, before: JournalEntryContent | null, session: ClientSession): Promise<{ body: string; removed: string[] }> {
    const known = new Set(before ? linkTargets(before.body).entries : [])
    const added = [...new Set(linkTargets(body).entries)].filter((id) => !known.has(id))
    const alive = new Set(added.length ? (await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: added } }).select({ _id: 1 }).session(session).lean()).map((row) => String(row._id)) : [])
    const lost = new Set(added.filter((id) => !alive.has(id)))
    const removed = new Set<string>()
    const own = lost.size
        ? rewriteJournalLinks(body, (target, label) => {
              if ("noteId" in target) return `#diario-nota:${target.noteId}`
              if (!lost.has(target.entryId)) return `#diario:${target.kind ? `${target.kind}:` : ""}${target.entryId}`
              if (label) removed.add(label)
              return null
          })
        : body
    const kept = await normalizeCatalog(own, before, removed, session)
    const old = new Set(before ? bodyImages(before.body) : [])
    const images = bodyImages(kept).filter((id) => !old.has(id))
    if (images.length && (await Assets.countDocuments({ campaignId, status: "ready", mime: /^image\//, _id: { $in: images } }).session(session)) !== images.length) throw new DomainError(400, "Uma imagem do texto não está mais na biblioteca da campanha.", "INVALID_REFERENCE")
    return { body: withBlockIds(kept), removed: [...removed] }
}
