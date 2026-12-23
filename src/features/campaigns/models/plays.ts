import mongoose from "mongoose"
import type { NoteKind } from "../play/constants"
import type { PlayState } from "../play/types"

/** Partidas conduzidas pelo Escudo do Mestre (DND-131), só do mestre. Uma aberta por campanha. */
export type PlayDoc = Pick<PlayState, "current" | "scenes" | "clues"> & {
    _id: string
    campaignId: string
    sessionId: string
    /** Copiados no começo: a partida continua legível se a sessão sair do plano. */
    title: string
    chapter: string
    status: "open" | "closed"
    /** Cada versão do roteiro usada, com o resumo da sessão no plano; `null`: não havia roteiro. */
    versions: { version: number | null; at: number; summary: string }[]
    recordings: string[]
    operations: string[]
    revision: number
    startedAt: number
    endedAt: number | null
    createdBy: string
}
export type PlayNoteDoc = {
    /** Dado por quem escreveu: repetir o pedido não duplica. */
    _id: string
    campaignId: string
    playId: string
    kind: NoteKind
    text: string
    sceneId: string | null
    at: number
    revision: number
    removedAt: number | null
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const plays = () => collection<PlayDoc>("campaign_plays"),
    playNotes = () => collection<PlayNoteDoc>("campaign_play_notes")

export async function playIndexes() {
    await Promise.all([
        plays().createIndex({ campaignId: 1 }, { unique: true, partialFilterExpression: { status: "open" }, name: "one_open_play" }),
        plays().createIndex({ campaignId: 1, startedAt: -1 }),
        playNotes().createIndex({ campaignId: 1, playId: 1, at: 1 }),
    ])
}
