import { createHash, randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import type { AnalysisAlert, Nature } from "../../analysis/constants"
import { items, type AnalysisDoc, type Evidence, type ItemDoc } from "../../models/session-analysis"

/** Item gerado por uma etapa, antes de virar documento (DND-103). */
export type Draft = {
    section: string
    /** Identidade própria (feito objetivo, entidade da wiki); ausente = a evidência identifica. */
    identity?: string
    /** Item já aprovado que esta proposta repete. */
    fingerprint?: string
    nature?: Nature
    machine: Record<string, unknown>
    evidence: Evidence[]
    alerts: AnalysisAlert[]
}

export const hashOf = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32)
/** Falas e trechos escritos citados: o instante da mesa, sozinho, não identifica um acontecimento. */
const linesOf = (evidence: Evidence[]) => [...new Set(evidence.flatMap((e) => e.ref ?? e.lineId ?? []))].sort()
export function fingerprintOf(draft: Draft) {
    if (draft.fingerprint) return draft.fingerprint
    if (draft.identity) return hashOf(draft.section, draft.identity)
    const cited = linesOf(draft.evidence)
    return cited.length ? hashOf(draft.section, cited) : hashOf(draft.section, draft.machine)
}

/** O nome identifica pessoas, lugares e coisas; o acontecimento pode voltar com outro título (DND-132). */
const isEvent = (section: string, machine: Record<string, unknown>) => section === "entry" && machine.kind === "event"
/** Mesmo item gerado de novo: metade ou mais das falas citadas em comum, na mesma seção. */
function overlaps(item: ItemDoc, draft: Draft) {
    if (item.section !== draft.section) return false
    if (draft.identity && !(isEvent(draft.section, draft.machine) && isEvent(item.section, item.machine))) return false
    const before = linesOf(item.evidence),
        after = linesOf(draft.evidence)
    const shared = after.filter((id) => before.includes(id)).length
    return shared > 0 && shared * 2 >= new Set([...before, ...after]).size
}
/** Destaque com imagem conta como mexido: a ilustração foi feita para aquele texto. */
export const touched = (item: Pick<ItemDoc, "status" | "edit" | "image" | "manual" | "applied" | "became">) => item.status !== "pending" || !!item.edit || !!item.image || !!item.manual || !!item.applied || !!item.became

/**
 * Grava os itens de uma etapa na transação dela. O que o mestre editou, aprovou ou rejeitou nunca é reescrito nem
 * apagado; o pendente sem edição acompanha a nova geração, mantendo o id e quem vê.
 */
export async function saveItems(analysis: AnalysisDoc, stage: string, group: ItemDoc["group"], drafts: Draft[], session: ClientSession) {
    const now = Date.now()
    const existing = await items().find({ session: analysis._id, stage }, { session }).toArray()
    const free = new Map(existing.map((item) => [item._id, item]))
    const used = new Set(existing.map((item) => item.fingerprint))
    // O resumo abre o grupo: os pontos, gravados por outra etapa, vêm depois dele.
    const first = stage === "points" ? 1 : 0
    const rows = drafts.map((draft, i) => ({ draft, order: first + i, fingerprint: fingerprintOf(draft), item: undefined as ItemDoc | undefined }))
    const take = (row: (typeof rows)[number], match: (item: ItemDoc) => boolean) => {
        row.item ??= [...free.values()].find(match)
        if (row.item) free.delete(row.item._id)
    }
    // Primeiro as identidades iguais, depois as semelhantes: um item parecido não toma o lugar do idêntico.
    for (const row of rows) take(row, (item) => item.fingerprint === row.fingerprint)
    for (const row of rows) if (!row.item) take(row, (item) => overlaps(item, row.draft))

    const obsolete = [...free.values()].filter((item) => !touched(item)).map((item) => item._id)
    if (obsolete.length) await items().deleteMany({ _id: { $in: obsolete } }, { session })
    for (const { draft, order, item, fingerprint } of rows) {
        const fields = { section: draft.section, order, machine: draft.machine, evidence: draft.evidence, alerts: draft.alerts, updatedAt: now }
        if (item) {
            if (touched(item)) continue
            if (hashOf(item.machine, item.evidence, item.alerts, item.order, item.nature) === hashOf(draft.machine, draft.evidence, draft.alerts, order, draft.nature)) continue
            await items().updateOne(
                { _id: item._id, status: "pending", edit: { $exists: false }, image: { $exists: false } },
                { $set: { ...fields, ...(draft.nature ? { nature: draft.nature } : {}) }, ...(draft.nature ? {} : { $unset: { nature: 1 } }), $inc: { revision: 1 } },
                { session },
            )
            continue
        }
        // Dois itens com a mesma evidência na mesma seção são itens diferentes: o sufixo os separa.
        let unique = fingerprint
        for (let n = 2; used.has(unique); n++) unique = `${fingerprint}:${n}`
        used.add(unique)
        await items().insertOne(
            {
                _id: randomUUID(),
                session: analysis._id,
                campaignId: analysis.campaignId,
                group,
                stage,
                fingerprint: unique,
                ...(draft.nature ? { nature: draft.nature } : {}),
                status: "pending",
                visibility: { mode: "master", memberIds: [] },
                revision: 1,
                ...fields,
            },
            { session },
        )
    }
}
