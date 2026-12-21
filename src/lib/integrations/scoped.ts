import { extendPersistence, IntegrationUpdateError, type IntegrationsPersistence } from "@nandobfer/integracoes/server"
import { deployment } from "./deployment"

// Na listagem, identidade inválida exclui só os dados do serviço.
// Acesso direto e gravações continuam exigindo a confirmação do ambiente.
function storageForList(name: "livekit" | "hocuspocus") {
    try {
        return deployment(name).storage
    } catch {
        return undefined
    }
}

export function scopedService(
    base: () => Promise<IntegrationsPersistence>,
    name: "livekit" | "hocuspocus",
    settings: (values: Record<string, unknown>) => unknown,
    invalidateRooms: () => void,
    withChange?: (save: () => Promise<void>) => Promise<void>,
) {
    const key = (id: string) => (id === name ? deployment(name).storage : id)
    async function protectDestination(id: string, save: () => Promise<void>, values?: Record<string, unknown>) {
        if (name !== "livekit" || id !== "storage_s3") return save()
        const { withGate } = await import("@/features/livekit/server/rotation")
        return withGate(
            true,
            async (held) => {
                const current = (await (await base()).configs.list()).find((row) => row.integrationId === id)?.publicValues
                if (
                    values &&
                    !["endpoint", "bucket", "region"].some(
                        (k) => "publicValues." + k in values && values["publicValues." + k] !== current?.[k],
                    )
                )
                    return save()
                const { sessions } = await import("@/features/campaigns/models/recordings")
                if (await sessions().findOne({ $or: [{ open: true }, { retryAudio: true }, { audioStatus: { $in: ["available", "deleting"] } }] }))
                    throw new IntegrationUpdateError(
                        "Há gravações neste destino. Conclua as sessões e remova os áudios antes de alterá-lo.",
                    )
                await held()
                await save()
            },
            true,
        )
    }
    function logical<T extends { integrationId: string }>(row: T): T {
        return row.integrationId.startsWith(name) && row.integrationId === key(name) ? { ...row, integrationId: name } : row
    }
    return extendPersistence(
        {
            configs: {
                async list() {
                    const storage = storageForList(name)
                    const rows = await (await base()).configs.list()
                    return rows
                        .filter((r) => !(r.integrationId === name || r.integrationId.startsWith(name + "_")) || r.integrationId === storage)
                        .map(logical)
                },
                async exists(id) {
                    return (await base()).configs.exists(key(id))
                },
                async create(id, a) {
                    await protectDestination(id, async () => (await base()).configs.create(key(id), a))
                },
                async set(id, v, a) {
                    const store = (await base()).configs
                    let policyOnly = false
                    if (id === name && Object.keys(v).some((k) => k.startsWith("publicValues."))) {
                        const fields = { ...(await store.list()).find((r) => r.integrationId === key(id))?.publicValues }
                        const days = v["publicValues.recordingRetentionDays"]
                        if (name === "livekit" && days !== undefined) {
                            if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 365)
                                throw new IntegrationUpdateError("Informe de 1 a 365 dias.")
                            policyOnly = Object.entries(v).every(
                                ([k, value]) =>
                                    k === "publicValues.recordingRetentionDays" ||
                                    (k.startsWith("publicValues.") && fields[k.slice(13)] === value),
                            )
                        }
                        for (const [k, value] of Object.entries(v))
                            if (k.startsWith("publicValues.")) Object.assign(fields, { [k.slice(13)]: value })
                        try {
                            settings(fields)
                        } catch {
                            throw new IntegrationUpdateError(
                                name === "livekit"
                                    ? "Confira o namespace e os endereços do LiveKit deste ambiente."
                                    : "Confira o namespace, a URL interna e o endereço WebSocket público /ws deste ambiente.",
                            )
                        }
                    }
                    const save = () => store.set(key(id), v, a)
                    if (policyOnly)
                        return store.set(key(id), { "publicValues.recordingRetentionDays": v["publicValues.recordingRetentionDays"] }, a)
                    if (id === name && withChange) await withChange(save)
                    else await protectDestination(id, save, v)
                    if (id === name) invalidateRooms()
                },
                async remove(id) {
                    const remove = async () => (await base()).configs.remove(key(id))
                    if (id === name && withChange) await withChange(remove)
                    else await protectDestination(id, remove)
                    if (id === name) invalidateRooms()
                },
            },
            statuses: {
                async list(ids) {
                    const storage = ids.includes(name) ? storageForList(name) : undefined
                    const keys = ids.flatMap((id) => (id === name ? (storage ?? []) : id))
                    if (!keys.length) return []
                    return (await (await base()).statuses.list(keys)).map(logical)
                },
                async get(id) {
                    const row = await (await base()).statuses.get(key(id))
                    return row && logical(row)
                },
                async markRunning(id, s, t) {
                    await (await base()).statuses.markRunning(key(id), s, t)
                },
                async save(id, s) {
                    await (await base()).statuses.save(key(id), s)
                },
            },
            logs: {
                async append(line) {
                    await (await base()).logs.append({ ...line, integrationId: key(line.integrationId) })
                },
                async list(id, o) {
                    return (await (await base()).logs.list(key(id), o)).map(logical)
                },
            },
        },
        base,
    )
}
