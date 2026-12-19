import { extendPersistence, IntegrationUpdateError, type IntegrationsPersistence } from "@nandobfer/integracoes/server"
import { environment, settings } from "./environment"
import { invalidateRooms } from "./lifecycle"
const name = "hocuspocus"
export function scopedPersistence(base: () => Promise<IntegrationsPersistence>) {
    const key = (id: string) => (id === name ? environment().storage : id)
    function logical<T extends { integrationId: string }>(row: T): T {
        return row.integrationId.startsWith(name) && row.integrationId === key(name) ? { ...row, integrationId: name } : row
    }
    return extendPersistence(
        {
            configs: {
                async list() {
                    let storage: string | undefined
                    try {
                        storage = key(name)
                    } catch {
                        /* Não expor nenhuma configuração Hocuspocus sem identidade. */
                    }
                    const rows = await (await base()).configs.list()
                    return rows.filter((r) => !/^hocuspocus(?:_|$)/.test(r.integrationId) || r.integrationId === storage).map(logical)
                },
                async exists(id) {
                    return (await base()).configs.exists(key(id))
                },
                async create(id, a) {
                    await (await base()).configs.create(key(id), a)
                },
                async set(id, v, a) {
                    const store = (await base()).configs
                    if (id === name && Object.keys(v).some((k) => k.startsWith("publicValues."))) {
                        const fields = { ...(await store.list()).find((r) => r.integrationId === key(id))?.publicValues }
                        for (const [k, value] of Object.entries(v))
                            if (k.startsWith("publicValues.")) Object.assign(fields, { [k.slice(13)]: value })
                        try {
                            settings(fields)
                        } catch {
                            throw new IntegrationUpdateError(
                                "Confira o namespace, a URL interna e o endereço WebSocket público /ws deste ambiente.",
                            )
                        }
                    }
                    await store.set(key(id), v, a)
                    if (id === name) invalidateRooms()
                },
                async remove(id) {
                    await (await base()).configs.remove(key(id))
                    if (id === name) invalidateRooms()
                },
            },
            statuses: {
                async list(ids) {
                    return (await (await base()).statuses.list(ids.map(key))).map(logical)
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
