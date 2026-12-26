import type { SessionPrepDto } from "../session-prep/dto"
import type { Summary } from "../recordings/types"
import type { PlayRouteDto } from "../session-routes/dto"
import type { AnalysisStatus } from "../analysis/constants"
import type { PlayClosing } from "./closing"
import type { SceneMark } from "./constants"
import type { PaceSettings, PlayNote, PlayState } from "./types"
import type { PlayWhen } from "./when"

/** O que o Escudo do Mestre recebe (DND-131). Só o mestre lê. */
export interface PlaySummaryDto {
    id: string
    /** `null`: o que se jogou não estava no plano. */
    sessionId: string | null
    title: string
    chapter: string
    status: "open" | "closed"
    startedAt: number
    /** Data incerta: a tela nunca mostra `startedAt` como um dia certo. */
    when?: PlayWhen
    endedAt: number | null
}
export interface PlaySessionDto {
    id: string
    title: string
    chapter: { id: string; title: string }
    lived: boolean
    scenes: number
    /** Há algo para ler: cenas ou trechos escritos. */
    written: boolean
}
export interface PlaysDto {
    campaignId: string
    canEdit: boolean
    open: PlaySummaryDto | null
    /** As encerradas, da mais recente para a mais antiga. */
    past: PlaySummaryDto[]
    sessions: PlaySessionDto[]
}

export type PlayScriptDto = Pick<SessionPrepDto, "blocks" | "entries" | "catalog" | "images" | "catalogImages"> & {
    session: { id: string | null; title: string; summary: string; chapter: string }
    scenes: (Omit<SessionPrepDto["scenes"][number], "played"> & { /** Ligados agora, se ainda existem. */ sceneId: string | null; imageId: string | null; /** `lost`: havia uma cena da mesa ligada, e ela foi excluída. */ link: "linked" | "none" | "lost" })[]
    /** O caminho de duração, só para leitura; `null`: o roteiro como ele é. */
    route: PlayRouteDto | null
    /** O que foi feito de cada cena nas partidas anteriores desta sessão. */
    before: Record<string, { mark: SceneMark; at: number }>
    /** A partida encerrada mais recente da campanha, para retomar. */
    previous: (PlaySummaryDto & { postponed: string[]; facts: string[] }) | null
}

export type PlayRecordingDto = Pick<Summary, "id" | "startedAt" | "endedAt" | "status">
export interface PlayDto {
    campaignId: string
    canEdit: boolean
    /** Avança a cada mudança da partida: uma resposta atrasada não passa por cima de uma leitura mais nova. */
    revision: number
    /** Hora do servidor nesta resposta: a tela desconta a diferença do relógio dela. */
    now: number
    play: PlaySummaryDto
    state: PlayState
    script: PlayScriptDto
    /** O ajuste de ritmo oferecido enquanto o mestre não escolheu o dele; `null`: partida encerrada. */
    suggestedPace: PaceSettings | null
    /** Versões do roteiro usadas, com a hora; `null`: a sessão não tinha roteiro. */
    versions: { version: number | null; at: number }[]
    /** O roteiro mudou desde a versão usada. */
    changed: boolean
    recordings: PlayRecordingDto[]
    linkable: PlayRecordingDto[]
}
/** Resposta de um comando: o que mudou, sem reler o roteiro. */
export type PlayStateDto = Pick<PlayDto, "revision" | "now" | "play" | "state">

/** O que o mestre confere antes de entregar a partida à revisão (DND-132). */
export interface ClosingDto {
    campaignId: string
    canEdit: boolean
    play: PlaySummaryDto
    closing: PlayClosing
    /** Horas que passaram na história, se o mestre disse. */
    elapsed: number | null
    /** Revisão do trecho de tempo da sessão; nula: ainda não há um. Volta com `elapsed` quando ele muda. */
    elapsedVersion: string | null
    /** Fatos e anotações do Escudo. */
    notes: Pick<PlayNote, "id" | "kind" | "text" | "at">[]
    /** Notas do diário que ele pode usar: as dele (`author` nulo) e as compartilhadas com ele. */
    journal: { id: string; title: string; excerpt: string; author: string | null }[]
    scenes: { id: string; title: string; mark: SceneMark | null }[]
    recordings: PlayRecordingDto[]
    linkable: PlayRecordingDto[]
    /** Sessões do plano a que a partida pode ser ligada. */
    sessions: { id: string; title: string; chapter: string }[]
    analysis: { id: string; status: AnalysisStatus | "none"; waiting: boolean }
}
