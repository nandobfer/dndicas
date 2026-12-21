import { it, expect, vi } from "vitest"
import mongoose from "mongoose"
import { createHash } from "node:crypto"
import { commitTable } from "@/features/campaigns/server/table-commands"
import { explorationCommand } from "@/features/campaigns/exploration/schema"
import { TableOps } from "@/features/campaigns/models/table-operations"
vi.mock("@/features/campaigns/server/access", () => ({
    requireActiveCampaign: vi.fn(),
    requireCampaignMember: async (_: string, id: string) => ({
        campaign: { _id: "c", ownerId: "master", accessVersion: 1, table: { version: 2, activeScene: { sceneId: "s" } } },
        member: { role: id === "player" ? "player" : "owner", _id: id },
    }),
}))
vi.mock("@/features/auth/server/actor", () => ({}))
vi.mock("@/features/campaigns/server/token-access", () => ({}))
vi.mock("@/features/campaigns/server/preparation", () => ({ forbidden: () => Error("ação restrita") }))
vi.mock("@/features/campaigns/server/table", () => ({ privateHeaders: {} }))
vi.mock("@/features/hocuspocus/server/lifecycle", () => ({}))
vi.mock("@/lib/db", () => ({ recordAudit: vi.fn() }))
it.each(["player", "admin", "master"])("recusa edição sem propriedade ou versão de acesso: %s", async (id) => {
    const tx = vi.spyOn(mongoose.connection, "transaction").mockImplementation(async (fn) => fn({} as mongoose.ClientSession))
    const lookup = vi.spyOn(TableOps, "findOne")
    try {
        const headers = new Headers({ "X-Operation": crypto.randomUUID(), "If-Match": "2" })
        if (id !== "master") headers.set("X-Access-Version", "1")
        for (const action of ["reveal", "hide", "reset"] as const) {
            const cmd = explorationCommand.parse({
                action,
                target: "shared",
                stamp: "",
                revision: 1,
                ...(action === "reset" ? {} : { shape: { kind: "brush", radius: 2, points: [{ x: 1, y: 2 }] } }),
            })
            await expect(commitTable("c", headers, { id }, { kind: "exploration", cmd })).rejects.toThrow("ação restrita")
        }
        expect(lookup).not.toHaveBeenCalled()
    } finally {
        tx.mockRestore()
        lookup.mockRestore()
    }
})
it("recusa máscaras, atributos de mestre e geometria externa", () => {
    const base = {
        action: "reveal",
        target: "shared",
        revision: 0,
        stamp: "",
        shape: { kind: "brush", radius: 4, points: [{ x: 0, y: 0 }] },
    }
    for (const extra of [{ mask: "abc" }, { owner: true }, { shape: { ...base.shape, points: [{ x: 9000, y: 0 }] } }])
        expect(explorationCommand.safeParse({ ...base, ...extra }).success).toBe(false)
})
it("devolve o resultado do UUID confirmado sem repetir o reinício", async () => {
    const tx = vi.spyOn(mongoose.connection, "transaction").mockImplementation(async (fn) => fn({} as mongoose.ClientSession))
    const who = { campaignId: "c", sceneId: "s", actor: "master", memberId: "master", realUserId: "master", version: 2 }
    const input = { kind: "exploration", cmd: { action: "reset", target: "all", revision: 2, stamp: "abc" } } as const
    const signature = createHash("sha256")
        .update(JSON.stringify([who, input.kind, input.cmd, 1]))
        .digest("hex")
    const lookup = vi
        .spyOn(TableOps, "findOne")
        .mockReturnValue({ session: () => ({ lean: async () => ({ signature, revision: 3, created: [] }) }) } as unknown as ReturnType<
            typeof TableOps.findOne
        >)
    try {
        const headers = new Headers({ "X-Operation": crypto.randomUUID(), "If-Match": "2", "X-Access-Version": "1" })
        const res = await commitTable("c", headers, { id: "master", realUserId: "master" }, input)
        expect((await res.json()).data).toMatchObject({ revision: 3, repeated: true })
        await expect(
            commitTable("c", headers, { id: "master", realUserId: "master" }, { ...input, cmd: { ...input.cmd, target: "shared" } }),
        ).rejects.toThrow()
    } finally {
        tx.mockRestore()
        lookup.mockRestore()
    }
})
