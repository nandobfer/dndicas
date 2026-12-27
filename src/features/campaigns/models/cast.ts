import mongoose from "mongoose"
import type { CastAsked, CastControl, CastDoubt, CastFix, CastImage, CastPlace, CastSheet, CastSlot, CastToken, CastTrace, SheetIssue } from "../cast/types"
import type { PrepRef } from "../session-prep/schema"
import type { Metered } from "../preparation-telemetry-catalog"

/**
 * Elenco da sessão (DND-135), só do mestre: um documento por participante do roteiro, com as escolhas, as fichas que ele virou e o
 * andamento. O próprio participante é o item da fila. As fichas em si são `campaign_npcs`.
 */
export type CastMemberDoc = {
    _id: string
    campaignId: string
    instance: string
    ownerId: string
    sessionId: string
    key: string
    name: string
    ref: PrepRef | null
    person: boolean
    among: string[]
    places: CastPlace[]
    order: number
    /** Ainda está no roteiro. Quem saiu continua aqui enquanto tiver ficha. */
    listed: boolean
    /** Saiu do roteiro de agora, mas a partida em andamento usa uma versão que o cita: fica guardado para ela. */
    played?: { play: string; key: string } | null
    /** Quantidade no roteiro; `count` é a do mestre, quando ele muda. */
    scripted: number
    count: number | null
    /** Registro do mundo: a própria pessoa ou, no grupo, só quem ele cita. */
    entryId: string | null
    /** O roteiro foi ligado a um registro sem ficha quando a linha já tinha uma: preparar liga as duas. */
    owes?: boolean
    /** Sem registro, cria um ao preparar. */
    keep: boolean
    doubt: CastDoubt | null
    /** O mestre decidiu quem é e de onde vem: o roteiro não muda mais isso. */
    chosen: boolean
    /** O mestre disse que não é ninguém do mundo: o nome igual não o liga a um registro. */
    other: boolean
    slots: CastSlot[]
    /** Maior número de vaga que já teve ficha, mesmo que ela tenha saído. */
    issued?: number
    hp: "average" | "roll"
    sheet: CastSheet
    image: CastImage
    token: CastToken
    control: CastControl
    /** A ficha como foi escrita da última vez, sem o que o mestre mudou depois. */
    written: Record<string, unknown> | null
    trace: CastTrace[]
    warnings: string[]
    /** As contas que não fecham, com os números (DND-181). Ausente nas fichas de antes: `warnings` diz as mesmas em texto. */
    issues?: SheetIssue[]
    /** Conflitos que o mestre decidiu, por `issueId`. */
    resolved?: string[]
    fix?: CastFix
    /** Versão nova do que o mestre tinha mudado. */
    suggestion: Record<string, unknown> | null
    /** Escrita pela IA e ainda não conferida. Conferir é opcional e não segura a sessão. */
    review: boolean
    /** Muda a cada ação do mestre e a cada fim de etapa. */
    revision: number
    /** Troca a cada pedido à IA: refazer sem orientação nova precisa de outro texto. */
    round: number
    asked?: CastAsked[]
    busy: boolean
    attempts: number
    next: number
    claim?: string
    until?: number
    /** Só para a coleta (DND-147). */
    metered?: Metered
    updatedAt: number
}

export const castMembers = () => mongoose.connection.collection<CastMemberDoc>("campaign_cast_members")

export async function castIndexes() {
    await Promise.all([
        castMembers().createIndex({ campaignId: 1, sessionId: 1, key: 1 }, { unique: true }),
        castMembers().createIndex({ instance: 1, busy: 1, next: 1 }),
        castMembers().createIndex({ campaignId: 1, "slots.npcId": 1 }),
    ])
}
