import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { HIDDEN_ALIAS, hideAliases, mentions } from "../../journal/aliases"
import { bodyImages, hasHiddenMarker, hasRevealable, hiddenCitations, setBlockRevealed, setTaskChecked, withoutHiddenBlocks, withoutUnusedDefinitions } from "../../journal/blocks"
import type { JournalBlockAction } from "../../journal/schema"
import { JournalEntries, type JournalEntryContent, type JournalEntryDoc, type JournalSealed } from "../../models/journal"
import { missing } from "../access"
import { bodyIndex, targetSecrets } from "./dto"
import { conflict, entryChanged, entryResult, ownerTransaction } from "./entries"
import { rewriteJournalLinks, unlinkLabels } from "./markdown"

/**
 * Blocos do texto no servidor (DND-125): o que é privado sai do corpo antes de ele virar publicação, e "Revelar" parte do
 * texto já publicado, sem levar junto outras edições do rascunho.
 */

/** Texto que os jogadores podem receber: sem blocos do mestre, sem apelidos secretos e sem links que os denunciem. */
export function publicText(text: string, secrets: string[]): string {
    const visible = withoutHiddenBlocks(text)
    if (hasHiddenMarker(visible)) throw new DomainError(400, "Um bloco privado está num formato que não dá para retirar com segurança. Refaça o bloco pela barra do editor antes de publicar.", "HIDDEN_BLOCK")
    if (!secrets.length) return visible
    // "[oculto]" ligado a uma identidade diria quem é: o link cai junto com o nome.
    return hideAliases(withoutUnusedDefinitions(unlinkLabels(visible, (label) => secrets.some((name) => mentions(label, name)))), secrets)
}

/** Rótulo que é apelido secreto do próprio alvo vira `[oculto]`, com o link: a leitura põe o título publicado no lugar. */
export const maskLabels = (text: string, secretsOf: Map<string, string[]>) =>
    secretsOf.size
        ? rewriteJournalLinks(text, (target, label) => {
              const href = "noteId" in target ? `#diario-nota:${target.noteId}` : `#diario:${target.kind ? `${target.kind}:` : ""}${target.entryId}`
              const secrets = "entryId" in target ? (secretsOf.get(target.entryId) ?? []) : []
              return secrets.some((name) => mentions(label, name)) ? { label: HIDDEN_ALIAS, href } : href
          })
        : text

/** Anexos sem os que um bloco oculto cita, a menos que a imagem também apareça no texto visível: o código solto nele não conta. */
export function publicAttachments(attachments: string[], body: string, visible: string): string[] {
    const hidden = hiddenCitations(body)
    const shown = new Set(bodyImages(visible))
    return attachments.filter((id) => shown.has(id.toLowerCase()) || !hidden(id))
}

export const secretNames = (content: Pick<JournalEntryContent, "aliases">) => (content.aliases ?? []).flatMap((alias) => (alias.secret ? [alias.name] : []))
export const sealedOf = (draft: JournalEntryContent): JournalSealed | null => (hasRevealable(draft.body) ? { body: draft.body, secrets: secretNames(draft), attachments: [...draft.attachments] } : null)

/** Revela, oculta de novo ou marca uma tarefa no texto salvo, sem abrir o editor. */
export async function changeBlock(campaignId: string, userId: string, entryId: string, revision: number, action: JournalBlockAction) {
    if (!mongoose.isObjectIdOrHexString(entryId)) throw missing()
    const { viewer, doc, published } = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const doc = await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
        if (!doc) throw missing()
        if (doc.revision !== revision) throw conflict()
        const set: Record<string, unknown> = { updatedBy: userId }
        const publication = doc.publication
        const change = (body: string) => (action.action === "task" ? setTaskChecked(body, action.index, action.checked) : setBlockRevealed(body, action.blockId, action.action === "reveal"))
        const draftBody = change(doc.draft.body)
        const sealedBody = action.action !== "task" && publication?.sealed ? change(publication.sealed.body) : null
        if (draftBody === null && sealedBody === null) throw new DomainError(404, "Este trecho não está mais no texto. Atualize e tente de novo.", "NOT_FOUND")
        if (draftBody !== null) {
            const { search, refs, images } = bodyIndex({ ...doc.draft, body: draftBody })
            Object.assign(set, { "draft.body": draftBody, "draft.search": search, "draft.refs": refs, "draft.images": images })
        }
        if (publication?.sealed && sealedBody !== null) {
            const secrets = [...new Set([...publication.sealed.secrets, ...secretNames(doc.draft)])]
            const visible = publicText(sealedBody, secrets)
            const body = maskLabels(visible, await targetSecrets(viewer.campaignId, visible, session))
            const attachments = publicAttachments(publication.sealed.attachments, sealedBody, visible)
            const { search, refs, images } = bodyIndex({ ...publication, body, attachments })
            Object.assign(set, { "publication.body": body, "publication.search": search, "publication.refs": refs, "publication.images": images, "publication.attachments": attachments, "publication.sealed": { ...publication.sealed, body: sealedBody } })
        } else if (publication) {
            // Marcou uma tarefa ou mexeu num bloco que só existe no rascunho: os jogadores veem ao publicar.
            set.dirty = true
        }
        const updated = await JournalEntries.updateOne({ _id: entryId, revision }, { $set: set, $inc: { revision: 1 } }, { session })
        if (!updated.modifiedCount) throw conflict()
        return { viewer, doc, published: sealedBody !== null }
    })
    await entryChanged(viewer, entryId, { reveal: "revelar", hide: "ocultar", task: "tarefa" }[action.action], published ? doc.visibility : null)
    return { ...(await entryResult(campaignId, userId, entryId)), published }
}
