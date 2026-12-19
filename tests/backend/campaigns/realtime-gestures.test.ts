import { it, expect } from "vitest"
import { Gestures, packet, RETENTION } from "@/features/campaigns/server/realtime/gestures"
it("reserva idempotente, ordem, expiração e cancelamento entre abas", () => {
    const g = new Gestures(),
        a = g.reserve("m", "a", "r1", 2, 0)!
    expect(g.reserve("m", "a", "r1", 2, 1)).toBe(a)
    expect(g.reserve("m", "a", "r0", 1, 2)).toBeUndefined()
    expect(g.accept("m", "a", a, 2, false, 3)).toBe(true)
    expect(g.accept("m", "a", a, 1, true, 100)).toBe(false)
    expect(g.accept("m", "a", a, 2, false, 101)).toBe(false)
    const b = g.reserve("m", "b", "r2", 1, 102)!
    expect(g.reserve("m", "a", "r1", 2, 103)).toBe(a)
    expect(g.accept("m", "a", a, 3, true, 104)).toBe(false)
    expect(g.accept("m", "a", b, 3, false, 105)).toBe(false)
    expect(g.accept("m", "b", a, 3, false, 106)).toBe(false)
    expect(g.accept("m", "b", b, 1, false, 110)).toBe(true)
    expect(g.accept("m", "b", b, 2, true, 111)).toBe(true)
    expect(g.accept("m", "b", b, 3, false, 211)).toBe(false)
    const c = g.reserve("m", "b", "r3", 2, 112)!
    expect(g.accept("m", "b", c, 1, false, 115)).toBe(false)
    expect(g.accept("m", "b", c, 2, false, 1700)).toBe(false)
    expect(g.reserve("m", "b", "r3", 3, RETENTION + 120)).not.toBe(c)
})
it("rejeita identidade declarada, sequência inválida e coordenadas infinitas", () => {
    const f = { type: "frame", session: crypto.randomUUID(), sequence: 1, value: { kind: "pointer", at: { x: 0, y: 0 } } }
    expect(packet.safeParse(f).success).toBe(true)
    for (const bad of [{ member: "gm" }, { sequence: 0 }, { value: { kind: "pointer", at: { x: Infinity, y: 0 } } }])
        expect(packet.safeParse({ ...f, ...bad }).success).toBe(false)
})
