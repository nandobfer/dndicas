import type { PrepRef } from "../session-prep/schema"
import type { PrepBlock } from "../session-prep/types"
import type { EditableRoute, RouteIssueKind, RouteKey, RouteMode, SceneMode } from "./constants"

/** O que um caminho muda numa cena do roteiro. Sem linha, a cena fica como está. */
export interface RouteScene {
    id: string
    mode: SceneMode
    /** Nulo: a duração do roteiro, ou nenhuma se a cena foi condensada ou ampliada. */
    minutes: number | null
    how: string
    transition: string
    /** O mestre travou: propor de novo não muda. */
    locked: boolean
    /** Impressão da cena quando esta linha foi escrita (`scenePrint`). */
    print: string
}

/** Para onde vai a pista de uma cena que saiu. `id` é o do trecho do roteiro. */
export interface RouteClue {
    id: string
    sceneId: string
    text: string
    source: PrepRef | null
}

/** Cena que só o Estendido tem. Vira cena do plano, com este mesmo id, quando ele é escolhido. */
export interface RouteExtra {
    id: string
    title: string
    summary: string
    text: string
    minutes: number | null
    /** A cena do roteiro que vem antes; nulo, no começo. */
    after: string | null
    /** Registros, cena da mesa e imagem que já existem na campanha. */
    involved: string[]
    sceneId: string | null
    imageId: string | null
    locked: boolean
}

export interface RoutePlan {
    /** Quanto o caminho deve durar. */
    target: number | null
    scenes: RouteScene[]
    clues: RouteClue[]
    extras: RouteExtra[]
}
export const emptyRoute = (target: number | null = null): RoutePlan => ({ target, scenes: [], clues: [], extras: [] })

/** Um caminho pronto para ler sobre o roteiro. `added`: cenas do plano que nasceram no Estendido. */
export interface Route {
    key: RouteKey
    plan: RoutePlan | null
    added: readonly string[]
    /** Mudado durante a partida, e só nela (DND-178). `key` continua a do caminho em que ela começou. */
    adapted?: true
}
export const PLANNED: Route = { key: "planned", plan: null, added: [] }

/** O que se guarda de uma sessão. `applied` é o caminho em uso, como estava ao ser escolhido: ajustar uma proposta não muda o que já vale. */
export interface RouteState {
    routes: Record<EditableRoute, RoutePlan>
    added: string[]
    applied: { key: EditableRoute; plan: RoutePlan } | null
}
export const chosenRoute = (state: RouteState | null): Route => (state?.applied ? { ...state.applied, added: state.added } : { ...PLANNED, added: state?.added ?? [] })
export const draftRoute = (state: RouteState | null, key: RouteKey): Route => ({ key, plan: key === "planned" ? null : (state?.routes[key] ?? emptyRoute()), added: state?.added ?? [] })

/* ------------------------------------------------------------------ o roteiro que as regras leem */

export interface ScriptScene {
    id: string
    title: string
    summary: string
    involved: readonly string[]
    played?: boolean
}
export type ScriptBlock = Pick<PrepBlock, "id" | "sceneId" | "order" | "content" | "locked"> & { removed?: boolean }
export interface RouteScript<S extends ScriptScene = ScriptScene, B extends ScriptBlock = ScriptBlock> {
    scenes: readonly S[]
    blocks: readonly B[]
}

export interface RouteClueView {
    id: string
    title: string
    /** Cena em que ela está no roteiro. */
    from: string
    text: string
    source: PrepRef | null
}
export interface RouteSceneView {
    id: string
    title: string
    summary: string
    mode: RouteMode
    /** Não acontece neste caminho. */
    out: boolean
    /** Duração no roteiro e neste caminho. */
    before: number | null
    minutes: number | null
    required: boolean
    how: string
    transition: string
    locked: boolean
    /** Por que a cena não pode ser pulada nem condensada. */
    fixed: "played" | "locked" | null
    /** O roteiro da cena mudou depois que esta linha foi escrita. */
    changed: boolean
    /** Pistas que chegaram de outra cena e as que não aparecem mais em lugar nenhum. */
    moved: RouteClueView[]
    lost: RouteClueView[]
    /** Só nas cenas do Estendido que ainda não estão no plano. */
    extra: RouteExtra | null
}
export interface RouteIssue {
    key: string
    kind: RouteIssueKind
    /** `block` impede usar o caminho. */
    level: "block" | "warn"
    text: string
    sceneId: string | null
    /** A pista a que se oferece alternativa. */
    clueId: string | null
}
