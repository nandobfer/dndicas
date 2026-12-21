import { it, expect, vi } from "vitest"
import { register } from "@/instrumentation"
import { LIVEKIT_JOB } from "@/lib/integrations/catalog"

const m = vi.hoisted(() => ({
    recover: vi.fn(async () => {}),
    db: vi.fn(async () => {}),
    jobs: {} as Record<string, () => Promise<unknown>>,
}))
vi.mock("@/lib/db", () => ({ dbConnect: m.db, recordAudit: vi.fn() }))
vi.mock("@/lib/integrations/scheduler", () => ({ startCronScheduler: vi.fn() }))
vi.mock("@/features/hocuspocus/server/lifecycle", () => ({ invalidateRooms: vi.fn() }))
vi.mock("@/features/maddox/server/combat-prep-recovery", () => ({ recoverCombatPreps: vi.fn() }))
vi.mock("@/features/maddox/server/harness-recovery", () => ({ recoverHarnessTasks: vi.fn() }))
vi.mock("@/features/livekit/server/egress", () => ({ recoverRuns: vi.fn() }))
vi.mock("@/features/campaigns/server/recordings/recovery", () => ({ recoverRecordings: m.recover }))
vi.mock("@nandobfer/integracoes/crons/server", async (original) => {
    const mod = await original<typeof import("@nandobfer/integracoes/crons/server")>()
    return {
        ...mod,
        cronsServer: (o: Parameters<typeof mod.cronsServer>[0]) => {
            Object.assign(m.jobs, o?.jobs)
            return mod.cronsServer(o)
        },
    }
})
it("retoma gravações na subida depois de conectar ao banco", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs")
    const mongoose = (await import("mongoose")).default
    vi.spyOn(mongoose.connection, "collection").mockReturnValue({ createIndex: vi.fn() } as unknown as ReturnType<
        typeof mongoose.connection.collection
    >)
    await register()
    await vi.waitFor(() => expect(m.recover).toHaveBeenCalledOnce(), { timeout: 10000 })
    expect(m.db).toHaveBeenCalledBefore(m.recover)
}, 20000)
it("a rotina registrada do LiveKit repassa falhas da recuperação", async () => {
    await import("@/features/integrations/registry/server")
    const mongoose = (await import("mongoose")).default
    vi.spyOn(mongoose.connection, "collection").mockReturnValue({ createIndex: vi.fn() } as unknown as ReturnType<
        typeof mongoose.connection.collection
    >)
    m.recover.mockRejectedValueOnce(Error("indisponível"))
    await expect(m.jobs[LIVEKIT_JOB]()).rejects.toThrow("Confira o LiveKit")
    expect(m.recover).toHaveBeenCalledOnce()
}, 30000)
