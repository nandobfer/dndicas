import { vi, it, expect } from "vitest"
import { reserve, update, current, clearTools, publishFocus, focusCommand } from "@/features/campaigns/server/tool-realtime"
vi.mock("@/features/campaigns/server/table-realtime", () => ({
    authorizedUsers: async () => [],
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn() }))
vi.mock("@/features/campaigns/models", () => ({
    CampaignModel: { exists: async () => true },
}))
const ctx = {
        campaignId: "c",
        sceneId: "s",
        memberId: "m",
        version: 1,
        accessVersion: 1,
    },
    at = { x: 1, y: 2 },
    v = { kind: "pointer", at } as const
it("limita frequência, substitui sessão, cancela e expira", () => {
    const s = reserve(ctx).session!,
        now = Date.now()
    expect(update(ctx, s, 1, v, now).signal).toBeTruthy()
    expect(update(ctx, s, 2, v, now + 49).rejected).toBe("limited")
    expect(update(ctx, s, 1, v, now + 50).rejected).toBeTruthy()
    const next = reserve(ctx).session!
    expect(update(ctx, s, 3, v).rejected).toBeTruthy()
    expect(update(ctx, next, 1, v, now + 49).rejected).toBe("limited")
    update(ctx, next, 2, v, now + 50)
    expect(current(ctx, now + 51)?.visual).toEqual(v)
    update(ctx, next, 3, undefined)
    expect(current(ctx)).toBeUndefined()
    update(ctx, reserve(ctx).session!, 1, v)
    expect(current(ctx, now + 2000)).toBeUndefined()
})
it("publica a régua na repetição inicial após expirar o ping da mesma aba", () => {
    vi.useFakeTimers()
    const c = { ...ctx, campaignId: "ping-ruler" }
    try {
        const tab = crypto.randomUUID()
        const ping = reserve(c, undefined, crypto.randomUUID(), false, { tab, generation: 1 }).session!
        expect(update(c, ping, 1, { kind: "ping", at }).signal).toBeTruthy()
        vi.advanceTimersByTime(1600)
        expect(current(c)).toBeUndefined()
        // O primeiro POST da régua não chegou ao servidor.
        const id = crypto.randomUUID(), order = { tab, generation: 2 }
        const ruler = reserve(c, undefined, id, true, order).session!
        expect(ruler).toBeTruthy()
        const measure = {
            kind: "measure" as const,
            points: [at, { x: 99, y: 100 }],
            options: { mode: "ruler" as const, angle: 60, range: 0, width: 1, snap: false },
        }
        expect(update(c, ruler, 1, measure).signal).toBeTruthy()
        expect(reserve(c, undefined, id, true, order).session).toBe(ruler)
        expect(reserve(c, undefined, crypto.randomUUID(), true, { tab, generation: 1 }).rejected).toBe("superseded")
        expect(current(c)?.visual).toEqual(measure)
    } finally {
        clearTools(c.campaignId)
        vi.useRealTimers()
    }
})
it("recupera somente a última reserva expirada e nunca uma cancelada", () => {
    const ctx = { campaignId: "recovery", sceneId: "s", memberId: "m", version: 1, accessVersion: 1 }
    vi.useFakeTimers()
    try {
        const requestId = crypto.randomUUID()
        const a = reserve(ctx, undefined, requestId).session!
        const b = reserve(ctx, requestId).session!
        expect(b).toBeTruthy()
        expect(update(ctx, b, 1, v).signal).toBeTruthy()
        vi.advanceTimersByTime(1600)
        expect(current(ctx)).toBeUndefined()
        expect(reserve(ctx, a).rejected).toBe("superseded")
        const resumed = reserve(ctx, b).session!
        expect(resumed).toBeTruthy()
        update(ctx, resumed, 1, undefined)
        expect(reserve(ctx, resumed).rejected).toBe("superseded")
        const abandoned = reserve(ctx).session!
        vi.advanceTimersByTime(32000)
        expect(reserve(ctx, abandoned).rejected).toBe("superseded")
    } finally {
        clearTools(ctx.campaignId)
        vi.useRealTimers()
    }
})
it("foco vinculado à publicação e à versão de acesso", () => {
    const { commandId } = publishFocus(ctx, at)
    expect(focusCommand(commandId, ctx)?.point).toEqual(at)
    expect(focusCommand(commandId, { ...ctx, accessVersion: 2 })).toBeUndefined()
    clearTools("c", 2)
    expect(focusCommand(commandId, ctx)).toBeUndefined()
})
