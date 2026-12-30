import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { limits, stageOperation } from "@/features/campaigns/engine/diagnostic-catalog"
import { setDetail } from "@/features/telemetry/server/detail"
import { diagnosticTarget, productionTarget, type ProductionTarget } from "@/features/telemetry/server/diagnostic-target"
import { EpicDiagnostics } from "@/features/telemetry/server/epic-diagnostics"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { observed, SeriesSet, type Series } from "@/features/telemetry/series"
import { getIntegrationConfig } from "@/lib/integrations/config"
import { APP_TESTERS } from "@/features/integrations/testers/app-testers"
import empty from "../../fixtures/opex-production-telemetry/v1/empty.json"
import valid from "../../fixtures/opex-production-telemetry/v1/valid.json"

vi.mock("@/lib/integrations/config", () => ({ getIntegrationConfig: vi.fn(), getInternalBaseUrl: vi.fn() }))

const commit = valid.release.commit,
    secret = "s".repeat(43)
const env = {
    NODE_ENV: "production",
    COMPOSE_PROJECT_NAME: "dndicas",
    NEXT_PUBLIC_APP_URL: "https://dndicas.com.br",
    OPEX_PRODUCTION_TELEMETRY_URL: "https://opex.example/api/v1/production-telemetry/batches",
    OPEX_PRODUCTION_TELEMETRY_TOKEN: `mt_prd_${"a".repeat(24)}.${secret}`,
    OPEX_PRODUCTION_TELEMETRY_VERSION: "1",
    DNDICAS_RELEASE_COMMIT: commit,
    DNDICAS_RELEASE_DEPLOYMENT: "1001-1",
}
const preview = {
    NODE_ENV: "production",
    OPEX_PREVIEW: "1",
    OPEX_PREVIEW_URL: "https://dnd-189.example",
    COMPOSE_PROJECT_NAME: "opex-dnd-189",
    OPEX_TELEMETRY_URL: "https://opex.example/api/v1/test-telemetry/batches",
    OPEX_TELEMETRY_TOKEN: "mt_pub_abc.segredo",
    OPEX_TELEMETRY_VERSION: "1",
}
type Sent = Omit<typeof valid, "measurements"> & { measurements: Record<string, unknown>[] }
const sent: Sent[] = [],
    send = vi.fn<typeof fetch>()
const accept = async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Sent
    sent.push(body)
    return Response.json({ success: true, data: { status: "accepted", batch: body.batch, receivedAt: new Date().toISOString() } })
}
const refuse = (status: number, code: string) => async () => Response.json({ success: false, code }, { status })
const by = { gesture: "camera", complexity: "medium", quality: "high", platform: "browser" }
const light = (ms: number, engine = "rust"): Series => observed({ operation: stageOperation("light"), metric: "duration", dimensions: { engine, ...by } }, ms, limits.ms)
const create = () => new EpicDiagnostics(productionTarget(env) as ProductionTarget)
const add = (emitter: EpicDiagnostics, series: Series[], sampling = telemetry.settings().sampleRate) => emitter.accept(series, { from: Date.now(), to: Date.now() }, sampling)
async function pass(emitter: EpicDiagnostics, ms: number) {
    for (let at = 0; at < ms; at += 5_000) {
        await vi.advanceTimersByTimeAsync(5_000)
        emitter.tick()
        await vi.advanceTimersByTimeAsync(0)
    }
}

beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-29T18:04:00.000Z") })
    vi.stubGlobal("fetch", send)
    send.mockReset().mockImplementation(accept)
    sent.length = 0
    telemetry.configure({ enabled: true, sampleRate: 1 })
    setDetail(true)
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    telemetry.configure({ enabled: false, sampleRate: 1 })
    setDetail(false)
})

it("só há destino de produção com identidade, endereço, credencial e versão certos", () => {
    expect(productionTarget(env)).toMatchObject({ kind: "production", commit, publication: expect.stringMatching(/^[0-9a-f]{16}$/) })
    for (const [change, problem] of [
        [{ COMPOSE_PROJECT_NAME: "outro" }, "identity"],
        [{ NODE_ENV: "development" }, "identity"],
        [{ OPEX_PRODUCTION_TELEMETRY_TOKEN: "" }, "absent"],
        [{ OPEX_PRODUCTION_TELEMETRY_VERSION: "2" }, "version"],
        [{ OPEX_PRODUCTION_TELEMETRY_URL: "http://opex.example/api/v1/production-telemetry/batches" }, "address"],
        [{ OPEX_PRODUCTION_TELEMETRY_URL: preview.OPEX_TELEMETRY_URL }, "address"],
        [{ OPEX_PRODUCTION_TELEMETRY_URL: "https://a:b@opex.example/api/v1/production-telemetry/batches" }, "address"],
        [{ OPEX_PRODUCTION_TELEMETRY_TOKEN: preview.OPEX_TELEMETRY_TOKEN }, "credential"],
        [{ DNDICAS_RELEASE_COMMIT: commit.slice(0, 7) }, "release"],
        [{ DNDICAS_RELEASE_COMMIT: undefined }, "release"],
        [{ DNDICAS_RELEASE_DEPLOYMENT: undefined }, "release"],
    ] as const) {
        expect(productionTarget({ ...env, ...change }), problem).toBe(problem)
        expect(diagnosticTarget({ ...env, ...change })).toBeNull()
    }
})

it("cada ambiente só usa o próprio destino, mesmo com as variáveis do outro presentes", () => {
    const { OPEX_TELEMETRY_URL, OPEX_TELEMETRY_TOKEN, OPEX_TELEMETRY_VERSION } = preview
    expect(diagnosticTarget({ ...env, OPEX_TELEMETRY_URL, OPEX_TELEMETRY_TOKEN, OPEX_TELEMETRY_VERSION })).toMatchObject({ kind: "production" })
    expect(diagnosticTarget({ ...env, ...preview, NEXT_PUBLIC_APP_URL: undefined })).toMatchObject({ kind: "test" })
    expect(diagnosticTarget({ ...env, ...preview, NEXT_PUBLIC_APP_URL: undefined, OPEX_TELEMETRY_TOKEN: env.OPEX_PRODUCTION_TELEMETRY_TOKEN })).toBeNull()
})

it("republicar o mesmo commit muda a referência da página, e reiniciar o processo não", () => {
    const of = (change: object) => (productionTarget({ ...env, ...change }) as ProductionTarget).publication
    expect(of({})).toBe(of({}))
    expect(new Set([of({}), of({ DNDICAS_RELEASE_DEPLOYMENT: "1001-2" }), of({ DNDICAS_RELEASE_DEPLOYMENT: "1002-1" }), of({ DNDICAS_RELEASE_COMMIT: "b".repeat(40) })]).size).toBe(4)
})

it("o lote segue os exemplos do Opex, com os dois lados declarados mesmo com um só medido", async () => {
    const emitter = create(),
        { batch } = add(emitter, [light(3)])
    await pass(emitter, 60_000)
    const [url, init] = send.mock.calls[0],
        [body] = sent
    expect(url).toBe(env.OPEX_PRODUCTION_TELEMETRY_URL)
    expect(init).toMatchObject({ redirect: "error" })
    expect(Object.keys(init!.headers!).sort()).toEqual(["Authorization", "Content-Type"])
    expect(String(init?.body)).not.toContain(secret)
    expect(Object.keys(body).sort()).toEqual(Object.keys(valid).sort())
    expect(body).toMatchObject({ batch, schema: valid.schema, version: 1, release: { commit } })
    expect(Object.keys(body.release)).toEqual(["commit"])
    const engine = body.dimensions.find(({ id }) => id === "engine")!
    expect(engine.values!.filter(({ side }) => side).map(({ id }) => id)).toEqual(["classic", "rust"])
    expect(emitter.status().confirmed).toEqual([batch])
    await pass(emitter, 5 * 60_000)
    const quiet = sent.at(-1)!
    expect(quiet).toMatchObject({ dimensions: empty.dimensions, operations: empty.operations, measurements: empty.measurements })
    expect(Object.keys(quiet).sort()).toEqual(Object.keys(empty).sort())
})

it("sem a opção de produção, nada é guardado nem enviado; desligá-la no meio descarta a fila", async () => {
    setDetail(false)
    const emitter = create()
    expect(emitter.enabled).toBe(false)
    await pass(emitter, 10 * 60_000)
    expect(send).not.toHaveBeenCalled()
    setDetail(true)
    emitter.tick()
    const { batch } = add(emitter, [light(3)])
    setDetail(false)
    await pass(emitter, 60_000)
    expect(emitter.status()).toMatchObject({ enabled: false, lost: [batch] })
    expect(send).not.toHaveBeenCalled()
})

it("deploy ainda não comprovado: o mesmo lote espera, sem aparecer como falha", async () => {
    const emitter = create(),
        { batch } = add(emitter, [light(3)])
    send.mockImplementationOnce(refuse(409, "RELEASE_PENDING")).mockImplementationOnce(refuse(409, "RELEASE_PENDING"))
    await pass(emitter, 60_000)
    expect(emitter.status()).toMatchObject({ enabled: true, available: true, confirmed: [], lost: [] })
    expect(emitter.diagnosis().issue).toBe("pending")
    await pass(emitter, 40_000)
    const bodies = send.mock.calls.slice(0, 3).map(([, init]) => init?.body)
    expect(new Set(bodies).size).toBe(1)
    expect(emitter.status().confirmed).toEqual([batch])
    expect(emitter.diagnosis()).toMatchObject({ issue: null, confirmedAt: expect.any(Number) })
})

it("lote fora do período da versão é descartado sozinho, e o seguinte entra com a perda anotada", async () => {
    const emitter = create(),
        first = add(emitter, [light(3), light(4)])
    send.mockImplementationOnce(refuse(410, "RELEASE_ENDED"))
    await pass(emitter, 60_000)
    expect(emitter.status()).toMatchObject({ enabled: true, lost: [first.batch] })
    const next = add(emitter, [light(5)])
    await pass(emitter, 60_000)
    expect(emitter.status().confirmed).toEqual([next.batch])
    expect(sent[0].collection.discarded.transport).toBe(2)
})

it("credencial revogada encerra o envio", async () => {
    const emitter = create()
    add(emitter, [light(3)])
    send.mockImplementation(refuse(401, "UNAUTHENTICATED"))
    await pass(emitter, 60_000)
    await pass(emitter, 10 * 60_000)
    expect(send).toHaveBeenCalledTimes(1)
    expect(emitter.enabled).toBe(false)
    expect(emitter.diagnosis()).toMatchObject({ stopped: true, issue: "credential" })
})

it("mudar a amostragem separa as janelas: cada medição sai com a fração com que foi sorteada", async () => {
    const emitter = create(),
        before = add(emitter, [light(3)])
    telemetry.configure({ enabled: true, sampleRate: 0.25 })
    await vi.advanceTimersByTimeAsync(1_000)
    const after = add(emitter, [light(4)]),
        old = add(emitter, [light(5)], 1)
    expect(new Set([before.batch, after.batch, old.batch]).size).toBe(3)
    expect(add(emitter, [light(6)], 0.7)).toEqual({ batch: null, accepted: 0, discarded: 1 })
    await pass(emitter, 2 * 60_000)
    const of = (id: string | null) => sent.find(({ batch }) => batch === id)!
    expect([before, after, old].map(({ batch }) => of(batch).collection.sampling)).toEqual([1, 0.25, 1])
    expect([before, after, old].map(({ batch }) => of(batch).measurements[0].sum)).toEqual([3, 4, 5])
    for (const { window } of sent) expect(Date.parse(window.to)).toBeGreaterThan(Date.parse(window.from))
})

it("medições antigas demais desta implantação contam como vencidas", async () => {
    const emitter = create(),
        old = Date.now() - 11 * 60_000
    expect(emitter.accept([light(6), light(7)], { from: old, to: old }, 1)).toEqual({ batch: null, accepted: 0, discarded: 2 })
    add(emitter, [light(3)])
    await pass(emitter, 60_000)
    expect(sent[0].collection).toMatchObject({ received: 3, discarded: { expired: 2 } })
})

it("30 observações iguais em tudo de cada motor formam um par; 29, outra condição ou outra métrica, não", async () => {
    /** A regra do receptor: mesma série em tudo, menos no motor, só entre lados declarados e com 30 de cada. */
    const pairs = ({ measurements, dimensions }: Sent) => {
        const sides = new Set(dimensions.find(({ id }) => id === "engine")!.values!.filter(({ side }) => side).map(({ id }) => id)),
            groups = new Map<string, number>()
        for (const { operation, metric, unit, limits, count, dimensions } of measurements as { operation: string; metric: string; unit: string; limits: number[]; count: number; dimensions: Record<string, string> }[]) {
            const { engine, ...context } = dimensions
            if (!sides.has(engine) || count < 30) continue
            const key = JSON.stringify([operation, metric, unit, limits, context])
            groups.set(key, (groups.get(key) ?? 0) + 1)
        }
        return [...groups.values()].filter((count) => count === 2).length
    }
    const many = (count: number, engine: string, change: object = {}): Series[] => Array.from({ length: count }, () => ({ ...light(5, engine), dimensions: { engine, ...by, ...change } }))
    const run = async (series: Series[]) => {
        sent.length = 0
        const emitter = create()
        add(emitter, series)
        await pass(emitter, 60_000)
        return pairs(sent[0])
    }
    expect(await run([...many(30, "classic"), ...many(30, "rust")])).toBe(1)
    expect(await run([...many(29, "classic"), ...many(30, "rust")])).toBe(0)
    for (const change of [{ platform: "desktop" }, { quality: "low" }, { gesture: "zoom" }, { complexity: "large" }]) expect(await run([...many(30, "classic", change), ...many(30, "rust")])).toBe(0)
    for (const other of ["mixed", "recovery", "none", "idle"]) expect(await run([...many(30, "classic"), ...many(30, other)])).toBe(0)
    expect(await run([...many(29, "classic"), ...many(30, "rust"), ...many(60, "classic").map((each) => ({ ...each, operation: stageOperation("sight") }))])).toBe(0)
})

it("uma soma que perderia a exatidão fica de fora em vez de estragar o envio", () => {
    const set = new SeriesSet(),
        total = (value: number): Series => ({ operation: "o", metric: "m", dimensions: {}, kind: "total", total: value })
    expect(set.add(total(Number.MAX_SAFE_INTEGER))).toBe(true)
    expect(set.add(total(1))).toBe(false)
    expect(set.take()).toEqual([total(Number.MAX_SAFE_INTEGER)])
})

it("o teste da integração diz o que falta sem enviar nada nem mostrar a configuração", async () => {
    vi.mocked(getIntegrationConfig).mockResolvedValue({ productionEnabled: true, productionDetailEnabled: true, previewEnabled: false, developmentEnabled: false, samplePercent: 100 } as never)
    const lines: string[] = [],
        run = async (change: Record<string, string>) => {
            for (const [key, value] of Object.entries({ ...env, OPEX_PREVIEW: "", OPEX_PREVIEW_URL: "", ...change })) vi.stubEnv(key, value)
            lines.length = 0
            const result = await APP_TESTERS.telemetria!({ emit: (_kind: string, text: string) => void lines.push(text), signal: new AbortController().signal } as never)
            return JSON.stringify([result, lines])
        }
    expect(await run({ OPEX_PRODUCTION_TELEMETRY_TOKEN: "" })).toContain("faltam no servidor")
    expect(await run({ DNDICAS_RELEASE_COMMIT: "" })).toContain("não informou o commit")
    const ready = await run({})
    expect(ready).toContain("ainda sem confirmação do Opex")
    expect(ready).not.toContain(secret)
    expect(ready).not.toContain("opex.example")
    expect(send).not.toHaveBeenCalled()
})
