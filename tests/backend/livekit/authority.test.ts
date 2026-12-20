import { beforeEach, expect, it, vi } from "vitest"
import { deployment } from "@/lib/integrations/deployment"
import { review } from "@/features/livekit/server/recovery"

const stubs = vi.hoisted(() => ({
    toArray: vi.fn(),
    removeParticipant: vi.fn(),
    resolveAccess: vi.fn(),
    requirePermissions: vi.fn(),
    isActiveCampaignMember: vi.fn(),
    lean: vi.fn(),
    deleteOne: vi.fn(),
    updateOne: vi.fn(),
}))
vi.mock("mongoose", () => ({ default: { connection: { readyState: 1, collection: () => ({ ...stubs, find: () => stubs }) } } }))
vi.mock("@/features/livekit/server/config", () => ({
    config: async () => ({ ...deployment("livekit"), prefix: "test:", version: "v", rooms: stubs }),
}))
vi.mock("@/features/perfix/server/access", () => stubs)
vi.mock("@/features/campaigns/server/access", () => stubs)
vi.mock("@/features/users/models/user", () => ({ User: { findById: () => ({ select: () => stubs }) } }))
beforeEach(() => {
    vi.resetAllMocks()
    stubs.toArray.mockResolvedValue([
        {
            _id: "id",
            instance: deployment("livekit").instance,
            campaign: "c",
            user: "u",
            version: 2,
            identity: "p",
            sessionVersion: 0,
            revision: "v",
            expires: Date.now() + 60000,
            nonce: "nonce",
            closing: false,
        },
    ])
    stubs.updateOne.mockResolvedValue({ matchedCount: 1 })
    stubs.resolveAccess.mockResolvedValue({ userId: "u" })
    stubs.lean.mockResolvedValue({ sessionVersion: 0 })
    stubs.isActiveCampaignMember.mockResolvedValue(true)
})
it("mantém a chamada quando a autoridade continua válida", async () => {
    await review()
    expect(stubs.requirePermissions).toHaveBeenCalledWith({ userId: "u" }, "campaigns.play")
    expect(stubs.isActiveCampaignMember).toHaveBeenCalledWith("c", "u", 2, true)
    expect(stubs.removeParticipant).not.toHaveBeenCalled()
})
it.each(["sessão", "permissão", "vínculo"])("revoga ao perder %s", async (cause) => {
    if (cause === "sessão") stubs.lean.mockResolvedValue({ sessionVersion: 1 })
    if (cause === "permissão")
        stubs.requirePermissions.mockImplementation(() => {
            throw Error("recusado")
        })
    if (cause === "vínculo") stubs.isActiveCampaignMember.mockResolvedValue(false)
    await review()
    expect(stubs.removeParticipant).toHaveBeenCalledTimes(1)
    expect(stubs.deleteOne).toHaveBeenCalledWith({ _id: "id", nonce: "nonce", claim: expect.any(String) })
})
it("descarta revalidação anterior ao novo ingresso", async () => {
    stubs.updateOne.mockResolvedValue({ matchedCount: 0 })
    stubs.isActiveCampaignMember.mockResolvedValue(false)
    await review()
    expect(stubs.removeParticipant).not.toHaveBeenCalled()
})
