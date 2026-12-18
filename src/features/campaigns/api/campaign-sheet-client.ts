import type { CharacterSheetClientConfig } from "@/features/character-sheets/api/character-sheet-client-config"
import type { Campaign } from "../types"

export function campaignSheetClient(campaign: Campaign, id: string, revision: number, report: (message: string) => void, refresh: () => void) {
    const scope = ["campaigns", campaign.me.userId, campaign.id, "editor", id],
        apiBase = `/api/campaigns/${campaign.id}/characters`
    const controls = new Set<string>()
    let tail = Promise.resolve(),
        paused = false,
        stopped = false,
        conflict = false,
        pending = 0,
        dirty = false
    const transport: typeof fetch = async (input, init = {}) => {
        const write = !!init.method && init.method !== "GET"
        async function request() {
            if (stopped || conflict) throw new Error("Edição interrompida.")
            if (paused && write) throw new Error("Alteração não enviada. Reaplique após a reconexão.")
            const headers = new Headers(init.headers)
            if (write) headers.set("If-Match", String(revision))
            const response = await fetch(input, { ...init, headers })
            const payload = await response.json()
            if (stopped || conflict) throw new Error("Edição interrompida.")
            if (!response.ok) {
                if (response.status === 409) conflict = true
                throw new Error(payload.error || "Falha ao carregar ficha.")
            }
            const version = Number(response.headers.get("X-Revision"))
            if (write) {
                revision = version
                refresh()
            } else if (input === `${apiBase}/${id}`) {
                if (version < revision) throw new Error("Resposta desatualizada.")
                if (dirty && version > revision) {
                    conflict = true
                    report("Outra pessoa alterou a ficha. Guarde seu rascunho e reabra para continuar.")
                    throw new Error("Conflito de edição.")
                }
                revision = version
            }
            return Response.json(payload.data)
        }
        if (!write) {
            await tail
            return request()
        }
        pending++
        const task = tail.then(request)
        tail = task
            .then(
                () => undefined,
                (err) => {
                    if (!stopped) report(err.message)
                },
            )
            .finally(() => {
                pending--
            })
        return task
    }
    const config: CharacterSheetClientConfig = {
        scope,
        apiBase,
        transport,
        pendingControl: (key, active) => {
            if (active) controls.add(key)
            else controls.delete(key)
        },
        draft: (value) => {
            dirty = value
        },
        portrait: async (file) => {
            const form = new FormData()
            if (file) form.set("file", file)
            const response = await transport(`${apiBase}/${id}/portrait`, { method: file ? "POST" : "DELETE", body: file ? form : undefined })
            return (await response.json()).photo ?? ""
        },
    }
    return {
        config,
        scope,
        stop: () => {
            stopped = true
        },
        start: () => {
            stopped = false
        },
        pause: (value: boolean) => {
            paused = value
        },
        busy: () => pending > 0 || controls.size > 0,
    }
}
