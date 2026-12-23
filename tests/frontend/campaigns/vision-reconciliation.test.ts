import { it, expect } from "vitest"
import { Assembly, fragments } from "@/features/campaigns/vision/reconciliation"
import { latestBoard } from "@/features/campaigns/tokens/reconciliation"
const board = { version: 1, revision: 4, sequence: 7, items: [], conflicts: [], vision: { shared: false, empty: true } }
it("descarta lotes incompletos, antigos e duplicados, inclusive após mudança só de luz", () => {
    const a = new Assembly(),
        batch = { board, document: "🔥".repeat(45000), removed: ["0:0"], revision: 1 }
    const parts = fragments(batch, 1),
        next = fragments(batch, 2)
    expect(parts.every((p) => Buffer.byteLength(JSON.stringify(p)) < 65536)).toBe(true)
    expect(a.append(parts[0])).toBeUndefined()
    expect(a.append(parts[2])).toBeUndefined()
    expect(a.append(next[0])).toBeUndefined()
    expect(a.append(parts[1])).toBeUndefined()
    expect(
        next
            .slice(1)
            .map((p) => a.append(p))
            .filter(Boolean),
    ).toEqual([batch])
    expect(a.append(next[0])).toBeUndefined()
    expect(latestBoard(board, { ...board, sequence: 5, vision: { shared: true, empty: false } })).toBe(board)
})
it("uma resposta HTTP da mesma revisão não apaga as paredes e luzes recebidas da sala", () => {
    const room = { ...board, vision: { ...board.vision, live: true as const, walls: [] } }
    expect(latestBoard(room, { ...board })).toBe(room)
    const later = { ...board, revision: 5, sequence: 8 }
    expect(latestBoard(room, later)).toBe(later)
})
