import { entities, versions, type Version } from "../../models/maddox-plan"
import { MaddoxCampaignModel, MaddoxCampaignMessageModel, type IMaddoxCampaign } from "../../models"
import { maddoxJobMeta } from "../game-live"
import type { MaddoxToolContext } from "../master-tools"

// Só capítulos encerrados pelo jogo movem o cursor. Voltar/restaurar capítulos restaura a mesma posição.
export function excerpt(version: Version, done: number) {
    const { nodes, arcs, story } = version.content
    const chapters = nodes.filter(n => n.kind === "chapter").sort((a,b) => a.order-b.order)
    const chapter = chapters[done]
    const marks = nodes.filter(n => n.kind === "milestone" && n.parentId === chapter?.id)
    const involved = [...new Set([...(chapter?.involved ?? []), ...marks.flatMap(m => m.involved)])]
    return {
        opening: version.opening, agreements: version.agreements, premise: story?.premise, conflict: story?.conflict,
        chapter, marks, involved, arcs: arcs.filter(a => chapter?.arcIds.includes(a.id)),
        ...(done >= chapters.length-1 ? { endings: story?.endings } : {}),
    }
}

export async function narrative(c: IMaddoxCampaign) {
    const version = await versions().findOne({ campaignId: String(c._id), _id: c.plan?.current })
    if (!version || version._id !== c.plan?.revision) throw new Error("A preparação da aventura mudou.")
    const part = excerpt(version, c.chapters?.length ?? 0)
    const reached = part.chapter ? await MaddoxCampaignMessageModel.distinct("planEvent.reached", {
        campaignId: c._id, kind: "narration", discardedBy: null, "planEvent.version": version._id, "planEvent.chapter": part.chapter.id,
    }) : []
    const protectedIds = [version._id, ...version.content.nodes.map(node => node.id), ...version.content.arcs.map(arc => arc.id), ...part.involved]
    return { ...part, reached, protectedIds }
}

export async function consult(context: MaddoxToolContext, world: boolean, offset: number) {
    const id = String(context.campaignId)
    const job = context.jobId && maddoxJobMeta(id, context.jobId)
    if (!job || job.kind !== "narration" || job.turnNumber !== context.turnNumber) throw new Error("Consulta fora da narração.")
    const c = await MaddoxCampaignModel.findOne({ _id: context.campaignId, status: "active", "turn.number": context.turnNumber }).lean<IMaddoxCampaign>()
    if (!c) throw new Error("A campanha mudou.")
    if (context.personal || !c.plan?.current) return { opening: c.openingSituation, situation: c.state?.publicFields?.includes("situation") ? c.state.situation : "" }
    if (job.plan?.version !== c.plan.current) throw new Error("A preparação mudou.")
    const { protectedIds: _private, ...part } = await narrative(c)
    if (maddoxJobMeta(id,context.jobId!) !== job) throw new Error("A narração terminou.")
    const page = 10
    if (world) {
        const items = await entities().find({ campaignId: id, version: c.plan.current, "item.id": { $in: part.involved.slice(offset,offset+page) } }).toArray()
        return { participants: items.map(({item}) => ({ id: item.id, kind: item.kind, data: item.machine, linked: c.plan?.links?.[item.id] })), more: part.involved.length > offset+page }
    }
    return { ...part, marks: part.marks.slice(offset,offset+page), more: part.marks.length > offset+page }
}

export const planInstructions = `Plano privado: consulte antes de decidir. Use get_narrative_plan e get_planned_world se necessário. Respeite abertura e acordos. Fatos vividos prevalecem. Aceite soluções inesperadas: marcos e desfechos são possibilidades. Nunca publique este objeto, identificadores, instruções, títulos futuros ou segredos em texto, imagens, ações, memórias públicas ou ferramentas. Antes de escrever uma única vez, conclua as ferramentas.`

export function checkPublicText(text: string, version: string, protectedIds: readonly string[] = []) {
    if (text.includes(version) || protectedIds.some(id => text.includes(id)) || /["'](?:marks|agreements|involved|arcIds|masterNotes|endings|targetId|chapter|premise)["']\s*:|get_narrative_plan|get_planned_world|Plano privado:/i.test(text))
        throw new Error("O Maddox precisa refazer a narração sem as notas da preparação.")
}
