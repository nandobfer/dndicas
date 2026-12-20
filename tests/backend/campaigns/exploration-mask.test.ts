import { expect, it, vi } from "vitest"
import { emptyMask, merge, mark, contains } from "@/features/campaigns/exploration/mask"
import { pack, unpack } from "@/features/campaigns/server/exploration"
vi.mock("@/features/campaigns/server/maps", () => ({}))
it("preserva extremos, união idempotente e remoção parcial após compactação", () => {
    const a = emptyMask(),
        b = emptyMask()
    mark(a, 0)
    mark(b, 65535)
    expect(a).toHaveLength(8192)
    expect(merge(a, b)).toBe(true)
    expect(merge(a, b)).toBe(false)
    const restored = unpack(pack(a))
    expect(contains(restored, 65535)).toBe(true)
    merge(restored, b, true)
    expect(contains(restored, 65535)).toBe(false)
    expect(contains(restored, 0)).toBe(true)
    expect(pack(emptyMask())).toHaveLength(0)
})
