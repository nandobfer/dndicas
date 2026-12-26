import mongoose from "mongoose"
import type { AdaptRecord } from "../play/adapt"
import type { PlayClosing, PlayOrigin } from "../play/closing"
import type { NoteKind } from "../play/constants"
import type { PlayState } from "../play/types"
import type { PlayWhen } from "../play/when"

/**
 * `plan`: a versão do plano inteiro naquele momento (DND-133). Ausente nas partidas de antes dela; `null`, o plano estava vazio.
 * `sessionId`: a sessão do plano a que a versão pertence, guardada quando a partida encerrada é ligada a outra (DND-180). Ausente: a da partida.
 * `adapted`: o ajuste que criou esta versão (DND-178); `undone`: ele já foi desfeito.
 */
export type PlayVersion = { version: number | null; at: number; summary: string; plan?: number | null; sessionId?: string | null; adapted?: AdaptRecord; undone?: true }

/** Sessões jogadas, conduzidas pelo Escudo do Mestre (DND-131), registradas depois (DND-132) ou reconstruídas do histórico (DND-145). Só do mestre. Uma aberta por campanha. */
export type PlayDoc = Pick<PlayState, "current" | "scenes" | "clues" | "pace"> & {
    _id: string
    campaignId: string
    /** Sessão do plano; `null`: o que se jogou não estava planejado. */
    sessionId: string | null
    /** Ausente nas partidas de antes da DND-132, todas do Escudo. */
    origin?: PlayOrigin
    /** Copiados no começo: a partida continua legível se a sessão sair do plano. */
    title: string
    chapter: string
    status: "open" | "closed"
    /** Cada versão do roteiro usada, com o resumo da sessão no plano; `null`: não havia roteiro. */
    versions: PlayVersion[]
    recordings: string[]
    /** O que o mestre entregou à revisão. Ausente até ele preencher. */
    closing?: PlayClosing
    /** Análise desta partida, fixada na primeira vez: trocar as gravações não troca a revisão. */
    analysisId?: string
    /** Encerrada e ainda não entregue à análise: a fila espera as transcrições. Limpo na mesma transação que a enfileira. */
    analyze?: string
    operations: string[]
    revision: number
    startedAt: number
    /** Data incerta de uma sessão reconstruída (DND-145). Ausente: a data é exata. */
    when?: PlayWhen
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
        plays().createIndex({ campaignId: 1, recordings: 1 }),
        plays().createIndex({ analyze: 1 }, { sparse: true }),
        plays().createIndex({ analysisId: 1 }, { unique: true, partialFilterExpression: { analysisId: { $exists: true } }, name: "one_play_per_analysis" }),
        playNotes().createIndex({ campaignId: 1, playId: 1, at: 1 }),
    ])
}
