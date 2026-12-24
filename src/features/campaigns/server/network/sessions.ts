import type { ClientSession } from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import type { JournalSource } from "../../models/journal"
import { sourceSession } from "../../journal/sources"
import { plays, type PlayDoc } from "../../models/plays"
import { sessions, type Recording } from "../../models/recordings"
import type { NetworkMomentDto, NetworkSessionDto } from "../../network/types"
import { publicWhen } from "../../play/when"
import { campaignRoutes } from "../../routes"
import { recordingLink } from "../journal/dto"
import type { JournalViewer } from "../journal/visibility"

/**
 * As sessões que dão a ordem da rede (DND-139): cada partida com as gravações dela, e cada gravação solta. O jogador só conhece as que têm
 * uma gravação compartilhada com ele, e o id que recebe é o dessa gravação.
 */
export interface NetworkNight {
    dto: NetworkSessionDto
    /** Para ordenar: começa no que veio primeiro, a partida ou uma gravação. */
    startedAt: number
    /** O que uma relação grava quando o mestre escolhe esta sessão. */
    source: JournalSource
    /** Análises desta sessão, por onde as épocas do diário a conhecem. */
    analyses: ReadonlySet<string>
    /** Gravações que o leitor pode abrir. */
    open: ReadonlySet<string>
    link: string
}
export interface Nights {
    /** Da mais antiga à mais nova. */
    list: NetworkNight[]
    /** Pelo id de qualquer partida ou gravação. */
    of: (source: JournalSource | null | undefined) => NetworkNight | null
    byId: (id: string) => NetworkNight | null
}

type Play = Pick<PlayDoc, "_id" | "title" | "startedAt" | "recordings" | "when" | "analysisId">
type Tape = Pick<Recording, "_id" | "startedAt" | "visibility">

export async function loadNights(viewer: Pick<JournalViewer, "campaignId" | "owner">, session?: ClientSession): Promise<Nights> {
    const { campaignId, owner } = viewer
    const played = await plays().find({ campaignId }, { session }).project<Play>({ title: 1, startedAt: 1, recordings: 1, when: 1, analysisId: 1 }).sort({ startedAt: 1, _id: 1 }).toArray()
    const taped = await sessions().find({ instance: deployment("livekit").instance, campaignId, open: false }, { session }).project<Tape>({ startedAt: 1, visibility: 1 }).sort({ startedAt: 1, _id: 1 }).toArray()
    const tapes = new Map(taped.map((tape) => [tape._id, tape]))
    const grouped = new Set(played.flatMap((play) => play.recordings))
    // Trocar as gravações de uma partida não troca a análise dela.
    const analysed = new Map(played.flatMap((play) => (play.analysisId ? [[play.analysisId, play._id] as const] : [])))
    const night = (play: Play | null, own: Tape[]): [string[], NetworkNight][] => {
        const open = own.filter((tape) => owner || tape.visibility === "campaign")
        if (!owner && !open.length) return []
        const startedAt = Math.min(...own.map((tape) => tape.startedAt), ...(play ? [play.startedAt] : []))
        // A gravação que o grupo ouve vem antes: é por ela que o jogador reconhece a sessão.
        const tape = open.find((row) => row.visibility === "campaign") ?? open[0]
        const when = play?.when && !own.length ? (owner ? play.when : publicWhen(play.when)) : undefined
        const dto: NetworkSessionDto = { id: owner && play ? play._id : tape!._id, startedAt: owner ? startedAt : tape!.startedAt, ...(when ? { when } : {}), ...(owner && play?.title ? { title: play.title } : {}) }
        const source: JournalSource = tape ? { kind: "recording", recordingId: tape._id, at: null, lineId: null } : { kind: "play", playId: play!._id, at: null, lineId: null }
        const analyses = new Set([...(play ? [play._id, ...(play.analysisId ? [play.analysisId] : []), ...play.recordings] : []), ...own.map((row) => row._id)].filter((id) => !analysed.has(id) || analysed.get(id) === play?._id))
        const link = tape ? recordingLink(campaignId, tape._id, null) : campaignRoutes.analysis(campaignId, play!._id)
        return [[[...(play ? [play._id] : []), ...own.map((row) => row._id)], { dto, startedAt, source, analyses, open: new Set(open.map((row) => row._id)), link }]]
    }
    const found = [...played.flatMap((play) => night(play, play.recordings.flatMap((id) => tapes.get(id) ?? []))), ...taped.flatMap((tape) => (grouped.has(tape._id) ? [] : night(null, [tape])))]
    const byId = new Map(found.flatMap(([ids, item]) => ids.map((id) => [id, item] as const)))
    const list = found.map(([, item]) => item).sort((a, b) => a.startedAt - b.startedAt || (a.dto.id < b.dto.id ? -1 : 1))
    const known = new Map(list.map((item) => [item.dto.id, item]))
    return { list, of: (source) => (source ? (byId.get(sourceSession(source)) ?? null) : null), byId: (id) => known.get(id) ?? null }
}

/** O começo ou o fim de uma ligação. O instante só vai quando o leitor pode abrir aquela gravação. */
export function momentDto(campaignId: string, nights: Nights, source: JournalSource | null | undefined): NetworkMomentDto | null {
    const night = nights.of(source)
    if (!night || !source) return null
    return { session: night.dto.id, link: source.kind === "recording" && night.open.has(source.recordingId) ? recordingLink(campaignId, source.recordingId, source.at ?? null) : night.link }
}
