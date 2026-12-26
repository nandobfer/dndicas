import type { EncounterDto } from "./dto"
import type { AlternativeGap } from "./alternatives"
import type { Gap, Suggestion, Warning } from "./difficulty"
import type { Duration, Range } from "./duration"
import type { Fit } from "./fit"
import { entered } from "./lineup"
import type { Issue } from "./placement"
import type { Unit } from "./types"

/** Como o encontro é dito ao mestre (DND-137). */
const numbers = new Intl.NumberFormat("pt-BR")
export const xpText = (xp: number) => `${numbers.format(xp)} XP`
const lists = new Intl.ListFormat("pt-BR", { type: "conjunction" })
export const listText = (names: readonly string[]) => lists.format(names)
export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

export function gapText(gap: Gap): string {
    if (gap.kind === "party") return "Nenhum personagem foi contado. Sem o grupo, não há dificuldade para calcular."
    const names = listText(gap.names)
    if (gap.kind === "level") return `Falta o nível de ${names}.`
    if (gap.kind === "sheet") return `Ainda sem ficha: ${names}. Prepare no Elenco.`
    return `Sem nível de desafio na ficha: ${names}.`
}

export function warningText(warning: Warning): string {
    switch (warning.kind) {
        case "crowd":
            return `São ${warning.enemies} inimigos para ${plural(warning.heroes, "personagem", "personagens")}. Com mais de dois por personagem, o combate fica mais perigoso do que a conta mostra.`
        case "strong":
            return `Nível de desafio acima do nível do grupo: ${listText(warning.names)}. Um só ataque pode derrubar alguém.`
        case "variety":
            return `Há ${warning.count} tipos de criatura. Com mais de três, fica difícil conduzir.`
        case "weak":
            return `Há ${plural(warning.count, "criatura", "criaturas")} de ND 0, que quase não contam em XP. Prefira poucas.`
        case "down":
            return `A 0 PV agora: ${listText(warning.names)}.`
        case "hurt":
            return `Com metade dos PV ou menos: ${listText(warning.names)}.`
        case "tired":
            return `Com exaustão: ${listText(warning.names)}.`
        case "afflicted":
            return `Com condições ativas: ${listText(warning.names)}.`
    }
}

export function issueText({ kind, name, other }: Issue): string {
    switch (kind) {
        case "outside":
            return `${name} está fora do mapa.`
        case "wall":
            return `${name} está sobre uma parede ou porta fechada.`
        case "overlap":
            return `${name} ocupa o mesmo lugar que ${other}.`
        case "offgrid":
            return `${name} está fora da casa da grade.`
        case "obstacle":
            return `${name} está sobre o obstáculo${other ? ` “${other}”` : ""}.`
        case "hazard":
            return `${name} começa na área de risco${other ? ` “${other}”` : ""}.`
        case "blocked":
            return `Há uma parede entre ${name} e a entrada do grupo.`
        case "exposed":
            return `${name} está oculto, mas fica à vista de onde o grupo entra.`
        case "lit":
            return `${name} está oculto com uma luz acesa, que pode entregar a posição.`
    }
}

export const suggestionText = ({ kind, names }: Suggestion) => `${kind === "out" ? "Deixe de fora" : "Traga de volta"}: ${listText(names.map(({ name, count }) => (count > 1 ? `${count}× ${name}` : name)))}`

/** Sempre em faixa: um número só pareceria uma promessa. */
export function rangeText({ min, max }: Range, atLeast = false): string {
    if (atLeast) return min ? `pelo menos ${min} min` : "alguns minutos ou mais"
    return min ? `${min} a ${max} min` : `até ${max} min`
}
export const MISSING_TEXT: Record<NonNullable<Duration["missing"]>, string> = {
    party: "Sem o grupo, não há como estimar a duração.",
    level: "Falta o nível de alguém do grupo para estimar a duração.",
    enemies: "Sem inimigos com ficha, não há como estimar a duração.",
}
/** O aviso ao mestre quando a luta não cabe; nulo: cabe ou não dá para dizer. Não leva minutos, para só mudar com a situação. */
export function fitAlert(fit: Fit): string | null {
    if (fit.kind !== "tight" && fit.kind !== "over") return null
    return `${fit.kind === "over" ? "Deve" : "Pode"} passar ${fit.target ? `da hora reservada para “${fit.target}”` : "do término combinado"}.`
}
const UNKNOWN_FIT: Record<Extract<Fit, { kind: "unknown" }>["why"], string | null> = {
    play: null,
    off: "O ritmo da partida não está sendo acompanhado, então não dá para dizer se a luta cabe no tempo.",
    end: "Sem hora para terminar, não dá para dizer se a luta cabe no tempo.",
    estimate: null,
    partial: "Falta informação de alguma criatura, então não dá para dizer se a luta cabe no tempo.",
}
export const unknownFit = (fit: Fit) => (fit.kind === "unknown" ? UNKNOWN_FIT[fit.why] : null)
export function alternativeGapText(gap: AlternativeGap): string {
    if (gap.kind === "sheet") return `Sem ficha: ${listText(gap.names)}`
    return { time: "Sem tempo previsto", condition: "Sem condição definida", wave: "Escolha o reforço" }[gap.kind]
}

/** O que falta para poder iniciar; nulo: já dá. */
export function startBlocker({ scene, units, waves }: Pick<EncounterDto, "scene" | "units" | "waves">): string | null {
    if (!scene) return "Escolha a cena na preparação do encontro."
    if (!scene.live) return "Ative a cena do encontro para iniciar."
    return entered(units, waves).some((unit) => unit.npcId) ? null : "Prepare as fichas das criaturas no Elenco."
}

export interface UnitGroup {
    id: string
    name: string
    units: Unit[]
}
/** As criaturas do mesmo participante, na ordem do roteiro. */
export function groupUnits(units: readonly Unit[]): UnitGroup[] {
    const groups = new Map<string, UnitGroup>()
    for (const unit of units) {
        const group = groups.get(unit.castId)
        if (group) group.units.push(unit)
        else groups.set(unit.castId, { id: unit.castId, name: unit.name, units: [unit] })
    }
    return [...groups.values()]
}
