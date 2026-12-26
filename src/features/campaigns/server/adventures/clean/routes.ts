import type { SessionRoutesDoc } from "../../../models/session-routes"
import { EDITABLE_ROUTES } from "../../../session-routes/constants"
import type { RoutePlan } from "../../../session-routes/types"
import { kept, keptIn, type CleanContext } from "./common"
import { ref } from "./script"
import { cleanTexts } from "./text"

/** Caminhos de duração (DND-179): Essencial e Estendido vão com tudo o que o mestre ajustou; qual deles o grupo usou, não. */
export interface RouteScope {
    /** Cenas da sessão no plano que vai, na ordem. */
    scenes: readonly string[]
    /** O plano, na versão escolhida, tem a cena. */
    planned(id: string): boolean
    /** O plano de agora tem a cena. */
    current(id: string): boolean
    /** A impressão da cena no destino. */
    print(sceneId: string, before: string): string
}

export function cleanRoutes(doc: SessionRoutesDoc, ctx: CleanContext, { scenes, planned, current, print }: RouteScope): SessionRoutesDoc | null {
    if (!ctx.has(doc._id)) return null
    // Já entrou no plano e não vai: o mestre a deixou de fora agora ou a tirou de lá antes. Voltar como proposta seria trazê-la de novo. Só a que
    // continua no plano de agora e ainda não existia na versão escolhida volta a ser a proposta que era.
    const out = new Set(doc.added.filter((id) => !ctx.has(id) && (planned(id) || !current(id))))
    const plan = (route: RoutePlan): RoutePlan => {
        const extras = route.extras.filter((extra) => !out.has(extra.id))
        const extra = new Set(extras.map((row) => row.id))
        const goes = (id: string) => ctx.has(id) || extra.has(id)
        /** A cena que vinha antes ficou de fora: vale a anterior a ela que foi. */
        const after = (id: string | null) => {
            if (id === null) return null
            const at = scenes.indexOf(id)
            return scenes.slice(0, at < 0 ? undefined : at + 1).findLast((scene) => ctx.has(scene)) ?? null
        }
        return {
            target: route.target,
            scenes: route.scenes.filter((row) => goes(row.id)).map((row) => ({ ...row, print: row.print && print(row.id, row.print) })),
            clues: route.clues.filter((row) => ctx.has(row.id) && goes(row.sceneId)).map((row) => ({ ...row, source: ref(row.source, ctx) })),
            extras: extras.map((row) => ({ ...row, after: after(row.after), involved: keptIn(row.involved, ctx), sceneId: kept(row.sceneId, ctx), imageId: kept(row.imageId, ctx) })),
        }
    }
    const routes = Object.fromEntries(EDITABLE_ROUTES.map((key) => [key, plan(doc.routes[key])])) as SessionRoutesDoc["routes"]
    const added = doc.added.filter((id) => ctx.has(id))
    if (!added.length && !Object.values(routes).some((route) => route.target !== null || route.scenes.length || route.clues.length || route.extras.length)) return null
    return cleanTexts({ _id: doc._id, campaignId: doc.campaignId, routes, added, applied: null, revision: 1, updatedAt: ctx.now }, ctx)
}
