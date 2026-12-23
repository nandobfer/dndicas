import type { ClientSession } from "mongoose"
import { daylight } from "../../vision/schema"
import { MemberModel } from "../../models"
import { Tokens } from "../../models/tokens"
import type { Grid } from "../../maps/schema"
import type { Board } from "../../tokens/schema"
import { resolveTokenOrder } from "../../tokens/geometry"
import { shareGroups } from "../../tokens/groups"
import { missing } from "../access"
import { readBarrierGeometry, projectBarriers, withReach, type Scope } from "../barrier-scenes"
import { passageViews, type FloorContext } from "../floors/passages"
import { tokenAccess } from "../token-access"
import { knownDoor, projectScene, type Perspective } from "../vision-projection"

// A leitura ocorre dentro da transação da alteração, depois das escritas. A função
// resultante não consulta o banco e nunca atravessa a fronteira HTTP.
export async function roomScene(scope: Scope, grid: Grid, version: number, sequence: number, revision: number, session: ClientSession, floor?: FloorContext) {
    const rows = await Tokens.find(scope).select("live").session(session).lean()
    const list = rows.flatMap((r) => (r.live ? [r.live] : [])).sort(resolveTokenOrder)
    const access = await tokenAccess(scope.campaignId, "", false, list, session, `/api/campaigns/${scope.campaignId}/table/tokens`, version, floor && scope.sceneId)
    const { graph: live, stamp, segments, pending } = await readBarrierGeometry(scope, session)
    const project = projectScene(list, access, live, grid)
    const members = (
        await MemberModel.find({ campaignId: scope.campaignId, status: "joined", role: { $ne: "owner" } })
            .select("_id")
            .session(session)
            .lean()
    ).map((m) => String(m._id))
    const views = new Map<string, ReturnType<typeof project>>()
    const previous = new Map<string, Perspective>()
    function view(id: string, owner = false) {
        if (!owner && !members.includes(id)) throw missing()
        let v = views.get(id)
        if (!v) views.set(id, (v = project(id, owner, previous.get(id))))
        return v
    }
    function build(memberId: string, owner: boolean, as?: string) {
        const perspective = view(memberId, owner)
        // A preparação privada pendente é sinalizada só ao mestre (DND-117).
        const barriers = { ...projectBarriers(live, stamp, owner), ...(owner && pending ? { pending: true } : {}) }
        const items = shareGroups(list.filter((t) => perspective.ids.has(t.id)).map((t) => access(t, { memberId, owner }).view))
        if (!owner) barriers.doors = withReach(barriers.doors.filter((d) => knownDoor(perspective, d)), live, items, grid.size)
        const board: Board = {
            version,
            revision,
            sequence,
            conflicts: [],
            barriers,
            vision: {
                as,
                empty: perspective.empty,
                shared: perspective.ambient.shared,
                ...(owner ? { ambient: perspective.ambient, missing: members.filter((id) => (!floor || floor.here.has(id)) && view(id).empty) } : {}),
            },
            items,
            ...(floor ? { passages: passageViews(floor, items, grid.size, segments, owner ? undefined : perspective) } : {}),
        }
        return { board, perspective }
    }
    return Object.assign(build, { view, previous, sequence, stamp, segments, tokens: rows, members, ambient: live.ambient ?? daylight })
}
export type RoomScene = Awaited<ReturnType<typeof roomScene>>
