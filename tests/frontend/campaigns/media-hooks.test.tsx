/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { useMedia } from "@/features/campaigns/hooks/useCampaignMedia"
import { useCampaignImageGeneration } from "@/features/campaigns/hooks/useCampaignImageGeneration"
import type { Destination } from "@/features/campaigns/components/media/ImageSourcePicker"
import type { Campaign } from "@/features/campaigns/types"

const campaign = { id: "c", me: { id: "m", userId: "u", role: "owner" }, status: "active" } as Campaign
const reply = (data: unknown) => Response.json({ data })
let fetcher: ReturnType<typeof vi.fn>
beforeEach(() => {
    fetcher = vi.fn()
    vi.stubGlobal("fetch", fetcher)
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})
const reads = (path: string) => fetcher.mock.calls.filter(([url]) => String(url).endsWith(path)).length

it("não reaproveita o status de uma geração anterior ao acompanhar a seguinte", async () => {
    const second = Promise.withResolvers<Response>()
    let posted = 0
    fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") return reply({ id: ++posted === 1 ? "g1" : "g2" })
        if (url.endsWith("/generations/g1")) return reply({ id: "g1", status: "done" })
        if (url.endsWith("/generations/g2")) return second.promise
        return reply({})
    })
    const to = { kind: "token", description: "Torre" } as Destination
    const { result } = renderHook(() => useCampaignImageGeneration(campaign, to))
    await act(() => result.current.submit({ prompt: "torre" } as never))
    await waitFor(() => expect(result.current.job.data?.status).toBe("done"))
    await waitFor(() => expect(result.current.attempt).toBeUndefined())
    expect(result.current.pending).toBe(false)
    await act(() => result.current.submit({ prompt: "torre de novo" } as never))
    await waitFor(() => expect(result.current.id).toBe("g2"))
    await waitFor(() => expect(reads("/generations/g2")).toBeGreaterThan(0))
    expect(result.current.job.data).toBeUndefined()
    expect(result.current.pending).toBe(true)
    expect(result.current.attempt?.id).toBe("g2")
    await act(async () => second.resolve(reply({ id: "g2", status: "running" })))
    await waitFor(() => expect(result.current.job.data?.status).toBe("running"))
    expect(result.current.attempt?.id).toBe("g2")
})

it("mantém a resposta anterior só dentro do mesmo escopo", async () => {
    const pending = Promise.withResolvers<Response>()
    fetcher.mockImplementation(async (url: string) => (url.includes("page=2") || url.includes("/shares") ? pending.promise : reply({ items: ["a"] })))
    const { result, rerender } = renderHook(({ path, keep }) => useMedia<{ items: string[] }>(campaign, path, 30000, { keep }), {
        initialProps: { path: "?page=1", keep: "portraits" },
    })
    await waitFor(() => expect(result.current.data?.items).toEqual(["a"]))
    rerender({ path: "?page=2", keep: "portraits" })
    expect(result.current.data?.items).toEqual(["a"])
    expect(result.current.stale).toBe(true)
    rerender({ path: "/shares?page=1", keep: "shared" })
    expect(result.current.data).toBeUndefined()
    expect(result.current.stale).toBe(false)
})

it("cancela o polling ao ocultar a aba e revalida ao voltar", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    fetcher.mockImplementation(async () => reply([]))
    const { rerender } = renderHook(({ active }) => useMedia(campaign, "/generations", 4000, { active }), { initialProps: { active: true } })
    await act(async () => {})
    expect(reads("/generations")).toBe(1)
    await act(async () => vi.advanceTimersByTime(4000))
    expect(reads("/generations")).toBe(2)
    await act(async () => vi.advanceTimersByTime(1000))
    rerender({ active: false })
    await act(async () => vi.advanceTimersByTime(20000))
    expect(reads("/generations")).toBe(2)
    rerender({ active: true })
    await act(async () => {})
    expect(reads("/generations")).toBe(3)
    await act(async () => vi.advanceTimersByTime(4000))
    expect(reads("/generations")).toBe(4)
})
