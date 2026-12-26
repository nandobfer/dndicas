import mongoose from "mongoose"
import type { HistoryStage } from "../history/constants"
import type { HistoryItem } from "../history/types"
import type { Metered } from "../preparation-telemetry-catalog"
import type { StructureFailure, StructureState } from "../structure/constants"
import type { StructureConfig } from "./structure"

/**
 * Reconstrução do histórico (DND-145), só do mestre. Uma por campanha: atualizar é outra rodada sobre a mesma proposta. Nada daqui
 * entra no diário, nas partidas ou no plano antes da aprovação.
 */
export type HistoryConfig = {
    /** Versão de cada material usada nesta rodada: a origem dos trechos aponta para ela. */
    materials: StructureConfig["materials"]
    /** Ler o que o diário já conta. */
    journal: boolean
    /** Partidas, com o resumo e a análise delas. */
    plays: string[]
    /** Gravações analisadas sem partida. */
    analyses: string[]
    /** Notas do mestre ou compartilhadas com ele, escolhidas uma a uma. */
    notes: string[]
}

export type HistoryDoc = {
    /** A própria campanha. */
    _id: string
    instance: string
    ownerId: string
    config: HistoryConfig
    /** `future`: só a sugestão da próxima preparação. */
    mode: "build" | "future"
    state: StructureState
    failure?: StructureFailure
    /** Avança quando a proposta muda por uma rodada ou começa outra; cada item tem a revisão dele. */
    revision: number
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    /** Continuar de onde parou é a mesma rodada. Separa o gasto de cada uma. */
    round: number
    progress: { stage: HistoryStage; done: number; total: number }
    /** Páginas dos materiais que não estavam lidas. */
    gaps: { materialId: string; parts: number }[]
    /** Fontes escolhidas que não existem mais ou deixaram de ser acessíveis. */
    missing: number
    /** Fatos que não couberam. */
    trimmed: number
    /** Rodada que já guardou uma cópia do plano antes de mudá-lo. */
    saved?: number
    attempts: number
    next: number
    claim?: string
    until?: number
    startedAt: number
    updatedAt: number
    finishedAt?: number
    /** Só para a coleta (DND-147). */
    metered?: Metered
}

export type HistoryItemDoc = Omit<HistoryItem, "id"> & {
    _id: string
    campaignId: string
    /** Posição na lista da proposta. */
    pos: number
    updatedAt: number
}

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const histories = () => collection<HistoryDoc>("campaign_histories"),
    historyItems = () => collection<HistoryItemDoc>("campaign_history_items")

/** Auditoria da retirada de uma sessão importada: é o que resta da data dela (DND-179). O índice parcial e a consulta usam o mesmo filtro. */
const WITHDRAWN_SESSION = { collectionName: "HistoricoCampanha", "details.depois.action": "retirar", "details.depois.kind": "session" }
export const withdrawnSessionOf = (campaignId: string) => ({ ...WITHDRAWN_SESSION, documentId: campaignId })

export async function historyIndexes() {
    await Promise.all([
        histories().createIndex({ instance: 1, state: 1, next: 1 }),
        historyItems().createIndex({ campaignId: 1, pos: 1 }),
        historyItems().createIndex({ campaignId: 1, "applied.entry.id": 1 }),
        // A trilha é do site inteiro e o modelo dela é do core: aqui entram só as retiradas, sem pesar nas outras gravações.
        mongoose.connection.collection("auditlogs").createIndex({ documentId: 1 }, { partialFilterExpression: WITHDRAWN_SESSION, name: "campaign_session_withdrawn" }),
    ])
}
