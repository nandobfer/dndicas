import { useEffect, useRef, useState } from "react"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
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
export function useMedia<T>(campaign: Campaign, path: string | null, interval = 30000) {
    const [state, set] = useState<{ url: string; data?: T; error?: boolean }>(),
        [tick, refresh] = useState(0),
        controller = useRef<AbortController | null>(null)
    const url = path === null ? "" : base(campaign) + path
    function reload(clear = false) {
        controller.current?.abort()
        if (clear) set(undefined)
        refresh((t) => t + 1)
    }
    useMediaEvent(campaign, (e) => reload(e.revoked))
    useEffect(() => {
        if (!url) return
        const abort = new AbortController()
        controller.current = abort
        readMedia<T>(url, abort.signal).then(
            (data) => {
                if (!abort.signal.aborted) set({ url, data })
            },
            () => {
                if (!abort.signal.aborted) set({ url, error: true })
            },
        )
        const timer = setTimeout(() => refresh((t) => t + 1), interval)
        return () => {
            clearTimeout(timer)
            abort.abort()
        }
    }, [url, tick, interval])
    return { ...(state?.url === url ? state : {}), reload }
}
