import type { PlayWhen } from "../play/when"
import type { RouteKey } from "../session-routes/constants"
import type { TimingState, TimingVersion } from "./constants"

/** O que a cena teve numa execução. Tempos em ms, sem pausas; o previsto, em minutos. */
export interface TimingSample {
    /** `TimingRun.key`. */
    run: string
    state: TimingState
    /** Nulo: a cena não estava no roteiro usado. */
    version: TimingVersion | null
    planned: number | null
    played: number
    /** A parte de `played` da primeira vez em que ela entrou em jogo. */
    first: number
    visits: number
}

/** Uma campanha do mestre em que esta aventura foi jogada, em uma ou mais noites. Nada aqui diz qual é nem quem jogou. */
export interface TimingRun {
    /** Só separa uma execução da outra: não é o id de nada. */
    key: string
    /** A primeira e a última noite. */
    from: { at: number; when?: PlayWhen }
    to: { at: number; when?: PlayWhen }
    nights: number
    /** Noites sem linha do tempo. */
    unmeasured: number
    /** Jogado sem cena em jogo e o trecho antigo que não diz a cena, em ms. */
    idle: number
    unknown: number
    /** Cenas jogadas que não existem mais no plano aberto. */
    elsewhere: number
}

/** Uma noite em que uma sessão do plano foi jogada. Tempos em ms, sem pausas. */
export interface TimingNight {
    /** `TimingRun.key`. */
    run: string
    at: number
    when?: PlayWhen
    /** Há linha do tempo. */
    measured: boolean
    /** O mestre encerrou a sessão como terminada; `false`, ela continuava em outra noite; `null`, ele não disse. */
    finished: boolean | null
    /** Cenas que o roteiro ainda tinha por jogar no começo da noite. Nulo: o roteiro mudou, e não há um total só. */
    scenes: number | null
    /** Quantas delas foram jogadas; se o roteiro mudou, todas as jogadas na noite, inclusive as que saíram dele. */
    reached: number
    /** O roteiro mudou enquanto se jogava, sem um previsto só com que comparar a noite. */
    changed: boolean
    /** O que faltava das estimativas dessas cenas. Nulo: nenhuma tinha, ou o roteiro mudou. */
    planned: number | null
    /** Quantas dessas cenas não tinham estimativa. */
    missing: number
    /** Com alguma cena em jogo. */
    played: number
    /** Sem cena em jogo, ou num trecho antigo que não diz qual era. */
    idle: number
}

export interface TimingFight {
    run: string
    version: TimingVersion | null
    minutes: number
    estimate: { min: number; max: number }
}
export interface TimingEncounter {
    id: string
    title: string
    fights: TimingFight[]
}
export interface TimingScene {
    id: string
    title: string
    /** A estimativa de agora. */
    minutes: number | null
    required: boolean
    /** Revisão do trecho de duração; nulo, a cena ainda não tem um. */
    revision: number | null
    locked: boolean
    /** Já foi jogada nesta campanha: a duração dela não muda mais. */
    played: boolean
    samples: TimingSample[]
    encounters: TimingEncounter[]
}
export interface TimingSession {
    id: string
    title: string
    /** Quanto o grupo joga nela. */
    target: number | null
    /** Caminho de duração em uso; nulo, o roteiro como ele é. */
    route: RouteKey | null
    /** Cada noite em que ela foi jogada, de todas as execuções. */
    nights: TimingNight[]
    scenes: TimingScene[]
}
/** Outro lugar do mestre com cenas desta aventura por jogar. */
export interface TimingTarget {
    id: string
    name: string
    kind: "adventure" | "campaign"
    scenes: number
}
export interface TimingDto {
    campaignId: string
    name: string
    kind: "adventure" | "campaign"
    oneShot: boolean
    canEdit: boolean
    /** Há uma partida destas cenas em andamento, que ainda não conta. */
    open: boolean
    runs: TimingRun[]
    sessions: TimingSession[]
    /** Só quando aqui não há mais nada por jogar. */
    targets: TimingTarget[]
}
export interface TimingSummaryDto {
    /** Execuções com ao menos uma cena medida. */
    measured: number
    /** Todas as que têm partida encerrada. */
    runs: number
    suggestions: number
}
export interface TimingAppliedDto {
    applied: number
}
