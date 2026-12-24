import mongoose from "mongoose"
import { assemblies } from "../../../models/atlas-assembly"
import { chapterPreps } from "../../../models/chapters"
import { sessionPreps } from "../../../models/session-prep"
import { structures } from "../../../models/structure"
import type { AssemblyTrigger } from "../../../atlas/assembly-schema"
import { instance } from "../../materials/uploads"
import { free } from "../../structure/job"
import { requestAssembly } from "./request"
import { wakeAssemblies } from "./wake"

const HOUR = 3_600_000
/** Dá tempo ao pedido que segue a própria aprovação. */
const GRACE = 30_000

/** Aprovações da última hora cujo pedido se perdeu (o servidor caiu logo depois do commit). As antigas esperam o mestre: ele vê a estimativa antes. */
async function missed(): Promise<number> {
    const now = Date.now()
    const recent = { $gte: now - HOUR, $lte: now - GRACE }
    const own = { instance: instance() }
    const [structured, chapters, sessions] = await Promise.all([
        structures().find({ ...own, approvedAt: recent }, { projection: { ownerId: 1, approvedAt: 1 } }).toArray(),
        chapterPreps().find({ ...own, appliedAt: recent }, { projection: { campaignId: 1, ownerId: 1, appliedAt: 1 } }).toArray(),
        sessionPreps().find({ ...own, state: "ready", finishedAt: recent }, { projection: { campaignId: 1, ownerId: 1, finishedAt: 1 } }).toArray(),
    ])
    const last = new Map<string, { ownerId: string; at: number; trigger: Exclude<AssemblyTrigger, "master"> }>()
    const add = (campaignId: string, ownerId: string, at: number, trigger: Exclude<AssemblyTrigger, "master">) => at > (last.get(campaignId)?.at ?? 0) && last.set(campaignId, { ownerId, at, trigger })
    for (const row of structured) add(row._id, row.ownerId, row.approvedAt!, "structure")
    for (const row of chapters) add(row.campaignId, row.ownerId, row.appliedAt!, "chapter")
    for (const row of sessions) add(row.campaignId, row.ownerId, row.finishedAt!, "session")
    if (!last.size) return 0
    const known = new Map((await assemblies().find({ _id: { $in: [...last.keys()] } }, { projection: { requestedAt: 1 } }).toArray()).map((row) => [row._id, row.requestedAt]))
    const lost = [...last].filter(([id, { at }]) => (known.get(id) ?? 0) < at)
    for (const [campaignId, { ownerId, trigger }] of lost) await requestAssembly(campaignId, ownerId, trigger)
    return lost.length
}

/** Retomada (DND-155), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverAssemblies(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const found = await missed()
    const resumed = await assemblies().countDocuments({ instance: instance(), state: "running", ...free(Date.now()) })
    // Sem esperar: uma montagem pode levar muitos minutos.
    void import("./worker").then(({ sweepAssemblies }) => sweepAssemblies()).catch(() => undefined)
    return found + resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeAssembly(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await assemblies().findOne({ _id: campaignId, state: "running", ...free(now) }, { projection: { _id: 1 } })) wakeAssemblies()
}
