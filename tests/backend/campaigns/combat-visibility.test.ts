import { vi, it, expect } from "vitest"
import { project } from "@/features/campaigns/server/combat-dto"
import { emptyFight } from "@/features/campaigns/combat/rules"
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
it("omite a vez oculta, o controle de movimento não concede leitura e só usa o token público", () => {
    const data = {
        fight: {
            ...emptyFight(),
            status: "running",
            active: "npc:privado",
            slots: [
                { key: "npc:privado", total: 19 },
                { key: "npc:visivel", total: 2 },
            ],
        },
        links: new Map([
            ["npc:privado", [{ id: "privado", visible: false }]],
            [
                "npc:visivel",
                [
                    { id: "privado2", visible: false },
                    { id: "publico", name: "Lobo", visible: true },
                ],
            ],
        ]),
        chars: [],
        npcs: ["privado", "visivel"].map((_id) => ({
            _id,
            controllerMemberId: "p",
            permissions: { move: true },
            statBlock: { name: "segredo" },
            focus: "segredo",
            masterNotes: "segredo",
            hpMax: 12,
            hpCurrent: 12,
            conditions: ["prone"],
        })),
    } as unknown as Parameters<typeof project>[0]
    const view = project(data, "p", false, 4)
    expect(view.actors).toHaveLength(1)
    expect(view.actors[0]).toMatchObject({ name: "Lobo", band: "Ileso", focus: true, active: false, initiative: 2, tokens: ["publico"] })
    expect(JSON.stringify(view)).not.toMatch(/privado|segredo|visivel|hpMax|19/)
})
