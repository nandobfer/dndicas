import mongoose from "mongoose"
import type { StoryCalendar } from "../arcs/calendar"
import type { ArcRunState, ArcStage, Certainty } from "../arcs/constants"
import type { Clock, Confidence, StoryDate, StoryMove, TimeSpan } from "../arcs/types"
import type { Metered } from "../preparation-telemetry-catalog"
import type { StructureFailure } from "../structure/constants"

/**
 * O que foi vivido nos arcos (DND-141), só do mestre: o tempo, os relógios e as decisões. A intenção de cada arco fica no plano, e
 * restaurar uma versão dele não mexe em nada daqui. As propostas não são gravadas.
 */

/** Um por campanha. Toda gravação avança `seq`: as simultâneas se esperam, e cada trecho de tempo tem uma ordem só dele. */
export type StoryTimeDoc = {
    /** A própria campanha. */
    _id: string
    calendar: StoryCalendar | null
    /** Revisão do calendário. */
    revision: number
    seq: number
    /** Últimos pedidos aplicados: repetir não faz nada de novo. */
    operations: string[]
    updatedAt: number
}

type Stored<T extends { id: string }> = Omit<T, "id"> & { _id: string; campaignId: string }
/** `playedAt` vem da partida, na leitura. */
export type TimeSpanDoc = Omit<Stored<TimeSpan>, "playedAt">
export type StoryDateDoc = Stored<StoryDate> & { updatedAt: number }
export type ClockDoc = Stored<Clock> & { updatedAt: number }
export type StoryMoveDoc = Stored<StoryMove> & {
    updatedBy: string
    /** O movimento que o trouxe junto: desfeito aquele, este também sai. */
    parent?: string
    /** Só num avanço por fato: o texto e o gatilho como a IA os leu. Diz se uma releitura derruba a base da decisão. */
    read?: { fact: string; trigger: string }
    /** O tempo que a decisão trocou, para poder desfazer. `was` nulo: o trecho nasceu dela. */
    span?: { id: string; revision: number; was: { hours: number | null; certainty: Certainty } | null }
}

export type ArcRunDoc = {
    /** A própria campanha. */
    _id: string
    instance: string
    ownerId: string
    /** Ler sozinha quando os fatos mudam. */
    auto: boolean
    state: ArcRunState
    failure?: StructureFailure
    revision: number
    /** Cada início abre uma geração: o resultado de uma anterior nunca é gravado. */
    generation: number
    round: number
    /** O que foi pedido: ler os fatos, pensar na participação do grupo num arco, ou os dois. */
    read: boolean
    /** `asked` muda a cada pedido: pedir de novo traz outras ideias, e retomar aproveita as já pagas. */
    ideas?: { arcId: string; asked: string } | null
    progress: { stage: ArcStage; done: number; total: number }
    /** Resumo do que a última leitura concluída usou. */
    facts?: string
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

type Read = { _id: string; campaignId: string; createdAt: number }
/** `stamp`: o texto como a IA o leu. */
export type ArcReadingDoc = Read &
    (
        | { kind: "time"; playId: string; stamp: string; /** O texto não fala de tempo. */ none: boolean; hours: number | null; certainty: Certainty; factId: string | null; quote: string; why: string; confidence: Confidence }
        | { kind: "trigger"; clockId: string; triggerId: string; factId: string; stamp: string; /** `triggerStamp` do gatilho lido. */ trigger: string; quote: string; why: string; confidence: Confidence }
        /** Fato já lido diante destes gatilhos, tenha servido ou não. `open`: a IA disse que servia, mas o trecho não confere. Falta reler. */
        | { kind: "seen"; factId: string; stamp: string; triggers: string[]; open?: string[] }
        | { kind: "ideas"; arcId: string; items: { id: string; text: string }[] }
    )

const collection = <T extends { _id: string }>(name: string) => mongoose.connection.collection<T>(name)
export const storyTimes = () => collection<StoryTimeDoc>("campaign_calendars"),
    timeSpans = () => collection<TimeSpanDoc>("campaign_time_spans"),
    storyDates = () => collection<StoryDateDoc>("campaign_story_dates"),
    clocks = () => collection<ClockDoc>("campaign_clocks"),
    storyMoves = () => collection<StoryMoveDoc>("campaign_story_moves"),
    arcRuns = () => collection<ArcRunDoc>("campaign_arc_runs"),
    arcReadings = () => collection<ArcReadingDoc>("campaign_arc_readings")

export async function arcIndexes() {
    await Promise.all([
        timeSpans().createIndex({ campaignId: 1, order: 1 }),
        // Uma sessão tem um tempo só: outra leitura corrige, nunca soma.
        timeSpans().createIndex({ campaignId: 1, playId: 1 }, { unique: true, partialFilterExpression: { playId: { $type: "string" } }, name: "one_span_per_play" }),
        storyDates().createIndex({ campaignId: 1 }),
        clocks().createIndex({ campaignId: 1 }),
        // Uma decisão valendo por proposta.
        storyMoves().createIndex({ campaignId: 1, key: 1 }, { unique: true, partialFilterExpression: { active: true }, name: "one_active_move" }),
        storyMoves().createIndex({ campaignId: 1, createdAt: -1 }),
        arcRuns().createIndex({ instance: 1, state: 1, next: 1 }),
        arcReadings().createIndex({ campaignId: 1, kind: 1 }),
    ])
}
