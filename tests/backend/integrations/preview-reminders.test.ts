import { afterEach, expect, it, vi } from "vitest"
import { APP_SCHEDULER_TICK_HOOKS } from "@/features/integrations/registry/server"
import { runSchedulerTick } from "@/lib/integrations/scheduler"

const reminders = vi.hoisted(() => vi.fn())
vi.mock("@/features/opex-agent/server/jobs", () => ({ runDueOpexJobs: reminders }))
vi.mock("@/lib/integrations/runtime", () => ({}))
vi.mock("@nandobfer/integracoes/server", async (original) => ({
    ...(await original<typeof import("@nandobfer/integracoes/server")>()),
    runSchedulerTick: async () => ({ skipped: "disabled", executed: [] }),
}))

afterEach(() => vi.unstubAllEnvs())

it("mantém os lembretes da prévia no gancho normal e com o agendador desligado", async () => {
    vi.stubEnv("OPEX_PREVIEW", "1")
    vi.stubEnv("OPEX_PREVIEW_URL", "https://preview.example.org")
    vi.stubEnv("COMPOSE_PROJECT_NAME", "preview-isolada")
    const now = new Date()
    const next = new Date(+now + 60000)
    await APP_SCHEDULER_TICK_HOOKS[0].run(now)
    await runSchedulerTick(next)
    expect(reminders.mock.calls).toEqual([[now], [next]])
})
