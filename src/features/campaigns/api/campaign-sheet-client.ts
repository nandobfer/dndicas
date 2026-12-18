import type { CharacterSheetClientConfig } from "@/features/character-sheets/api/character-sheet-client-config"
import type { Campaign } from "../types"

export function campaignSheetClient(campaign: Campaign, id: string, revision: number, report: (message: string) => void, refresh: () => void) {
    const scope = ["campaigns", campaign.me.userId, campaign.id, "editor", id],
        apiBase = `/api/campaigns/${campaign.id}/characters`
    const controls = new Set<string>()
    // Só a primeira escrita da fila espera aqui. As demais aguardam a mesma cadeia.
    let resume: (() => void) | undefined
    let tail = Promise.resolve(),
        resumeRevision = revision,
        paused = false,
        stopped = false,
        conflict = false,
        pending = 0,
        dirty = false
    const transport: typeof fetch = async (input, init = {}) => {
        const write = !!init.method && init.method !== "GET"
        async function request() {
            while (write && paused && !stopped && !conflict) {
                await new Promise<void>((resolve) => { resume = resolve })
            }
            if (stopped || conflict) throw new Error("Edição interrompida.")
            // O evento pode chegar antes do X-Revision do PATCH anterior. Só agora a fila já processou essa resposta.
            if (write && resumeRevision > revision) {
                conflict = true
                report("Outra pessoa alterou a ficha. Guarde seu rascunho e reabra para continuar.")
                throw new Error("Conflito de edição.")
            }
            const headers = new Headers(init.headers)
            if (write) headers.set("If-Match", String(revision))
            const response = await fetch(input, { ...init, headers })
            const payload = await response.json()
            if (stopped || conflict) throw new Error("Edição interrompida.")
            if (!response.ok) {
                if (response.status === 409) {
                    conflict = true
                    report(payload.error || "Conflito de edição. Guarde seu rascunho e reabra a ficha.")
                }
                throw new Error(payload.error || "Falha ao carregar ficha.")
            }
            const version = Number(response.headers.get("X-Revision"))
            if (write) {
                revision = version
                refresh()
            } else if (input === `${apiBase}/${id}`) {
                if (version < revision) throw new Error("Resposta desatualizada.")
                if ((dirty || pending || controls.size) && version > revision) {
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
                    if (!stopped && !conflict) report(err.message)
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
            resume?.()
            resume = undefined
        },
        start: () => {
            stopped = false
        },
        pause: (value: boolean, latestRevision = revision) => {
            if (paused && !value && (pending || controls.size)) {
                resumeRevision = Math.max(resumeRevision, latestRevision)
            }
            paused = value
            if (!paused) {
                resume?.()
                resume = undefined
            }
        },
        busy: () => pending > 0 || controls.size > 0,
        hasDraft: () => dirty,
    }
}
