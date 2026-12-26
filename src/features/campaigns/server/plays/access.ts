import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { playNotes, plays, type PlayDoc, type PlayNoteDoc } from "../../models/plays"
import type { PlayNote, PlayState } from "../../play/types"
import type { SessionVersionDoc } from "../../models/session-prep"
import type { PrepBlock } from "../../session-prep/types"
import { routeScenes } from "../../session-routes/effective"
import type { Route } from "../../session-routes/types"
import { loadPrepVersion } from "../session-prep/versions"
import { paceOf } from "./pacing"

export const playMissing = () => new DomainError(404, "Partida não encontrada.", "NOT_FOUND")
export const playConflict = () => new DomainError(409, "Isto mudou em outra janela. Confira como está agora e tente de novo.", "REVISION_CONFLICT")
export const playClosed = () => new DomainError(409, "Esta partida já foi encerrada.", "PLAY_CLOSED")
export const playOpen = () => new DomainError(409, "Já há uma partida em andamento nesta campanha. Encerre-a antes de começar outra.", "PLAY_OPEN")

export async function loadPlay(campaignId: string, id: string, session?: ClientSession): Promise<PlayDoc> {
    const play = await plays().findOne({ _id: id, campaignId }, { session })
    if (!play) throw playMissing()
    return play
}
export interface UsedScript {
    scenes: SessionVersionDoc["scenes"]
    blocks: readonly PrepBlock[]
    /** O caminho da partida (DND-175). Ausente: o roteiro como ele é. */
    route?: Route
}
/** Cada cena como o caminho a deixa. */
export const routeIn = (script: UsedScript) => script.route && routeScenes(script, script.route)
/** O roteiro que a partida usou por último; vazio quando não havia roteiro ou a sessão não estava no plano. */
export async function usedScript(play: Pick<PlayDoc, "campaignId" | "sessionId" | "versions">, session?: ClientSession): Promise<UsedScript> {
    const version = play.versions.at(-1)?.version ?? null
    return version === null || play.sessionId === null ? { scenes: [], blocks: [] } : loadPrepVersion(play.campaignId, play.sessionId, version, session)
}
export const noteOf = ({ _id: id, kind, text, sceneId, at, revision }: PlayNoteDoc): PlayNote => ({ id, kind, text, sceneId, at, revision })
export async function loadNotes(campaignId: string, playId: string, session?: ClientSession): Promise<PlayNote[]> {
    return (await playNotes().find({ campaignId, playId, removedAt: null }, { session }).sort({ at: 1, _id: 1 }).toArray()).map(noteOf)
}
export const stateOf = (play: PlayDoc, notes: PlayNote[]): PlayState => {
    const { current, scenes, clues } = play
    const pace = paceOf(play)
    return { current, scenes, clues, notes, ...(pace ? { pace } : {}) }
}
