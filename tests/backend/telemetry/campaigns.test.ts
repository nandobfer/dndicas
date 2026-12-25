import { beforeEach, expect, it, vi } from "vitest"
import { z } from "zod"
import { MOVE_BLOCKED } from "@/features/campaigns/barriers/blocked"
import { campaignFailure, countAiUsage, countCampaign, firstOutcome, measureCampaign, observeStage, tableSignal } from "@/features/campaigns/server/telemetry"
import { OpexToolError } from "@/features/opex-agent/server/tools/define"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { DomainError } from "@/lib/api/route"
import { collect, outcomes, published } from "./signals"

beforeEach(collect)

it("mede uma vez e devolve o resultado, ou relança o mesmo erro", async () => {
    const value = { id: "x" }
    expect(await measureCampaign("dice.roll", async () => value)).toBe(value)
    const failure = new DomainError(409, "A mesa mudou.")
    await expect(measureCampaign("dice.roll", async () => Promise.reject(failure))).rejects.toBe(failure)
    await expect(measureCampaign("dice.roll", async () => Promise.reject(new Error("mongodb://interno")))).rejects.toThrow("mongodb")
    expect(outcomes("dice.roll")).toEqual({ ok: 1, conflict: 1, error: 1 })
    expect(published("dndicas_campaign_operation_duration_seconds_count", { operation: "dice.roll" })).toBe(3)
    expect(telemetry.render()).not.toMatch(/mongodb|A mesa mudou/)
})

it("a repetição do mesmo pedido não é uso novo", async () => {
    await measureCampaign("combat.command", async () => ({ repeat: true }), { skip: (value) => value.repeat })
    expect(outcomes("combat.command")).toEqual({})
    await measureCampaign("combat.command", async () => ({ repeat: false }), { skip: (value) => value.repeat })
    expect(outcomes("combat.command")).toEqual({ ok: 1 })
})

it("separa recusa, falta de acesso, conflito, cancelamento e falha técnica", () => {
    const cases: [unknown, string][] = [
        [z.string().safeParse(1).error, "refused"],
        [new DomainError(400, "x"), "refused"],
        [new DomainError(429, "x"), "refused"],
        [new DomainError(401, "x"), "denied"],
        [new DomainError(403, "x"), "denied"],
        [new DomainError(404, "x"), "denied"],
        [new DomainError(409, "x"), "conflict"],
        [new DomainError(409, "x", MOVE_BLOCKED), "refused"],
        [new DomainError(503, "x"), "error"],
        [new DOMException("x", "AbortError"), "cancelled"],
        [new OpexToolError("Entrada não encontrada."), "refused"],
        [new OpexToolError("Sem acesso.", { cause: new DomainError(404, "x") }), "denied"],
        [new OpexToolError("Entrada não encontrada.", { cause: new Error("banco fora") }), "error"],
        [new Error("x"), "error"],
        [undefined, "error"],
    ]
    for (const [error, result] of cases) expect(campaignFailure(error), String(error)).toBe(result)
})

it("os comandos da mesa caem numa operação só", () => {
    expect(tableSignal("tokens", "move")).toBe("table.move")
    expect(tableSignal("group", "move")).toBe("table.move")
    expect(tableSignal("drawings", "create")).toBe("table.draw")
    expect(tableSignal("drawings", "undo")).toBe("table.history")
    expect(tableSignal("tokens", "redo")).toBe("table.history")
    expect(tableSignal("exploration", "reveal")).toBe("table.explore")
    expect(tableSignal("vision", "edit")).toBe("table.edit")
})

it("o custo desconhecido é contado à parte e nunca vira zero", () => {
    countAiUsage("campaign-session-analysis", { charged: 0.5, estimated: 0.7, input: 900, output: 100 })
    countAiUsage("campaign-session-analysis", { charged: null, estimated: 0.3, input: 50 })
    countAiUsage("campaign-session-analysis", {})
    countAiUsage("maddox", { charged: 10, estimated: 10, input: 10 })
    expect(published("dndicas_campaign_ai_cost_usd_total", { area: "analysis", kind: "charged" })).toBe(0.5)
    expect(published("dndicas_campaign_ai_cost_usd_total", { area: "analysis", kind: "estimated" })).toBe(1)
    expect(published("dndicas_campaign_ai_unknown_cost_total", { area: "analysis" })).toBe(2)
    expect(["input", "output"].map((kind) => published("dndicas_campaign_ai_tokens_total", { area: "analysis", kind }))).toEqual([950, 100])
    expect(telemetry.render()).not.toContain("maddox")
})

it("a etapa sem os dois horários, como num registro antigo, não ganha uma duração inventada", () => {
    observeStage("analysis", "wait", undefined, 5_000)
    observeStage("analysis", "wait", 5_000, null)
    observeStage("analysis", "wait", 5_000, 4_000)
    expect(published("dndicas_campaign_stage_seconds_count", { stage: "analysis", phase: "wait" })).toBe(0)
    observeStage("analysis", "wait", 1_000, 7_201_000)
    expect(published("dndicas_campaign_stage_seconds_sum", { stage: "analysis", phase: "wait" })).toBe(7200)
})

it("desligada, nada é contado nem publicado, e a operação segue igual", async () => {
    telemetry.configure({ enabled: false })
    expect(await measureCampaign("journal.consult", async () => 1)).toBe(1)
    expect(telemetry.render()).not.toContain("dndicas_campaign")
    collect()
    expect(outcomes("journal.consult")).toEqual({})
})

it("uma falha da coleta não chega à operação", async () => {
    const broken = vi.fn(() => {
        throw new Error("coleta quebrada")
    })
    expect(await measureCampaign("journal.consult", async () => 1, { skip: broken })).toBe(1)
    expect(broken).toHaveBeenCalledOnce()
    expect(() => countCampaign("inexistente" as never, "ok")).not.toThrow()
})

it("o retorno pode ser parcial, mudar de operação ou não ter tempo", async () => {
    await measureCampaign("transcript.finish", async () => 1, { result: () => "partial" })
    expect(outcomes("transcript.finish")).toEqual({ partial: 1 })
    expect(published("dndicas_campaign_operation_duration_seconds_count", { operation: "transcript.finish" })).toBe(0)
    await measureCampaign("journal.publish", async () => 1, { as: () => "journal.save" })
    expect([outcomes("journal.save"), outcomes("journal.publish")]).toEqual([{ ok: 1 }, {}])
})

it("sem o banco, cada desfecho conta: uma falha não some por falta da marca", async () => {
    expect([await firstOutcome("scene", "c", "a"), await firstOutcome("scene", "c", "a")]).toEqual([true, true])
    const refuse = (ignored: boolean) => measureCampaign("scene.activate", async () => Promise.reject(new DomainError(409, "x")), { ignore: async () => ignored }).catch(() => {})
    await refuse(true)
    await refuse(false)
    expect(outcomes("scene.activate")).toEqual({ conflict: 1 })
})
