import type { PendingChanges, Scene, SceneProblem } from "./schema"

/** Como a biblioteca e o Escudo descrevem uma cena (DND-159). Módulo puro. */

export const isOnTable = (scene: Pick<Scene, "state">) => scene.state === "active" || scene.state === "floor"
/** O que os jogadores veem agora, se a cena está na mesa com outro nome ou mapa guardado. */
export const shownAs = (scene: Scene) => scene.live ?? scene

export function stateLabel({ state, floor }: Pick<Scene, "state" | "floor">): string {
    if (state === "active") return "Ativa"
    if (state === "floor") return floor ? `Na mesa · ${floor}` : "Na mesa"
    return state === "ready" ? "Pronta" : "Pendente"
}

const PROBLEMS: Record<SceneProblem["reason"], string> = {
    map: "o mapa não está mais na biblioteca",
    grid: "a grade do mapa ainda não foi calibrada",
    tokens: "há tokens que mudaram na preparação e na mesa ao mesmo tempo",
    barriers: "há paredes que mudaram na preparação e na mesa ao mesmo tempo",
}
export function problemText({ reason, floor }: SceneProblem): string {
    const text = PROBLEMS[reason]
    return floor ? `Andar “${floor}”: ${text}.` : `${text[0].toUpperCase()}${text.slice(1)}.`
}

const count = (n: number, [one, many]: readonly [string, string]) => `${n} ${n === 1 ? one : many}`
/** Uma linha por tipo de mudança guardada. */
export function pendingLines({ tokens, walls, doors, settings, name, map }: PendingChanges): string[] {
    const moved = [
        tokens.added && count(tokens.added, ["novo", "novos"]),
        tokens.changed && count(tokens.changed, ["alterado", "alterados"]),
        tokens.removed && count(tokens.removed, ["removido", "removidos"]),
    ].filter(Boolean)
    const barriers = [walls && count(walls, ["parede", "paredes"]), doors && count(doors, ["porta", "portas"])].filter(Boolean)
    return [
        name && `Nome: ${name.from} → ${name.to}`,
        map && `Mapa: ${map.from} → ${map.to}`,
        moved.length > 0 && `Tokens: ${moved.join(", ")}`,
        barriers.length > 0 && `Diferenças em ${barriers.join(" e ")}`,
        settings.length > 0 && `Ajustes: ${settings.join(", ")}`,
    ].filter((line): line is string => !!line)
}
