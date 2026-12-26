import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { CampaignModel } from "../../models"
import { applyPlan, PlanError } from "../../plan/commands"
import type { PlanCommand } from "../../plan/schema"
import { placeBlock, sceneIndex } from "../../session-prep/arrange"
import { PREP_LIMITS } from "../../session-prep/constants"
import { emptyBlock, type PrepBlock } from "../../session-prep/types"
import type { PrepContent } from "../../session-prep/schema"
import { checkRoute, isBlocked } from "../../session-routes/check"
import { ROUTE_LABELS, isEditableRoute, type RouteKey } from "../../session-routes/constants"
import { planStarted } from "../../session-routes/dto"
import { pendingExtras, routeScenes } from "../../session-routes/effective"
import { draftRoute, type Route, type RouteExtra } from "../../session-routes/types"
import { requestDistribution } from "../cast/distribution/request"
import { ownerTransaction } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { notifyPlan } from "../plan/realtime"
import { aliveResources } from "../plan/references"
import { countRouteChoice, measurePreparation } from "../preparation-telemetry"
import { livedSession } from "../session-prep/access"
import { storePrepBlocks } from "../session-prep/blocks"
import { announce } from "../session-prep/commands"
import { changePlan, openScript } from "../session-prep/edit"
import { existingEntries } from "../session-prep/versions"
import type { ClientSession } from "mongoose"
import { routeConflict, storeRoutes } from "./access"
import { orConflict, requireIdle } from "./commands"
import { checkInputOf, loadRouteContext, type RouteContext } from "./context"

/** O caminho que vale para a sessão (DND-175). Voltar ao Planejado é sempre possível, e nada do roteiro se perde ao trocar. */

export const playingNow = () => new DomainError(409, "Há uma partida em andamento nesta sessão. Encerre-a antes de trocar o caminho.", "PLAY_OPEN")

/** As cenas novas do Estendido entram no plano com o id que já tinham, no lugar em que o caminho as mostra. Também durante a partida (DND-178). */
export async function addExtras(viewer: JournalViewer, sessionId: string, context: RouteContext, route: Route, extras: readonly RouteExtra[], session: ClientSession) {
    const { campaignId } = viewer
    const editing = await openScript(viewer, session, sessionId, { keep: true })
    if (editing.scenes.length + extras.length > PREP_LIMITS.scenes * 2) throw new DomainError(400, `Uma sessão aceita até ${PREP_LIMITS.scenes * 2} cenas.`, "PREP_LIMIT")
    // Algo excluído desde a proposta sai da cena nova, sem impedir a escolha.
    const people = await existingEntries(campaignId, [...new Set(extras.flatMap((extra) => extra.involved))], session)
    const alive = await aliveResources(campaignId, { scenes: extras.flatMap((extra) => extra.sceneId ?? []), images: extras.flatMap((extra) => extra.imageId ?? []) }, session)
    const kept = (id: string | null) => (id && alive.has(id) ? id : null)
    const byId = new Map(extras.map((extra) => [extra.id, extra]))
    const commands: PlanCommand[] = []
    let { content } = editing
    let blocks: PrepBlock[] = editing.blocks
    try {
        routeScenes(context.script, route).forEach(({ id }, position) => {
            const extra = byId.get(id)
            if (!extra) return
            const { title, summary, text, minutes, involved, sceneId, imageId } = extra
            const command: PlanCommand = {
                type: "add", id, kind: "scene", parentId: sessionId, index: sceneIndex(content, sessionId, id, position),
                changes: { title, summary, involved: involved.filter((entry) => people.has(entry)), sceneId: kept(sceneId), imageId: kept(imageId) },
            }
            commands.push(command)
            content = applyPlan(content, [command])
            const written: PrepContent[] = [{ ...emptyBlock("pace"), required: false, minutes }, ...(text ? [{ kind: "development" as const, title: "", text }] : [])]
            for (const row of written) blocks = placeBlock(blocks, { id: randomUUID(), sessionId, sceneId: id, order: 0, content: row, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1 }, id, null)
        })
    } catch (error) {
        throw error instanceof PlanError ? new DomainError(400, error.message, error.code) : error
    }
    await changePlan(editing, editing.plan.revision, commands, undefined, true)
    await storePrepBlocks(campaignId, editing.blocks, blocks, session)
}

async function choose(master: Master, sessionId: string, revision: number, key: RouteKey) {
    return ownerTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId } = viewer
        // Começar uma partida também escreve na campanha: as duas coisas ao mesmo tempo se esperam, e a partida nunca usa meia troca.
        await CampaignModel.updateOne({ _id: campaignId }, { $set: { updatedAt: new Date() } }, { session })
        const context = await loadRouteContext(campaignId, sessionId, session)
        const { doc } = context
        const plan = isEditableRoute(key) ? doc.routes[key] : null
        // O mesmo pedido de novo, ou um clique no que já está em uso.
        if (plan ? doc.applied?.key === key && JSON.stringify(doc.applied.plan) === JSON.stringify(plan) : !doc.applied) return { changed: false, added: 0 }
        if (context.happened) throw livedSession()
        if (context.playing) throw playingNow()
        if (doc.revision !== revision) throw routeConflict()
        if (!isEditableRoute(key) || !plan) {
            await storeRoutes(doc, { applied: null }, session)
            return { changed: true, added: 0 }
        }
        await requireIdle(campaignId, sessionId, key, session)
        if (!planStarted(plan)) throw new DomainError(400, `Monte o caminho ${ROUTE_LABELS[key]} antes de usar.`, "ROUTE_EMPTY")
        const route = draftRoute(doc, key)
        const issues = checkRoute(checkInputOf(context), route)
        if (isBlocked(issues)) throw new DomainError(409, issues[0]!.text, "ROUTE_BLOCKED", { issues: issues.filter((issue) => issue.level === "block") })
        const extras = pendingExtras(context.script, route)
        if (extras.length) await addExtras(viewer, sessionId, context, route, extras, session)
        await storeRoutes(doc, { applied: { key, plan }, added: [...doc.added, ...extras.map((extra) => extra.id)] }, session)
        return { changed: true, added: extras.length }
    }).catch(orConflict)
}

export async function chooseRoute(master: Master, sessionId: string, revision: number, key: RouteKey) {
    const { changed, added } = await measurePreparation("route.choose", () => choose(master, sessionId, revision, key), { skip: (done) => !done.changed })
    if (!changed) return
    countRouteChoice(key)
    await announce(master, sessionId, "caminho-escolher", { route: key, added })
    if (!added) return
    await notifyPlan(master.campaignId, master.userId)
    await requestDistribution(master.campaignId, master.userId, sessionId)
}
