import type { ImprovisationDestination } from "./schema"
import type { ImprovisationDto, ImprovisationMatch, ImprovisationPreviewDto, ImprovisationResult } from "./types"

/** Escolhas do mestre ao incorporar (DND-144), sem tela nem rede. */
export interface PlaceChoice {
    type: ImprovisationDestination["type"]
    sessionId: string | null
    sceneId: string | null
    title: string
}

/** Começa na cena em que o improviso nasceu; se ela já não aceita mudanças, na sessão em jogo ou na dele. */
export function startingPlace({ place, content }: Pick<ImprovisationDto, "place" | "content">, { sessions, playing }: ImprovisationPreviewDto): PlaceChoice {
    const session = sessions.find((row) => row.id === place?.sessionId) ?? sessions.find((row) => row.id === playing) ?? (sessions.length === 1 ? sessions[0] : undefined)
    const scene = session?.scenes.find((row) => row.id === place?.sceneId)
    const type = scene ? "scene" : content.records.length && !content.time ? "world" : session?.scenes.length || sessions.some((row) => row.scenes.length) ? "scene" : "new-scene"
    return { type, sessionId: session?.id ?? null, sceneId: scene?.id ?? null, title: content.title }
}

/** Nulo: não há lugar a escolher. Indefinido: falta o mestre escolher. */
export function destinationFrom({ type, sessionId, sceneId, title }: PlaceChoice, { sessions }: ImprovisationPreviewDto, written: boolean): ImprovisationDestination | null | undefined {
    if (!written) return null
    if (type === "world") return { type }
    const session = sessions.find((row) => row.id === sessionId)
    if (!session) return undefined
    if (type === "new-scene") return title.trim() ? { type, sessionId: session.id, title: title.trim() } : undefined
    return sceneId && session.scenes.some((row) => row.id === sceneId) ? { type, sessionId: session.id, sceneId } : undefined
}

/** A decisão de cada registro, inclusive criar: o servidor não escolhe nada que a tela não mostrou. `pending`: há parecido e falta o mestre dizer qual usar. */
export function choicesFrom(matches: readonly ImprovisationMatch[], picked: Readonly<Record<string, string>>): { choices: Record<string, string>; pending: string[] } {
    const choices: Record<string, string> = {}
    const pending: string[] = []
    for (const { recordId, suggested, options } of matches) {
        const choice = picked[recordId] ?? suggested ?? (options.length ? null : "new")
        if (choice) choices[recordId] = choice
        else pending.push(recordId)
    }
    return { choices, pending }
}

/** O que aconteceu com a partida em andamento. */
export const PLAY_TEXT: Record<ImprovisationResult["play"], string | null> = {
    none: null,
    updated: "O Escudo já mostra o roteiro novo.",
    pending: "Há outras mudanças no roteiro. No Escudo, escolha “Usar o roteiro atual” para ver tudo.",
    limit: "Esta partida já trocou de roteiro vezes demais: o improviso está salvo, mas o Escudo continua na versão anterior.",
}
