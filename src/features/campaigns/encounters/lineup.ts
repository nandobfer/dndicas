import { ENCOUNTER_LIMITS as L } from "./constants"
import type { AlternativeInput, EncounterCommand } from "./schema"
import type { EncounterPlan, EnteredLine, Hero, Unit, UnitPlan } from "./types"

/** O plano do encontro: o que o mestre muda, quem entra em cada momento e o que ainda precisa ir para a mesa. Módulo puro. */

export const emptyPlan = (sceneId: string | null): EncounterPlan => ({ target: "moderate", terrain: "neutral", initiative: "group", sceneId, mapKey: null, units: [], party: [], areas: [], waves: [] })
/** A cena da mesa em que o encontro acontece. Depois de começar, vale a que ele usou, mesmo que o roteiro mude. */
export function encounterScene(plan: (Pick<EncounterPlan, "sceneId" | "sceneChosen"> & { started?: unknown; outcome?: unknown }) | null, linked: string | null): string | null {
    if (!plan) return linked
    return plan.sceneId ?? (plan.sceneChosen || plan.started || plan.outcome ? null : linked)
}
export const emptyUnit = (key: string, name: string): UnitPlan => ({ key, name, out: false, waveId: null, side: null, hidden: null, position: null })

/** O pedido não vale para o encontro como ele está; a mensagem é para o mestre. */
export class PlanError extends Error {}
export interface EditContext {
    /** Criaturas que o roteiro ou o plano conhecem, com o nome. */
    names: ReadonlyMap<string, string>
    heroes: ReadonlySet<string>
    /** Mapa de agora; nulo sem cena. */
    mapKey: string | null
}
const placed = (plan: EncounterPlan) => plan.areas.length > 0 || [...plan.units, ...plan.party].some((row) => row.position)

export function editPlan(before: EncounterPlan, command: EncounterCommand, context: EditContext): EncounterPlan {
    const { names, heroes, mapKey } = context
    const plan = structuredClone(before)
    const applied = (id: string | null) => plan.waves.some((wave) => wave.id === id && wave.appliedAt)
    const unit = (key: string) => {
        const found = plan.units.find((row) => row.key === key)
        if (found) return found
        const name = names.get(key)
        if (name === undefined) throw new PlanError("Esta criatura não está mais no encontro.")
        const row = emptyUnit(key, name)
        plan.units.push(row)
        return row
    }
    const hero = (characterId: string) => {
        if (!heroes.has(characterId)) throw new PlanError("Este personagem não está mais na campanha.")
        let row = plan.party.find((entry) => entry.characterId === characterId)
        if (!row) plan.party.push((row = { characterId, out: false, position: null }))
        return row
    }
    /** Só o reforço opcional aponta para um reforço, e ele precisa existir. */
    const waveOf = ({ kind, waveId }: Pick<AlternativeInput, "kind" | "waveId">) => {
        if (kind !== "reinforcement" || !waveId) return null
        if (!plan.waves.some((wave) => wave.id === waveId)) throw new PlanError("Este reforço não existe mais.")
        return waveId
    }
    // A primeira posição já é conferida no mapa que está na tela.
    const marks = () => {
        if (!mapKey) throw new PlanError("Escolha a cena do encontro primeiro.")
        if (!plan.mapKey || !placed(before)) plan.mapKey = mapKey
    }
    switch (command.type) {
        case "settings": {
            const { type: _type, ...patch } = command
            return Object.assign(plan, patch)
        }
        case "scene":
            plan.sceneId = command.sceneId
            plan.sceneChosen = true
            return plan
        case "party":
            hero(command.characterId).out = command.out
            return plan
        case "units": {
            const { patch } = command
            if (patch.waveId && !plan.waves.some((wave) => wave.id === patch.waveId)) throw new PlanError("Este reforço não existe mais.")
            for (const key of command.keys) {
                const row = unit(key)
                if (patch.waveId !== undefined && patch.waveId !== row.waveId && (applied(patch.waveId) || applied(row.waveId))) throw new PlanError("Este reforço já entrou em cena.")
                Object.assign(row, patch)
            }
            return plan
        }
        case "adjust":
            return editPlan({ ...plan, target: command.target }, { type: "units", keys: command.keys, patch: { out: command.out } }, context)
        case "positions":
            marks()
            for (const { key, position } of command.items) (key.includes(":") ? unit(key) : hero(key)).position = position
            return plan
        case "checked":
            plan.mapKey = mapKey
            return plan
        case "area": {
            marks()
            const at = plan.areas.findIndex((row) => row.id === command.area.id)
            if (at < 0 && plan.areas.length >= L.areas) throw new PlanError(`Marque até ${L.areas} áreas.`)
            // A entrada do grupo é uma só: marcar outra troca a anterior.
            if (command.area.kind === "party") plan.areas = plan.areas.filter((row) => row.kind !== "party" || row.id === command.area.id)
            const index = plan.areas.findIndex((row) => row.id === command.area.id)
            if (index < 0) plan.areas.push(command.area)
            else plan.areas[index] = command.area
            if (command.area.kind !== "entry") for (const wave of plan.waves) if (wave.entryId === command.area.id) wave.entryId = null
            return plan
        }
        case "area-remove":
            plan.areas = plan.areas.filter((row) => row.id !== command.id)
            for (const wave of plan.waves) if (wave.entryId === command.id) wave.entryId = null
            return plan
        case "wave": {
            const { wave } = command
            if (wave.entryId && !plan.areas.some((area) => area.id === wave.entryId && area.kind === "entry")) throw new PlanError("Esta entrada não está mais no mapa.")
            const old = plan.waves.find((row) => row.id === wave.id)
            if (old) Object.assign(old, wave)
            else if (plan.waves.length >= L.waves) throw new PlanError(`Planeje até ${L.waves} reforços.`)
            else plan.waves.push({ ...wave, appliedAt: null })
            return plan
        }
        case "wave-remove":
            if (applied(command.id)) throw new PlanError("Este reforço já entrou em cena.")
            plan.waves = plan.waves.filter((row) => row.id !== command.id)
            // Fora do encontro, e não no começo dele: remover um reforço não pode deixar o início mais difícil.
            for (const row of plan.units) if (row.waveId === command.id) Object.assign(row, { waveId: null, out: true })
            // A saída fica, com a lacuna à vista: o texto dela é do mestre.
            for (const row of plan.alternatives ?? []) if (row.waveId === command.id) row.waveId = null
            return plan
        case "alternative": {
            const rows = (plan.alternatives ??= [])
            if (rows.some((row) => row.id === command.alternative.id)) throw new PlanError("Esta saída já está no encontro.")
            if (rows.length >= L.alternatives) throw new PlanError(`Prepare até ${L.alternatives} saídas.`)
            rows.push({ ...command.alternative, waveId: waveOf(command.alternative), origin: "master", edited: false })
            return plan
        }
        case "alternative-edit": {
            const row = plan.alternatives?.find((entry) => entry.id === command.id)
            if (!row) throw new PlanError("Esta saída não existe mais.")
            Object.assign(row, command.patch, { edited: row.origin === "ai" })
            row.waveId = waveOf(row)
            return plan
        }
        case "alternative-remove":
            plan.alternatives = (plan.alternatives ?? []).filter((row) => row.id !== command.id)
            return plan
    }
}

/**
 * Quem joga o encontro. Uma ficha pode estar em duas linhas do roteiro: é um token e um combatente só, no primeiro momento em que ela
 * entra. A conta da dificuldade, a conferência e a mesa partem todas daqui. Quem ainda não tem ficha conta por si.
 */
export function formation<T extends Pick<Unit, "npcId" | "listed" | "out" | "waveId">>(units: readonly T[], waves: readonly { id: string }[]): T[] {
    const moment = new Map([null, ...waves.map((wave) => wave.id)].map((id, i) => [id, i]))
    const at = (unit: T) => moment.get(unit.waveId) ?? Infinity
    const playing = units.filter((unit) => unit.listed && !unit.out)
    const first = new Map<string, T>()
    for (const unit of playing) {
        const known = unit.npcId ? first.get(unit.npcId) : undefined
        if (unit.npcId && (!known || at(unit) < at(known))) first.set(unit.npcId, unit)
    }
    return playing.filter((unit) => !unit.npcId || first.get(unit.npcId) === unit)
}
/** Já fazem parte do encontro: as do início e as de reforços que entraram. */
export const entered = (units: readonly Unit[], waves: readonly { id: string; appliedAt: unknown }[]) =>
    formation(units, waves).filter((unit) => unit.waveId === null || waves.some((wave) => wave.id === unit.waveId && wave.appliedAt))
export const inWave = (units: readonly Unit[], waves: readonly { id: string }[], waveId: string) => formation(units, waves).filter((unit) => unit.waveId === waveId)
/**
 * As linhas por que as fichas entraram na iniciativa, com as destas, que já estão nela. Quem entrou antes fica com a sua, a não ser que só
 * agora tenha ido para a ordem (`added`). Quem só foi para a cena não tem linha: se o mestre o puser na ordem à mão, vale o plano da hora.
 */
export function joinLines(before: readonly EnteredLine[], units: readonly Unit[], added: readonly Unit[]): EnteredLine[] {
    const lines = new Map(before.map((line) => [line.npcId, line]))
    for (const unit of units) if (unit.npcId && (added.includes(unit) || !lines.has(unit.npcId))) lines.set(unit.npcId, { npcId: unit.npcId, key: unit.key, side: unit.side })
    return [...lines.values()]
}
/** Quem disputa a iniciativa. O neutro entra na cena, mas não no combate; quem está a 0 PV só entra se o mestre marcar. */
export const fights = (unit: Pick<Unit, "side">) => unit.side !== "neutral"
export const downed = (row: Pick<Unit | Hero, "hp">) => !!row.hp && row.hp.current <= 0

/** O encontro está valendo na mesa agora? */
export type Stage = "ready" | "running" | "resolved"
export const stageOf = ({ outcome, started, combat }: { outcome: unknown; started: unknown; combat: { mine: boolean } }): Stage => (outcome ? "resolved" : started && combat.mine ? "running" : "ready")
/** O reforço que a rodada de agora lembra. */
export const dueWaves = <T extends { round: number | null; appliedAt: unknown }>(waves: readonly T[], round: number) => waves.filter((wave) => !wave.appliedAt && wave.round !== null && round >= wave.round)
