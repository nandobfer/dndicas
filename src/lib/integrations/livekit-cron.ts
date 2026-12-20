import type { IntegrationsPersistence } from "@nandobfer/integracoes/server"
import { LIVEKIT_JOB } from "./catalog"
import { deployment } from "./deployment"

// A central usa jobId tanto para o próximo disparo quanto para o lease.
// Só o identificador persistido do LiveKit varia por implantação.
export function liveKitCron(
    base: () => Promise<IntegrationsPersistence>,
    env: Record<string, string | undefined> = process.env,
): IntegrationsPersistence["cronStates"] {
    // A identificação inválida deve suspender apenas o LiveKit, sem interromper o tick inteiro.
    function localKey() {
        try {
            return `${LIVEKIT_JOB}:${deployment("livekit", env).instance}`
        } catch {
            return undefined
        }
    }
    const key = (id: string) => (id === LIVEKIT_JOB ? localKey() : id)
    const sharedInPreview = (id: string) => id !== LIVEKIT_JOB && !!(env.OPEX_PREVIEW || env.OPEX_PREVIEW_URL)
    return {
        async list() {
            const rows = await (await base()).cronStates.list()
            return rows.flatMap((row) => {
                if (row.jobId === LIVEKIT_JOB) return []
                if (!row.jobId.startsWith(`${LIVEKIT_JOB}:`)) return [row]
                return row.jobId === key(LIVEKIT_JOB) ? [{ ...row, jobId: LIVEKIT_JOB }] : []
            })
        },
        async ensure(id, initial) {
            const job = key(id)
            if (job && !sharedInPreview(id)) await (await base()).cronStates.ensure(job, initial)
        },
        async reschedule(id, next, options) {
            const job = key(id)
            if (!job || sharedInPreview(id)) return false
            return (await base()).cronStates.reschedule(job, next, options)
        },
        async claim(id, claim) {
            const job = key(id)
            if (!job || (claim.due && sharedInPreview(id))) return false
            return (await base()).cronStates.claim(job, claim)
        },
        async defer(id, next) {
            const job = key(id)
            if (!job || sharedInPreview(id)) return false
            return (await base()).cronStates.defer(job, next)
        },
        async finish(id, owner, result) {
            const job = key(id)
            if (job) await (await base()).cronStates.finish(job, owner, result)
        },
    }
}
