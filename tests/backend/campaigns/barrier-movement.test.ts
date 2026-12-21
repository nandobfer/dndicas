import { expect, it } from "vitest"
import { blockedPrefix, checkMovement } from "@/features/campaigns/server/barrier-commands"
import { MOVE_BLOCKED } from "@/features/campaigns/barriers/blocked"
import { newToken } from "@/features/campaigns/tokens/schema"
import type { BarrierRow } from "@/features/campaigns/models/barriers"
import { corridor } from "./barrier-fixture"

const row: BarrierRow = { campaignId: "c", sceneId: "s", live: corridor(), stamp: "atual" }
const token = newToken({ kind: "pseudo", name: "Lobo" }, "a".repeat(24), 1, { x: 35, y: 35 }, 1)
const move = (x: number) => [{ id: token.id, before: token, after: { ...token, position: { x, y: 35 } } }]

function refusal(fn: () => void) {
    try {
        fn()
    } catch (error) {
        return error as { status: number; code?: string; message: string }
    }
    throw new Error("esperava recusa")
}

it("classifica s\u00f3 a colis\u00e3o com parede como MOVE_BLOCKED", () => {
    const blocked = refusal(() => checkMovement(row, move(175), 70, "atual"))
    expect(blocked).toMatchObject({ status: 409, code: MOVE_BLOCKED })
    expect(() => checkMovement(row, move(70), 70, "atual")).not.toThrow()
})

it("encurta a soltura bloqueada até o último ponto válido do caminho", () => {
    const path = [
        { x: 10, y: 0 },
        { x: 30, y: 0 },
        { x: 140, y: 0 },
    ]
    expect(blockedPrefix(row, move(175), 70, path)).toEqual({ delta: { x: 30, y: 0 }, path: path.slice(0, 2) })
    // Sem nenhum ponto válido não há o que gravar: a recusa continua.
    expect(blockedPrefix(row, move(175), 70, [{ x: 140, y: 0 }])).toBeUndefined()
    expect(blockedPrefix(row, move(175), 70)).toBeUndefined()
})
it("mant\u00e9m a recusa por carimbo desatualizado como falha real, sem o c\u00f3digo silencioso", () => {
    const stale = refusal(() => checkMovement(row, move(70), 70, "antigo"))
    expect(stale.status).toBe(409)
    expect(stale.code).toBeUndefined()
    expect(stale.message).toContain("paredes ou portas mudaram")
})
