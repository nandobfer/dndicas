import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { CAMPAIGN_AI_ORIGINS, CAMPAIGN_RESULTS, CAMPAIGN_SERVER_OPERATIONS } from "@/features/campaigns/telemetry-catalog"
import {
    MATERIAL_SIZES,
    PREPARATION_AI_AREAS,
    PREPARATION_AI_ORIGINS,
    PREPARATION_DECISIONS,
    PREPARATION_FAILURES,
    PREPARATION_ITEMS,
    PREPARATION_RESUMES,
    PREPARATION_ROUTE_ISSUES,
    PREPARATION_ROUTES,
    PREPARATION_SCOPES,
    PREPARATION_SERVER_OPERATIONS,
    PREPARATION_TIMING_OUTCOMES,
    preparationFailure,
    preparationSize,
} from "@/features/campaigns/preparation-telemetry-catalog"
import { COPY_FAILURES } from "@/features/campaigns/adventures/constants"
import { ANALYSIS_FAILURES } from "@/features/campaigns/cast/distribution/constants"
import { FITS } from "@/features/campaigns/format/budget"
import { FAILURE_LABELS, MATERIAL_KINDS } from "@/features/campaigns/materials/constants"
import { ONE_SHOT_STEPS } from "@/features/campaigns/oneshot/constants"
import { STRUCTURE_FAILURES } from "@/features/campaigns/structure/constants"
import { claimed, countPreparation, countPreparationAi, measurePreparation, runEnded, runStarted, runsCancelled } from "@/features/campaigns/server/preparation-telemetry"
import { AI_CONSUMPTION_ORIGIN_LABELS } from "@/features/ai/origins"
import { TELEMETRY_CATALOG } from "@/features/telemetry/catalog"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { DomainError } from "@/lib/api/route"
import { type Claimed, browserOperations, operations, publishPreparation, runs } from "./preparation-sample"
import { fresh, preparation, results } from "./signals"

afterEach(() => void vi.restoreAllMocks())

describe("o catálogo da Preparação", () => {
    beforeAll(() => {
        fresh()
        publishPreparation()
    })

    it("tem nomes únicos, no padrão, e não repete nada de Campanhas", () => {
        const names = [...operations, ...browserOperations]
        expect(new Set(names).size).toBe(names.length)
        expect(operations.filter((name) => !/^[a-z]+\.[a-z_]+$/.test(name))).toEqual([])
        expect(browserOperations.filter((name) => !/^preparation(\.[a-z_]+){2}$/.test(name))).toEqual([])
        expect(operations.filter((name) => name in CAMPAIGN_SERVER_OPERATIONS)).toEqual([])
        expect(TELEMETRY_CATALOG.names).toEqual(expect.arrayContaining(browserOperations))
    })

    it("cada operação publica só os resultados declarados, e o não previsto vira recusa", () => {
        for (const operation of operations) for (const result of CAMPAIGN_RESULTS) countPreparation(operation, result)
        const text = telemetry.render()
        for (const operation of operations) {
            const published = [...text.matchAll(new RegExp(`dndicas_preparation_operations_total\\{operation="${operation.replace(".", "\\.")}",result="(\\w+)"\\}`, "g"))].map(([, result]) => result)
            expect(published.sort(), operation).toEqual([...PREPARATION_SERVER_OPERATIONS[operation]].sort())
        }
    })

    it("só valores do catálogo viram rótulo", () => {
        countPreparation("hipótese-secreta" as never, "ok")
        countPreparationAi("aventura-secreta", { charged: 9, estimated: 9, input: 9 })
        const allowed = new Set<string>([
            ...operations, ...CAMPAIGN_RESULTS, ...PREPARATION_FAILURES, ...PREPARATION_SCOPES, ...PREPARATION_RESUMES, ...Object.keys(PREPARATION_ITEMS), ...Object.values(PREPARATION_ITEMS).flat(),
            ...PREPARATION_DECISIONS, ...PREPARATION_ROUTES, ...PREPARATION_ROUTE_ISSUES, ...MATERIAL_KINDS, ...MATERIAL_SIZES, ...PREPARATION_AI_AREAS, ...FITS, ...ONE_SHOT_STEPS, ...PREPARATION_TIMING_OUTCOMES, "charged", "estimated", "input", "output", "new", "reused",
        ])
        const lines = telemetry.render().split("\n").filter((line) => line.startsWith("dndicas_preparation_"))
        const values = lines.flatMap((line) => [...line.matchAll(/(\w+)="([^"]*)"/g)].filter(([, name]) => name !== "le").map(([, , value]) => value!))
        expect(values.length).toBeGreaterThan(1000)
        expect(values.filter((value) => !allowed.has(value))).toEqual([])
    })

    it("toda origem de custo existe no painel de consumo e é somada num lugar só", () => {
        for (const [origin, area] of Object.entries(PREPARATION_AI_ORIGINS)) {
            expect(Object.keys(AI_CONSUMPTION_ORIGIN_LABELS)).toContain(origin)
            expect(PREPARATION_AI_AREAS).toContain(area)
            expect(Object.keys(CAMPAIGN_AI_ORIGINS)).not.toContain(origin)
        }
        expect(Object.values(PREPARATION_AI_ORIGINS)).toEqual(expect.arrayContaining([...PREPARATION_AI_AREAS]))
    })

    it("os motivos internos de falha têm categoria; só o desconhecido e o que parou no próprio servidor são internos", () => {
        const codes = [...Object.keys(STRUCTURE_FAILURES), ...Object.keys(FAILURE_LABELS), ...Object.keys(ANALYSIS_FAILURES), ...Object.keys(COPY_FAILURES)]
        expect([...new Set(codes.filter((code) => preparationFailure(code).category === "internal"))].sort()).toEqual(["internal", "interrupted", "reader", "stopped", "storage"])
        expect(preparationFailure("texto da campanha")).toEqual({ category: "internal" })
        // O pedido não cabia, não existia ou não era permitido: não é defeito.
        for (const code of ["size", "space", "cycle", "empty", "access", "missing"]) expect(preparationFailure(code).refused, code).toBe(true)
        for (const code of ["provider", "timeout", "invalid", "internal", "unavailable"]) expect(preparationFailure(code).refused, code).toBeUndefined()
    })

    it("o número de elementos na tela vira uma de três faixas", () => {
        expect([0, 50, 51, 200, 201, 5000].map(preparationSize)).toEqual(["small", "small", "medium", "medium", "large", "large"])
    })
})

describe("o medidor", () => {
    it("a retomada continua a conta de quem caiu, e a rodada nova começa outra", async () => {
        fresh()
        const at = Date.now() - 600_000
        const save = vi.fn(async () => undefined)
        const resumed = claimed({ claim: "morto", round: 3, metered: { round: 3, at } }, { claim: "novo" })!
        await runStarted("arcs.run", resumed, { round: 3, since: at }, save)
        expect(save).not.toHaveBeenCalled()
        runEnded("arcs.run", resumed, "ok")
        expect(preparation("operation_duration_seconds_sum")["arcs.run"]).toBeGreaterThanOrEqual(600)
        expect(preparation("resumes_total")).toEqual({ "arcs.run/interrupted": 1 })
        expect(preparation("wait_seconds_count")).toEqual({})

        const next = claimed({ round: 4, metered: { round: 3, at } }, { claim: "novo" })!
        expect(next.metered).toBeUndefined()
        await runStarted("arcs.run", next, { round: 4, since: Date.now() - 5000 }, save)
        expect(save).toHaveBeenCalledExactlyOnceWith({ round: 4, at: expect.any(Number) })
        expect(preparation("wait_seconds_count")).toEqual({ "arcs.run": 1 })
        expect(preparation("resumes_total")).toEqual({ "arcs.run/interrupted": 1 })
    })

    it("o relógio que andou para trás e o custo desconhecido não inventam número", async () => {
        fresh()
        const doc = { metered: { round: 1, at: Date.now() + 60_000 } }
        runEnded("structure.run", doc, "ok")
        expect(preparation("operation_duration_seconds_sum")).toEqual({})
        countPreparationAi("campaign-structure", { input: 10 })
        expect(preparation("ai_cost_usd_total")).toEqual({})
        expect(preparation("ai_unknown_cost_total")).toEqual({ structure: 1 })
    })

    it("parar conta cada trabalho parado, sem tempo", () => {
        fresh()
        runsCancelled("chapter.run", 2)
        runEnded("chapter.run", { metered: { round: 1, at: Date.now() - 9000 } }, "cancelled")
        expect(results("chapter.run")).toEqual({ cancelled: 3 })
        expect(preparation("operation_duration_seconds_count")).toEqual({})
    })

    it("com a coleta quebrada, a operação devolve e recusa o mesmo de sempre", async () => {
        fresh()
        const broken = vi.spyOn(Map.prototype, "get")
        const value = { ok: true }
        expect(await measurePreparation("cast.approve", async () => {
            broken.mockImplementation(() => { throw new Error("coleta quebrada") })
            return value
        }).finally(() => broken.mockRestore())).toBe(value)
        const refused = new DomainError(409, "Mudou em outra janela.", "STALE")
        await expect(measurePreparation("cast.approve", async () => Promise.reject(refused))).rejects.toBe(refused)
        const doc = { metered: undefined }
        await expect(runStarted("cast.run", doc, { round: 1 }, () => Promise.reject(new Error("banco fora")))).resolves.toBeUndefined()
    })

    it("desligada, não lê nem grava nada", async () => {
        fresh()
        const before = telemetry.render()
        telemetry.configure({ enabled: false })
        const save = vi.fn(async () => undefined)
        const doc = claimed<Claimed, object>({ claim: "morto", round: 1 }, {})!
        await runStarted("cast.run", doc, { round: 1, since: 1 }, save)
        for (const operation of runs) runEnded(operation, doc, "ok")
        publishPreparation()
        fresh()
        expect(save).not.toHaveBeenCalled()
        expect(telemetry.render()).toBe(before)
    })
})
