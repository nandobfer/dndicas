import { createHash } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { emptyClosing, paragraphsOf } from "../../play/closing"
import { MemberModel } from "../../models"
import { JournalNotes, type JournalNoteDoc } from "../../models/journal"
import { playNotes } from "../../models/plays"
import type { EvidenceOrigin } from "../../analysis/origins"
import type { Evidence } from "../../models/session-analysis"
import { userLabels } from "../dto"
import { withoutJournalLinks } from "../journal/markdown"
import type { AnalysisSource } from "./source"

/**
 * O que o mestre escreveu ou autorizou (DND-132). O resumo e os fatos do Escudo comprovam; as anotações só dão contexto e são lidas à
 * parte, para que nada delas apareça num texto que pode ser publicado.
 */
export interface Written {
    from: Exclude<EvidenceOrigin, "manual">
    ref: string
    at: number
    text: string
    author?: string
}
export const writtenEvidence = ({ from, ref, at }: Written): Evidence => ({ lineId: null, at, from, ref })

/** Notas do diário que o mestre pode usar: as dele e as que um jogador compartilhou com ele. */
export const sharedNoteFilter = (campaignId: string, ownerMemberId: string) => ({ campaignId, $or: [{ memberId: ownerMemberId }, { sharedWithMaster: true }] })

export async function loadWritten({ campaignId, play, endedAt }: Pick<AnalysisSource, "campaignId" | "play" | "endedAt">, session: ClientSession | null = null): Promise<{ proven: Written[]; context: Written[] }> {
    if (!play) return { proven: [], context: [] }
    const closing = play.closing ?? emptyClosing()
    const [notes, owner] = await Promise.all([
        playNotes().find({ campaignId, playId: play._id, removedAt: null }, { session: session ?? undefined }).sort({ at: 1, _id: 1 }).toArray(),
        closing.shared.length ? MemberModel.findOne({ campaignId, role: "owner" }).select({ _id: 1 }).session(session).lean() : null,
    ])
    // A escolha é conferida de novo: quem deixou de compartilhar, ou saiu, não é mais lido.
    const shared = owner ? await JournalNotes.find({ ...sharedNoteFilter(campaignId, String(owner._id)), _id: { $in: closing.shared.map((id) => new mongoose.Types.ObjectId(id)) } }).session(session).lean<JournalNoteDoc[]>() : []
    const members = await MemberModel.find({ campaignId, status: "joined", _id: { $in: shared.map((note) => note.memberId) } }).select({ userId: 1, role: 1 }).session(session).lean()
    const labels = await userLabels(members.map((member) => member.userId))
    const authors = new Map(members.map((member) => [String(member._id), member.role === "owner" ? null : (labels.get(member.userId)?.name ?? "Jogador")]))
    const plain = (text: string) => withoutJournalLinks(text).trim()
    const written = ({ _id: id, at, text }: (typeof notes)[number], from: "fact" | "note"): Written => ({ from, ref: `n:${id}`, at, text: plain(text) })
    return {
        proven: [
            ...paragraphsOf(plain(closing.summary)).map((text): Written => ({ from: "summary", ref: `s:${createHash("sha256").update(text).digest("hex").slice(0, 24)}`, at: endedAt, text })),
            ...notes.filter((note) => note.kind === "fact" && !closing.without.includes(note._id)).map((note) => written(note, "fact")),
        ].filter(({ text }) => text),
        context: [
            ...notes.filter((note) => note.kind === "note" && closing.notes.includes(note._id)).map((note) => written(note, "note")),
            ...shared.flatMap((note): Written[] => {
                const author = authors.get(note.memberId)
                return author === undefined ? [] : [{ from: "shared", ref: `j:${note._id}`, at: endedAt, text: [note.title, plain(note.body)].filter(Boolean).join(". "), ...(author ? { author } : {}) }]
            }),
        ].filter(({ text }) => text),
    }
}
