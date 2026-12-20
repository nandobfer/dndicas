import { useEffect, useState, useSyncExternalStore } from "react"
import { randomId } from "@/lib/random-id"
import type { Destination } from "../components/media/ImageSourcePicker"
import type { ImageRequest, Job } from "../media/schema"
import type { Campaign } from "../types"
import { base, useMedia, writeMedia } from "./useCampaignMedia"

type Attempt = { input: ImageRequest; operation: string; busy: boolean; id?: string; error?: string }
// A janela pode desaparecer antes mesmo da resposta do POST. Só guardamos os dados na memória da aba.
const attempts = new Map<string, Attempt>()
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
}
function update(key: string, value?: Attempt) {
    if (value) attempts.set(key, value)
    else attempts.delete(key)
    listeners.forEach((listener) => listener())
}
function keyOf(campaign: Campaign, to: Pick<Destination, "kind" | "target" | "replacement" | "draftId">) {
    return JSON.stringify([campaign.id, campaign.me.id, campaign.me.userId, to.kind, to.target, to.replacement?.id, to.draftId])
}
export function pendingImageRequest(campaign: Campaign, to: Destination) {
    return attempts.get(keyOf(campaign, to))?.input
}

export function useNpcDraftImageCleanup(campaign: Campaign, draftId?: string) {
    const key = draftId && keyOf(campaign, { kind: "npcs", draftId })
    useEffect(() => {
        if (!key) return
        return () => {
            if (attempts.has(key)) update(key)
        }
    }, [key])
}

export function useCampaignImageGeneration(campaign: Campaign, to: Destination) {
    const key = keyOf(campaign, to)
    const attempt = useSyncExternalStore(subscribe, () => attempts.get(key), () => undefined)
    const [last, setLast] = useState<{ key: string; id: string }>()
    const id = attempt ? attempt.id : last?.key === key ? last.id : undefined
    const job = useMedia<Job>(campaign, id ? "/generations/" + id : null, 3000)
    const finished = job.data?.status === "done" || job.data?.status === "failed"
    useEffect(() => {
        if (!id || !finished || attempts.get(key)?.id !== id) return
        setLast({ key, id })
        update(key)
    }, [key, id, finished])

    async function submit(input: ImageRequest) {
        const previous = attempts.get(key)
        if (previous?.busy || previous?.id) return
        const operation = previous && JSON.stringify(previous.input) === JSON.stringify(input) ? previous.operation : randomId()
        const sending = { input, operation, busy: true }
        update(key, sending)
        // O formulário pode ter descartado esta tentativa enquanto o POST estava em trânsito.
        function settle(result: Pick<Attempt, "id" | "error">) {
            if (attempts.get(key) === sending) update(key, { input, operation, busy: false, ...result })
        }
        try {
            const result = await writeMedia<Job>(base(campaign) + "/generations", input, undefined, "POST", operation)
            settle({ id: result.id })
        } catch (e) {
            settle({ error: e instanceof Error ? e.message : "Tente novamente." })
        }
    }
    return { job, id, attempt, submit, pending: attempt?.busy || (!!id && !finished) }
}
