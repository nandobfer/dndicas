import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { routeRuns } from "../../models/session-routes"
import { applyRoute, RouteError } from "../../session-routes/apply"
import type { EditableRoute } from "../../session-routes/constants"
import type { RouteCommand } from "../../session-routes/schema"
import { catalogNames } from "../journal/catalog"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { aliveResources } from "../plan/references"
import { livedSession } from "../session-prep/access"
import { announce } from "../session-prep/commands"
import { existingEntries } from "../session-prep/versions"
import { routeConflict, routeRunning, storeRoutes } from "./access"
import { loadRouteContext } from "./context"

/** O que o mestre ajusta num caminho (DND-175). Só a proposta muda: o caminho em uso continua como foi escolhido. */

const wrong = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")
export const routeRefusal = (error: unknown) => (error instanceof RouteError ? new DomainError(error.missing ? 404 : 400, error.message, error.missing ? "NOT_FOUND" : "INVALID_ROUTE") : error)

/** Duas janelas criam a primeira gravação ao mesmo tempo: uma delas relê. */
export const orConflict = (error: { code?: number }) => {
    throw error.code === 11000 ? routeConflict() : error
}
export async function requireIdle(campaignId: string, sessionId: string, route: EditableRoute, session: ClientSession) {
    if (await routeRuns().findOne({ _id: `${sessionId}:${route}`, campaignId, job: { $ne: null }, "job.clueId": null, "job.until": { $gt: Date.now() } }, { session, projection: { _id: 1 } })) throw routeRunning()
}

/** Um caminho só cita o que já existe na campanha. Nada é criado aqui. */
async function checkCited(campaignId: string, command: RouteCommand, session: ClientSession) {
    if (command.type === "clue" && command.to?.source) {
        const { source } = command.to
        const found = source.type === "entry" ? await existingEntries(campaignId, [source.id], session) : await catalogNames([{ kind: source.kind, id: source.id }], session)
        if (!found.size) throw wrong("Quem ou o que leva a esta pista não existe mais.")
    }
    if (command.type !== "extra") return
    const { involved, sceneId, imageId } = command.extra
    const people = [...new Set(involved)]
    if ((await existingEntries(campaignId, people, session)).size !== people.length) throw wrong("Um registro escolhido não existe mais na campanha.")
    const wanted = [sceneId, imageId].filter((id): id is string => id !== null)
    if ((await aliveResources(campaignId, { scenes: sceneId ? [sceneId] : [], images: imageId ? [imageId] : [] }, session)).size !== wanted.length) throw wrong("O mapa ou a imagem escolhida não existe mais na campanha.")
}

export async function commandRoute(master: Master, sessionId: string, revision: number, command: RouteCommand) {
    await ownerTransaction(master.campaignId, master.userId, async ({ campaignId }, session) => {
        const { doc, script, happened } = await loadRouteContext(campaignId, sessionId, session)
        if (happened) throw livedSession()
        if (doc.revision !== revision) throw routeConflict()
        await requireIdle(campaignId, sessionId, command.route, session)
        await checkCited(campaignId, command, session)
        const plan = (() => {
            try {
                return applyRoute(doc.routes[command.route], command, script, doc.added)
            } catch (error) {
                throw routeRefusal(error)
            }
        })()
        await storeRoutes(doc, { routes: { ...doc.routes, [command.route]: plan } }, session)
    }).catch(orConflict)
    await announce(master, sessionId, `caminho-${command.type}`, { route: command.route })
}
