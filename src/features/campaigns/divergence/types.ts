import type { PlanOutcome } from "../analysis/plan-review"
import type { PlanKind } from "../plan/constants"
import type { PlanContent } from "../plan/types"
import type { PlayWhen } from "../play/when"
import type { Confidence, DivergenceKind, Impact, MatchWay, Relevance, UnitState, Verdict } from "./constants"

/** Contratos da comparação entre plano e história (DND-133). Módulo puro. */

/** Trecho escrito dentro de um item do plano: uma situação do capítulo, uma pista ou um encontro do roteiro. */
export type PieceKind = "situation" | "clue" | "encounter"
export type UnitKind = PlanKind | PieceKind
export interface PlanPiece {
    id: string
    kind: PieceKind
    title: string
    text: string
    /** Item do plano onde está. */
    nodeId: string
    /** Entradas do diário que cita. */
    entryIds: string[]
    /** Situações do mesmo capítulo que vêm antes. */
    requires: string[]
    important: boolean
}

/** Onde o mestre confere um fato: a sessão, o item da revisão e, se houver, a fala ou o instante. */
export interface FactSource {
    playId: string | null
    analysisId: string | null
    itemId: string | null
    entryId: string | null
    recordingId: string | null
    at: number | null
    lineId: string | null
}

/** Um resultado do roteiro que o mestre aprovou na revisão. */
export interface NightOutcome {
    /** Identidade do fato: `item:<id>`, `clue:<partida>:<pista>` ou `history:<id>`. */
    id: string
    nodeId: string | null
    kind: PlanKind | null
    title: string
    text: string
    outcome: PlanOutcome
    /** Já ligado a uma entrada marcada como acontecida, ou só registrado na partida. */
    source: FactSource
    /** Muda quando o fato muda: a decisão tomada sobre a versão anterior continua valendo, com aviso. */
    stamp: string
}
export interface NightChange {
    /** `<entrada>:<campo>:<sessão>`: o mesmo campo pode mudar em mais de uma noite. */
    id: string
    /** `<entrada>:<campo>`. Só a última noite que o mudou ainda pesa no que vem. */
    slot: string
    kind: "world" | "relation"
    entryId: string
    entry: string
    label: string
    before: string
    after: string
    source: FactSource
    stamp: string
}
export type PlanBase = Pick<PlanContent, "nodes" | "paths">
/** Uma sessão jogada, na ordem em que aconteceu. */
export interface Night {
    id: string
    analysisId: string | null
    sessionId: string | null
    title: string
    startedAt: number
    /** Sessão reconstruída (DND-145): a data só dá a ordem. Mostre com `playDate`. */
    when?: PlayWhen
    /** O mestre disse que a sessão planejada terminou. */
    finished: boolean
    open: boolean
    /** O plano que a partida usava ao terminar. */
    plan: PlanBase | null
    /** Os que ela usou antes de trocar de roteiro durante o jogo, em ordem, e até quando cada um valeu. */
    earlier: { until: number; plan: PlanBase | null; approximate: boolean }[]
    /** Não há cópia do plano daquela noite: vale a aproximação mais próxima. */
    approximate: boolean
    outcomes: NightOutcome[]
    changes: NightChange[]
}

/** Leitura da IA que ainda se sustenta: o fato existe e não mudou, e o item continua no plano. */
export interface MatchReading {
    factId: string
    unitId: string | null
    way: MatchWay
    confidence: Exclude<Confidence, "sure">
    why: string
}
export interface EffectReading {
    factId: string
    unitId: string
    /** O item supõe algo que o fato desfez. */
    contradicts: boolean
    confidence: Exclude<Confidence, "sure">
    why: string
}

/** Correção do mestre: este fato foi outro item do plano, ou nenhum. */
export interface MatchDecision {
    factId: string
    unitId: string | null
    way: MatchWay
    /** Desfeita: volta a valer a revisão ou a IA. Fica guardada pela revisão dela. */
    cleared: boolean
    stamp: string
    revision: number
}
export interface VerdictDecision {
    key: string
    /** `null`: desfeita. */
    verdict: Verdict | null
    stamp: string
    revision: number
}

export interface DivergenceInput {
    current: PlanContent
    original: PlanBase | null
    pieces: PlanPiece[]
    /** Trechos que já não estão no plano: só para ler o que as versões usadas em jogo tinham. */
    former: PlanPiece[]
    /** Entradas marcadas como acontecidas. */
    lived: ReadonlySet<string>
    nights: Night[]
    readings: { matches: MatchReading[]; effects: EffectReading[] }
    decisions: { matches: MatchDecision[]; verdicts: VerdictDecision[] }
}

/** Um passo da cadeia que leva da causa ao item afetado. */
export interface ChainStep {
    /** `null`: a causa não é um item do plano. */
    unitId: string | null
    title: string
    /** "depende de", "é o caminho seguinte de"… */
    how: string
}
export interface Affected {
    unitId: string
    kind: UnitKind
    title: string
    impact: Exclude<Impact, "none">
    direct: boolean
    chain: ChainStep[]
    /** A IA apontou, e por quê. */
    why?: { text: string; confidence: Confidence }
    /** Sessão ou, fora de uma, capítulo que o mestre abriria para revisar. */
    placeId: string
    /** O mestre já ajustou, conferiu ou protegeu tudo o que há para rever aqui (DND-134). */
    handled?: true
}

export interface Divergence {
    /** Estável entre recálculos: tipo, item e fatos. */
    key: string
    kind: DivergenceKind
    title: string
    cause: string
    effect: string
    nightId: string | null
    /** O item do plano de que se fala; `null`, algo que não estava nele. */
    unitId: string | null
    /** O que ficou no lugar dele ou aonde a história voltou. */
    otherId: string | null
    /** Entrada do diário que mudou. */
    entryId: string | null
    factIds: string[]
    sources: FactSource[]
    confidence: Confidence
    by: "rule" | "ai" | "master"
    uncertainties: string[]
    relevance: Relevance
    impact: Impact
    affected: Affected[]
    stamp: string
    verdict: Verdict | null
    /** O fato mudou depois da decisão do mestre. */
    changed: boolean
    /** Revisão da decisão, para mudar ou desfazer. */
    revision: number
}

/** Um ponto da história vivida, na ordem. */
export interface LivedStep {
    id: string
    nightId: string | null
    /** Item do plano, trecho dele ou `null` no improviso. */
    unitId: string | null
    title: string
    factId: string | null
    /** Sessão do plano em que a partida foi jogada. */
    sessionId: string | null
    /** Não estava no plano usado. */
    improvised: boolean
    /** Onde o passo ficava no plano daquela noite, do item à raiz, quando o plano de hoje já não tem esse lugar. */
    gone: { id: string; kind: PlanKind; title: string }[]
}
/** Um fato e o item do plano a que ele corresponde, para o mestre corrigir. */
export interface FactMatch {
    factId: string
    title: string
    nightId: string
    unitId: string | null
    way: MatchWay
    by: "review" | "ai" | "master"
    confidence: Confidence
    why: string
    stamp: string
    changed: boolean
    revision: number
}

export interface DivergenceResult {
    divergences: Divergence[]
    steps: LivedStep[]
    matches: FactMatch[]
    states: Record<string, UnitState>
    /** Em que noite cada item vivido aconteceu; `null`, sem uma sessão que o conte. */
    livedIn: Record<string, string | null>
}
