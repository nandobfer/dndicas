import { useEffect, useRef, useState } from "react"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import { useRefreshOnShow } from "./useRefreshOnShow"
export const base = (campaign: Campaign) => `/api/campaigns/${campaign.id}/media`
export async function readMedia<T>(url: string, signal?: AbortSignal): Promise<T> {
    const response = await fetch(url, { signal, cache: "no-store" })
    if (!response.ok) throw new Error("Material indisponível.", { cause: response.status })
    return (await response.json()).data
}
export async function writeMedia<T>(url: string, body?: unknown, revision?: number, method = "POST", operation = randomId(), confirmed = false): Promise<T> {
    const file = body instanceof File
    const response = await fetch(url, {
        method,
        body: file ? body : JSON.stringify(body),
        headers: {
            "Content-Type": file ? body.type : "application/json",
            "X-Operation": operation,
            ...(revision ? { "If-Match": String(revision) } : {}),
            ...(confirmed ? { "X-Confirm-Exposure": "true" } : {}),
        },
    })
    const payload = await response.json()
    if (!response.ok) throw Object.assign(new Error(payload.error || "Não foi possível salvar.", { cause: response.status }), { code: payload.code })
    return payload.data
}
type EventData = { campaignId?: string; revoked?: boolean; shareId?: string; shared?: boolean }
export function useMediaEvent(c: Campaign, onChange: (data: EventData) => void) {
    const callback = useRef(onChange)
    callback.current = onChange
    useEffect(() => {
        const update = (e: Event) => {
            const data: EventData = (e as CustomEvent).detail ?? {}
            if (!data.campaignId || data.campaignId === c.id) callback.current(data)
        }
        window.addEventListener("campaign-media", update)
        window.addEventListener("focus", update)
        window.addEventListener("online", update)
        document.addEventListener("visibilitychange", update)
        return () => {
            window.removeEventListener("campaign-media", update)
            window.removeEventListener("focus", update)
            window.removeEventListener("online", update)
            document.removeEventListener("visibilitychange", update)
        }
    }, [c.id])
}
/**
 * Leitura de materiais com atualização periódica. `active: false` (aba oculta) cancela o polling; ao voltar, a leitura é
 * refeita em segundo plano.
 *
 * `keep` (só na listagem) é a chave do escopo cujas respostas podem ser reaproveitadas: ao trocar busca, filtro ou página
 * dentro do mesmo escopo, devolve a última resposta válida (`stale: true`) até a nova chegar. Fora do escopo (outra seção)
 * ou sem `keep` (consultas por ID, como o progresso de uma geração), só vale a resposta da URL atual. A revogação
 * (`reload(true)`) descarta tudo, inclusive essa cópia.
 */
export function useMedia<T>(
    campaign: Campaign,
    path: string | null,
    interval = 30000,
    { active = true, keep }: { active?: boolean; keep?: string } = {},
) {
    const [state, set] = useState<{ url: string; data?: T; error?: boolean; last?: { scope?: string; data: T } }>(),
        [tick, refresh] = useState(0),
        controller = useRef<AbortController | null>(null)
    const url = path === null ? "" : base(campaign) + path
    function reload(clear = false) {
        controller.current?.abort()
        if (clear) set(undefined)
        refresh((t) => t + 1)
    }
    useMediaEvent(campaign, (e) => {
        if (active || e.revoked) reload(e.revoked)
    })
    useRefreshOnShow(active, () => refresh((t) => t + 1))
    useEffect(() => {
        if (!url) return
        const abort = new AbortController()
        controller.current = abort
        readMedia<T>(url, abort.signal).then(
            (data) => {
                if (!abort.signal.aborted) set({ url, data, last: { scope: keep, data } })
            },
            () => {
                if (!abort.signal.aborted) set((prev) => ({ url, error: true, last: prev?.last }))
            },
        )
        return () => abort.abort()
        // `keep` só rotula a resposta; ele muda junto com a URL.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [url, tick])
    useEffect(() => {
        if (!url || !active) return
        const timer = setTimeout(() => refresh((t) => t + 1), interval)
        return () => clearTimeout(timer)
    }, [url, tick, interval, active])
    if (!url) return { data: undefined, error: undefined, stale: false, reload }
    if (state?.url === url) return { data: state.data, error: state.error, stale: false, reload }
    const last = keep !== undefined && state?.last?.scope === keep ? state.last.data : undefined
    return { data: last, error: undefined, stale: last !== undefined, reload }
}
