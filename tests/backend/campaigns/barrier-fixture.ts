import type { Graph } from "@/features/campaigns/barriers/schema"
export function corridor(open = false, secret = false): Graph {
    const a = crypto.randomUUID(),
        b = crypto.randomUUID(),
        wall = crypto.randomUUID()
    return {
        enabled: true,
        vertices: [
            { id: a, x: 105, y: -70, revision: 0 },
            { id: b, x: 105, y: 140, revision: 0 },
        ],
        walls: [{ id: wall, a, b, revision: 0 }],
        doors: [{ id: crypto.randomUUID(), wall, start: 1 / 3, end: 2 / 3, open, locked: false, secret, revision: 0 }],
    }
}
