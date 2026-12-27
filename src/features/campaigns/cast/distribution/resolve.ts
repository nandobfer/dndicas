import { centerOf } from "../../encounters/placement"
import { encounterScene } from "../../encounters/lineup"
import type { EncounterPlan } from "../../encounters/types"
import type { CastMemberDoc } from "../../models/cast"
import { needsMap, type PlaceKind } from "../../scene-prep/constants"
import type { Occurrence } from "./types"

/** Quem o roteiro põe em cada cena, sempre pelos ids: nome igual nunca liga ninguém. Sem IA e sem custo. Módulo puro. */

export type CastRow = Pick<CastMemberDoc, "_id" | "name" | "listed" | "places" | "slots" | "token" | "sheet">
export interface ScriptScene {
    id: string
    /** Cena da mesa ligada a ela. */
    sceneId: string | null
    /** O que a preparação do lugar escolheu; nulo, nada ainda. */
    kind: PlaceKind | null
}
export type EncounterRow = Pick<EncounterPlan, "sceneId" | "sceneChosen" | "mapKey" | "units" | "areas" | "waves"> & { id: string }
export interface Sheet {
    name: string
    /** Lado da criatura, em casas. */
    side: number
}
export interface Script {
    members: readonly CastRow[]
    scenes: readonly ScriptScene[]
    /** Só os que o mestre já abriu: os outros seguem a cena do roteiro. */
    encounters: readonly EncounterRow[]
    /** Fichas ativas da campanha. */
    sheets: ReadonlyMap<string, Sheet>
    /** Mapa de agora em cada cena da mesa que existe. */
    maps: ReadonlyMap<string, string>
}

export const occurrenceKey = (castId: string, slot: number, placeId: string | null) => `${castId}:${slot}:${placeId ?? ""}`

export function resolveOccurrences({ members, scenes, encounters, sheets, maps }: Script): Occurrence[] {
    const script = new Map(scenes.map((scene) => [scene.id, scene]))
    const plans = new Map(encounters.map((row) => [row.id, row]))
    const alive = (id: string | null | undefined) => (id && maps.has(id) ? id : null)
    return members.flatMap((member) => {
        if (!member.listed) return []
        // A mesma pessoa com trecho próprio e numa linha do encontro é uma ocorrência só.
        const byPlace = new Map<string | null, CastRow["places"]>()
        for (const place of member.places) byPlace.set(place.sceneId, [...(byPlace.get(place.sceneId) ?? []), place])
        const slots = member.slots.filter((slot) => slot.state !== "gone")
        // Todas as vagas foram removidas pelo mestre: ninguém entra. Sem vaga nenhuma, a ficha ainda não foi escolhida.
        if (!slots.length && member.slots.length) return []
        const wanted = slots.length ? slots : [{ n: 1, npcId: null }]
        return [...byPlace].flatMap(([placeId, places]) =>
            wanted.map(({ n, npcId }): Occurrence => {
                const scene = placeId ? script.get(placeId) : undefined
                const unit = `${member._id}:${n}`
                const fights = places
                    .filter((place) => place.kind === "encounter")
                    .map(({ blockId }) => {
                        const plan = plans.get(blockId)
                        return { id: blockId, plan, unit: plan?.units.find((row) => row.key === unit) }
                    })
                // Fora de um encontro, ainda pode estar no outro da mesma cena.
                const fight = fights.find((row) => !row.unit?.out) ?? fights[0]
                const linked = scene?.sceneId ?? null
                // "Nenhuma cena" por escolha do mestre não volta à do roteiro.
                const sceneId = fight?.plan?.sceneChosen && !fight.plan.sceneId ? null : (alive(encounterScene(fight?.plan ?? null, linked)) ?? alive(linked))
                const wave = fight?.plan?.waves.find((row) => row.id === fight.unit?.waveId)
                const entry = wave && fight?.plan?.areas.find((area) => area.id === wave.entryId)
                const sheet = npcId ? sheets.get(npcId) : undefined
                const label = member.token.name ?? sheet?.name
                const position = fight?.unit?.position ?? null
                const speaks = places.some((place) => place.kind === "npc")
                return {
                    key: occurrenceKey(member._id, n, placeId),
                    castId: member._id,
                    slot: n,
                    name: ((member.token.name && member.slots.length > 1 ? `${label} ${n}` : label) || member.name || "Sem nome").slice(0, 120),
                    npcId: sheet ? npcId : null,
                    side: member.token.side ?? sheet?.side ?? 1,
                    // Só o trecho não diz que ele está à vista: entra oculto, para o mestre conferir.
                    hidden: fight ? (fight.unit?.hidden ?? member.token.hidden) : true,
                    placeId,
                    sceneId,
                    encounterId: fight?.id ?? null,
                    waveId: wave?.id ?? null,
                    mark: position && { position, checked: !!sceneId && fight?.plan?.mapKey === maps.get(sceneId) },
                    entry: entry ? centerOf(entry) : null,
                    speaks,
                    held: heldBack(),
                }
                function heldBack(): Occurrence["held"] {
                    if (fight?.unit?.out) return { situation: "out", reason: "encounter" }
                    if (!sceneId) {
                        if (scene?.kind && !needsMap(scene.kind)) return { situation: "ambience", reason: "ambience" }
                        return scene || fight ? { situation: "waiting-map", reason: "map" } : { situation: "review", reason: "scene" }
                    }
                    if (!member.sheet.choice) return { situation: "waiting-sheet", reason: "choice" }
                    if (!npcId) return { situation: "waiting-sheet", reason: "sheet" }
                    return sheet ? null : { situation: "waiting-sheet", reason: "lost" }
                }
            }),
        )
    })
}

/**
 * Uma ficha tem um token só em cada mapa, mesmo que duas cenas do roteiro usem o mesmo. O primeiro da lista decide: quem tem posição
 * marcada, depois quem está num encontro.
 */
export function shareTokens(rows: readonly Occurrence[]): Occurrence[][] {
    const groups = new Map<string, Occurrence[]>()
    for (const row of rows) {
        const id = row.npcId && row.sceneId ? `${row.sceneId}:${row.npcId}` : row.key
        groups.set(id, [...(groups.get(id) ?? []), row])
    }
    const rank = (row: Occurrence) => (row.mark ? 0 : row.encounterId ? 1 : 2)
    return [...groups.values()].map((group) => [...group].sort((a, b) => rank(a) - rank(b)))
}
