import mongoose from "mongoose"
import { distributions } from "../../../models/cast-distribution"
import { instance } from "../../materials/uploads"
import { free } from "../../structure/job"
import { measureLots } from "./metrics"
import { wakeDistributions } from "./wake"

/** Retomada (DND-157), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverDistributions(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await distributions().countDocuments({ instance: instance(), busy: true, ...free(Date.now()) })
    // Sem esperar: uma análise pode levar minutos.
    if (resumed) void import("./worker").then(({ sweepDistributions }) => sweepDistributions()).catch(() => undefined)
    // Só depois da fila, e sem poder pará-la: pedidos à IA que terminaram, ou foram parados, sem que o resumo saísse. A sessão deles já não está em andamento.
    const unmeasured = await distributions().find({ instance: instance(), "lots.0": { $exists: true } }, { projection: { _id: 1 } }).toArray().catch(() => [])
    for (const { _id } of unmeasured) await measureLots(_id)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da sessão, no máximo a cada 15 s. */
export async function resumeDistribution(sessionId: string) {
    const now = Date.now()
    if (now - (checked.get(sessionId) ?? 0) < 15000) return
    checked.set(sessionId, now)
    if (await distributions().findOne({ _id: sessionId, busy: true, ...free(now) }, { projection: { _id: 1 } })) wakeDistributions()
    await measureLots(sessionId)
}
