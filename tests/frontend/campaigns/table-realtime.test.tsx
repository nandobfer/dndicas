/** @vitest-environment happy-dom */
import { QueryClient } from "@tanstack/react-query"
import { it, expect, vi } from "vitest"
import { latestTable, bindTable } from "@/features/campaigns/table/reconciliation"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
it("agrupa saltos e descarta eventos repetidos e respostas atrasadas", async () => {
    const client = new QueryClient(),
        key = ["campaigns", "u", "c", "table"],
        channel = { bind: vi.fn(), unbind: vi.fn() }
    const current = { version: 4, activeScene: null }
    client.setQueryData(key, current)
    const dispose = bindTable(channel as unknown as Parameters<typeof bindTable>[0], client, "u")
    const on = channel.bind.mock.calls.find(([name]) => name === CAMPAIGN_EVENTS.table)![1]
    const invalidate = vi.spyOn(client, "invalidateQueries")
    for (const version of [4, 2, 6, 9, 9, 7]) on({ campaignId: "c", version })
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: key })
    expect(latestTable(current, { ...current, version: 3 })).toBe(current)
    on({ campaignId: "c", version: 12 })
    dispose()
    await Promise.resolve()
    expect(invalidate).toHaveBeenCalledTimes(1)
    client.clear()
})
