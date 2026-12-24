import mongoose from "mongoose"
import { copies } from "../../models/adventures"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeCopies } from "./wake"

/** Retomada (DND-146), na subida do servidor, na leitura da tela e na rotina de 1 minuto: o andamento e a posse estão no banco. */
export async function recoverCopies(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await copies().countDocuments({ instance: instance(), state: "running", ...free(Date.now()) })
    void import("./worker").then(({ sweepCopies }) => sweepCopies()).catch(() => undefined)
    return resumed
}

let checked = 0
/** Leitura da tela: no máximo a cada 15 s. */
export async function resumeCopies(ownerId: string) {
    const now = Date.now()
    if (now - checked < 15000) return
    checked = now
    if (await copies().findOne({ ownerId, state: "running", ...free(now) }, { projection: { _id: 1 } })) wakeCopies()
}
