import { refsOf } from "../../session-prep/types"
import type { EditableRoute } from "../../session-routes/constants"
import { emptyRoute } from "../../session-routes/types"
import type { Master } from "../materials/access"
import { citedIn, stockOf } from "../session-prep/queries"
import { loadRouteContext } from "./context"
import type { RouteInput } from "./prompts"

/** O que a IA lê para propor um caminho (DND-175): o roteiro e os nomes do que a campanha já tem. */
export async function inputOf(master: Master, sessionId: string, route: EditableRoute, minutes: number | null): Promise<RouteInput> {
    const context = await loadRouteContext(master.campaignId, sessionId)
    const { script, doc, content, node } = context
    const refs = script.blocks.flatMap((block) => refsOf(block.content))
    const cited = await citedIn(master, [], refs, script.scenes.flatMap((scene) => scene.involved))
    const stock = await stockOf(master.campaignId, cited.docs)
    // Só o que esta sessão já usa: a biblioteca inteira encheria o pedido sem ajudar a escolher.
    const used = (key: "sceneId" | "imageId", rows: typeof stock.scenes) => rows.filter((row) => script.scenes.some((scene) => scene[key] === row.id))
    return {
        key: route,
        minutes,
        planned: context.minutes,
        session: { title: node.title, summary: node.summary },
        script,
        nodes: content.nodes,
        before: doc.routes[route] ?? emptyRoute(),
        added: doc.added,
        people: cited.entries.map((entry) => ({ id: entry.id, name: entry.title })),
        catalog: cited.catalog,
        maps: used("sceneId", stock.scenes),
        images: used("imageId", stock.images),
    }
}
