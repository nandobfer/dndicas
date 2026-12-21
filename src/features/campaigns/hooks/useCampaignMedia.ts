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
export async function writeMedia<T>(url: string, body?: unknown, revision?: number, method = "POST", operation = randomId()): Promise<T> {
    const file = body instanceof File
    const response = await fetch(url, {
        method,
        body: file ? body : JSON.stringify(body),
        headers: {
            "Content-Type": file ? body.type : "application/json",
            "X-Operation": operation,
            ...(revision ? { "If-Match": String(revision) } : {}),
        },
    })
    const payload = await response.json()
    if (!response.ok) throw new Error(payload.error || "Não foi possível salvar.", { cause: response.status })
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
 * Leitura de materiais com atualização periódica. Ao trocar busca, filtro ou página, devolve a última resposta válida
 * (`stale: true`) até a nova chegar, sem piscar a grade. A revogação (`reload(true)`) descarta tudo, inclusive essa cópia.
 * `active: false` (aba oculta) para o polling; ao voltar, a leitura é refeita em segundo plano.
 */
export function useMedia<T>(campaign: Campaign, path: string | null, interval = 30000, { active = true }: { active?: boolean } = {}) {
    const [state, set] = useState<{ url: string; data?: T; error?: boolean; last?: T }>(),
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
                if (!abort.signal.aborted) set({ url, data, last: data })
            },
            () => {
                if (!abort.signal.aborted) set((prev) => ({ url, error: true, last: prev?.last }))
            },
        )
        const timer = active ? setTimeout(() => refresh((t) => t + 1), interval) : undefined
        return () => {
            clearTimeout(timer)
            abort.abort()
        }
        // `active` só liga ou desliga o próximo ciclo; a volta da aba é tratada por useRefreshOnShow.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [url, tick, interval])
    if (!url) return { data: undefined, error: undefined, stale: false, reload }
    if (state?.url === url) return { data: state.data, error: state.error, stale: false, reload }
    return { data: state?.last, error: undefined, stale: state?.last !== undefined, reload }
}
