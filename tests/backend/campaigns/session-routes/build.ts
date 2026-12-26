import { emptyBlock, type PrepBlock } from "@/features/campaigns/session-prep/types"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyRoute, type Route, type RouteExtra, type RoutePlan, type RouteScene } from "@/features/campaigns/session-routes/types"
import { P } from "../plan/build"

/** A sessão de 4 horas dos testes: Portão 60, Salão 60, Cripta 45 (opcional, com a pista importante) e Ritual 75. */
export const NIGHT = P("Noite 1")
export const TIMES: [string, number, boolean][] = [["Portão", 60, true], ["Salão", 60, true], ["Cripta", 45, false], ["Ritual", 75, true]]

export const block = (name: string, scene: string | null, order: number, content: PrepContent, over: Partial<PrepBlock> = {}): PrepBlock =>
    ({ id: P(name), sessionId: NIGHT, sceneId: scene && P(scene), order, content, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1, ...over }) as PrepBlock
export const clue = (title: string, over: object = {}) => ({ ...emptyBlock("clue", title), truth: "O irmão traiu o duque.", reveals: "Uma carta queimada.", important: true, ways: [], ...over }) as PrepContent
export const way = (name: string, scene: string | null = null, source: object | null = null) => ({ id: P(name), text: `Por ${name}.`, sceneId: scene && P(scene), source })
export const paces = () => TIMES.map(([name, minutes, required]) => block(`tempo ${name}`, name, 0, { ...emptyBlock("pace"), minutes, required } as PrepContent))

export const row = (name: string, mode: RouteScene["mode"], over: Partial<RouteScene> = {}): RouteScene => ({ id: P(name), mode, minutes: null, how: "", transition: "", locked: false, print: "", ...over })
export const extra = (name: string, after: string | null, over: Partial<RouteExtra> = {}): RouteExtra => ({ id: P(name), title: name, summary: "", text: "", minutes: 30, after: after && P(after), involved: [], sceneId: null, imageId: null, locked: false, ...over })
export const route = (key: Route["key"], plan: Partial<RoutePlan> = {}, added: string[] = []): Route => ({ key, plan: key === "planned" ? null : { ...emptyRoute(), ...plan }, added: added.map(P) })
