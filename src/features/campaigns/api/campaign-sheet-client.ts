import type { CharacterSheetClientConfig } from "@/features/character-sheets/api/character-sheet-client-config"
import type { Campaign } from "../types"

import { fields, hpAdjustment, type Change } from "../combat/schema"
export type StateWriter = (change: Change, revision: number) => Promise<number | undefined>
export function campaignSheetClient(
    campaign: Campaign,
    id: string,
    revision: number,
    report: (message: string) => void,
    refresh: () => void,
    apply?: StateWriter,
    kind: "characters" | "pregens" = "characters",
) {
    const scope = ["campaigns", campaign.me.userId, campaign.id, "editor", id],
        apiBase = `/api/campaigns/${campaign.id}/${kind}`
    const controls = new Set<string>()
    // Só a primeira escrita da fila espera aqui. As demais aguardam a mesma cadeia.
    let resume: (() => void) | undefined
    let tail = Promise.resolve(),
        resumeRevision = revision,
        paused = false,
        stopped = false,
        conflict = false,
        pending = 0,
        dirty = false,
        typing = false
    const transport: typeof fetch = async (input, init = {}) => {
        const write = !!init.method && init.method !== "GET"
        async function request() {
            while (write && paused && !stopped && !conflict) {
                await new Promise<void>((resolve) => {
                    resume = resolve
                })
            }
            if (stopped || conflict) throw new Error("Edição interrompida.")
            // O evento pode chegar antes do X-Revision do PATCH anterior. Só agora a fila já processou essa resposta.
            if (write && resumeRevision > revision) {
                conflict = true
                report("Outra pessoa alterou a ficha. Guarde seu rascunho e reabra para continuar.")
                throw new Error("Conflito de edição.")
            }
            const headers = new Headers(init.headers)
            if (apply && input === `${apiBase}/${id}/hp` && typeof init.body === "string") {
                const next = await apply(hpAdjustment.parse(JSON.parse(init.body)), revision)
                if (!next || stopped) throw Error("Ajuste de PV não confirmado. Confira o saldo antes de tentar novamente.")
                revision = next
                refresh()
                return Response.json({ revision })
            }
            if (apply && input === `${apiBase}/${id}` && init.method === "PATCH" && typeof init.body === "string") {
                const parsed = fields.safeParse(JSON.parse(init.body))
                if (parsed.success) {
                    const next = await apply({ action: "set", fields: parsed.data }, revision)
                    if (!next || stopped) {
                        conflict = true
                        report("A ficha mudou. Guarde seu rascunho e reabra para continuar.")
                        throw Error("Conflito de edição.")
                    }
                    revision = next
                    refresh()
                    const res = await fetch(input)
                    if (!res.ok || Number(res.headers.get("X-Revision")) !== next) throw Error("A ficha mudou durante o salvamento.")
                    return Response.json((await res.json()).data)
                }
            }
            if (write) headers.set("If-Match", String(revision))
            const response = await fetch(input, { ...init, headers })
            const payload = await response.json()
            if (stopped || conflict) throw new Error("Edição interrompida.")
            if (!response.ok) {
                // A ficha não mudou: falta só o mestre confirmar que a imagem pode aparecer.
                if (payload.code === "MASTER_ONLY") throw Object.assign(new Error(payload.error), { code: payload.code })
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
                if (version < Math.max(revision, resumeRevision)) throw new Error("Resposta desatualizada.")
                if ((dirty || typing || pending || controls.size) && version > revision) {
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
                    if (!stopped && !conflict && err.code !== "MASTER_ONLY") report(err.message)
                },
            )
            .finally(() => {
                pending--
            })
        return task
    }
    const config: CharacterSheetClientConfig = {
        adjustHp: async (action, amount) => {
            await transport(`${apiBase}/${id}/hp`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action, amount }),
            })
        },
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
            const response = await transport(`${apiBase}/${id}/portrait`, {
                method: file ? "POST" : "DELETE",
                body: file ? form : undefined,
            })
            return (await response.json()).photo ?? ""
        },
    }
    return {
        config,
        applyPortrait: (choice: import("../media/schema").Selection, confirmed = false) =>
            transport(`${apiBase}/${id}/portrait`, {
                method: "POST",
                headers: { "Content-Type": "application/json", ...(confirmed ? { "X-Confirm-Exposure": "true" } : {}) },
                body: JSON.stringify(choice),
            }),
        /** O guia entra na mesma fila da ficha: as duas escritas dividem a revisão. */
        saveBrief: (patch: import("../pregens/schema").BriefPatch) =>
            transport(`${apiBase}/${id}/brief`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) }),
        /** Há texto do guia por salvar. */
        keepBrief: (value: boolean) => {
            typing = value
        },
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
            if (apply) resumeRevision = Math.max(resumeRevision, latestRevision)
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
        hasDraft: () => dirty || typing,
    }
}
