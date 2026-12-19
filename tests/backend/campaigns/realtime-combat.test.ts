import { it, expect } from "vitest"
import { packet } from "@/features/campaigns/server/realtime/gestures"
it("recusa tentativas de forçar resultado, bônus e autoria em pacotes de ficha", () => {
    const input = {
        type: "sheet-roll",
        key: `npc:${"a".repeat(24)}`,
        revision: 1,
        operation: crypto.randomUUID(),
        roll: "initiative",
        mode: "normal",
    }
    expect(packet.parse(input)).toEqual(input)
    for (const extra of [{ author: "mestre" }, { result: 20 }, { modifierParts: [] }, { key: "npc:fake" }])
        expect(packet.safeParse({ ...input, ...extra }).success).toBe(false)
})
