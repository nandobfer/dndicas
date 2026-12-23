import type { ClientSession } from "mongoose"
import { clear } from "../../barriers/doors"
import type { Segment } from "../../barriers/schema"
import { reaches } from "../../floors/arrival"
import type { PassageView } from "../../floors/schema"
import { Passages, type PassageRow } from "../../models/floors"
import type { View } from "../../tokens/schema"
import type { Perspective } from "../vision-projection"
import { floorAt, floorsOf, multi, seatedAt, type Floor, type requireFloor } from "./access"

type Campaign = Parameters<typeof requireFloor>[0]
type End = { id: string; row: PassageRow; near: { x: number; y: number }; far: { x: number; y: number }; to: Floor; usable: boolean }
export type FloorContext = {
    /** Vínculos que estão no andar. */
    here: Set<string>
    floor: Floor
    ends: End[]
}
/** Extremidades das passagens neste andar. Só entram as que levam a outro andar publicado. */
export async function passageEnds(campaign: Campaign, sceneId: string, session: ClientSession | null = null): Promise<End[]> {
    const placeId = campaign.table?.placeId
    if (!placeId || !multi(campaign)) return []
    const rows = await Passages.find({
        campaignId: String(campaign._id),
        placeId,
        $or: [{ "a.sceneId": sceneId }, { "b.sceneId": sceneId }],
    })
        .sort({ _id: 1 })
        .session(session)
        .lean()
    return rows.flatMap((row) => {
        const forward = row.a.sceneId === sceneId,
            [near, far] = forward ? [row.a, row.b] : [row.b, row.a],
            to = floorAt(campaign, far.sceneId)
        return to ? [{ id: String(row._id), row, near, far, to, usable: forward || row.direction === "both" }] : []
    })
}
/** Contexto privado do andar para montar as projeções; ausente na mesa de uma cena só. */
export async function floorContext(campaign: Campaign, sceneId: string, session: ClientSession): Promise<FloorContext | undefined> {
    if (!multi(campaign)) return
    const here = await seatedAt(campaign, sceneId, session)
    return {
        here: new Set(here?.map((m) => m.id)),
        floor: floorsOf(campaign).find((f) => f.sceneId === sceneId)!,
        ends: await passageEnds(campaign, sceneId, session),
    }
}
/**
 * Passagens de um destinatário. O jogador só recebe as que enxerga agora, sem o destino: as secretas, as que só o mestre
 * usa e a chegada de uma passagem só de ida não aparecem para ele em nenhuma resposta. O alcance é de cada token dele e
 * não atravessa parede nem porta fechada (`walls`), mesmo que outro token enxergue a passagem; o mestre não é limitado.
 */
export function passageViews({ ends, floor }: FloorContext, items: View[], size: number, walls: Segment[], view?: Pick<Perspective, "sees">): PassageView[] {
    const movers = items.filter((t) => t.canMove && (t.kind === "character" || t.kind === "npc"))
    return ends.flatMap(({ id, row, near, to, usable }) => {
        if (view && (row.secret || row.mode === "master" || !usable || !view.sees(near))) return []
        const rise = (to.elevation ?? 0) - (floor.elevation ?? 0)
        return [
            {
                id,
                kind: row.kind,
                name: row.name,
                x: near.x,
                y: near.y,
                toward: rise > 0 ? ("up" as const) : rise < 0 ? ("down" as const) : ("level" as const),
                mode: row.mode,
                locked: row.locked,
                ...(view ? {} : { secret: row.secret }),
                reach: usable ? movers.filter((t) => reaches(t, near, size) && (!view || clear(t, near, walls))).map((t) => t.id) : [],
            },
        ]
    })
}
