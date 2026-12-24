import type { ClientSession } from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import type { KnowledgeSessionDto } from "../../journal/knowledge"
import { plays, type PlayDoc } from "../../models/plays"
import { sessions, type Recording } from "../../models/recordings"
import { analyses } from "../../models/session-analysis"
import { publicWhen, type PlayWhen } from "../../play/when"
import type { JournalViewer } from "./visibility"

/** Uma sessão jogada: a partida com as gravações dela ou uma gravação solta (DND-142). `id` é o da análise, como em `analysis/source.ts`. */
export interface CampaignSession {
    id: string
    /** A partida registrada; ausente numa gravação solta. */
    play?: string
    startedAt: number
    /** Data incerta: só vale sem gravação. */
    when?: PlayWhen
    /** Vem do plano: só do mestre. */
    title: string
    /** Primeira gravação dela que o grupo pode ouvir. */
    shared: string | null
}
export interface CampaignSessions {
    /** Da mais recente para a mais antiga. */
    list: CampaignSession[]
    /** Pelo id da análise, da partida ou de uma gravação. */
    of: (id: string | null | undefined) => CampaignSession | undefined
}

/** Todas as sessões da campanha em três consultas, para ligar entradas e descobertas a elas sem uma busca por item. */
export async function campaignSessions(campaignId: string, session?: ClientSession): Promise<CampaignSessions> {
    const scope = { instance: deployment("livekit").instance, campaignId }
    const played = await plays().find({ campaignId }, { session }).project<Pick<PlayDoc, "_id" | "analysisId" | "recordings" | "startedAt" | "when" | "title">>({ analysisId: 1, recordings: 1, startedAt: 1, when: 1, title: 1 }).sort({ startedAt: 1, _id: 1 }).toArray()
    const recorded = await sessions().find({ ...scope, open: false }, { session }).project<Pick<Recording, "_id" | "startedAt" | "visibility">>({ startedAt: 1, visibility: 1 }).toArray()
    const analyzed = new Set((await analyses().find({ campaignId }, { session }).project<{ _id: string }>({ _id: 1 }).sort({ createdAt: 1, _id: 1 }).toArray()).map((row) => row._id))
    const recordings = new Map(recorded.map((row) => [row._id, row]))
    const taken = new Set(played.flatMap((play) => play.analysisId ?? []))
    const byId = new Map<string, CampaignSession>()
    const list: CampaignSession[] = []
    const add = (item: CampaignSession, ids: string[]) => {
        list.push(item)
        for (const id of ids) if (!byId.has(id)) byId.set(id, item)
    }
    for (const play of played) {
        const own = play.recordings.flatMap((id) => recordings.get(id) ?? [])
        // Sem análise fixada, o mesmo critério de `analysisIdOf`: a gravação já analisada, a primeira livre ou a própria partida.
        const free = play.recordings.filter((id) => !taken.has(id))
        const id = play.analysisId ?? [...analyzed].find((analysis) => free.includes(analysis)) ?? free[0] ?? play._id
        add(
            {
                id,
                play: play._id,
                startedAt: Math.min(play.startedAt, ...own.map((row) => row.startedAt)),
                ...(play.when && !own.length ? { when: play.when } : {}),
                title: play.title,
                shared: own.find((row) => row.visibility === "campaign")?._id ?? null,
            },
            [id, play._id, ...play.recordings],
        )
    }
    for (const row of recorded) if (!byId.has(row._id)) add({ id: row._id, startedAt: row.startedAt, title: "", shared: row.visibility === "campaign" ? row._id : null }, [row._id])
    return { list: list.sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? 1 : -1)), of: (id) => (id ? byId.get(id) : undefined) }
}

/** A data como o leitor pode saber: o texto de uma data incerta é do mestre. */
export const sessionDto = (viewer: Pick<JournalViewer, "owner">, { id, startedAt, when }: CampaignSession): KnowledgeSessionDto => ({ id, startedAt, ...(when ? { when: viewer.owner ? when : publicWhen(when) } : {}) })
