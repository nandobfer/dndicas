import { expect, it } from "vitest"
import { dimensions, engineSides } from "@/features/campaigns/engine/diagnostic-catalog"
import { confirms, productionContract, testContract } from "@/features/telemetry/server/production-diagnostics-contract"
import empty from "../../fixtures/opex-production-telemetry/v1/empty.json"
import invalid from "../../fixtures/opex-production-telemetry/v1/invalid.json"
import responses from "../../fixtures/opex-production-telemetry/v1/responses.json"
import valid from "../../fixtures/opex-production-telemetry/v1/valid.json"
import { BatchRefused } from "../../fixtures/opex-production-telemetry/v1/receiver/contract"
import { parseProductionBatch } from "../../fixtures/opex-production-telemetry/v1/receiver/production-contract"

const contract = productionContract(valid.release.commit),
    id = responses.accepted.body.data.batch

it("a identificação é a do exemplo: só o commit, sem projeto nem implantação", () => {
    const { schema, version, release } = valid
    expect(contract.head).toEqual({ schema, version, release })
})

it("cada recusa oficial tem o tratamento que o Opex pede", () => {
    const does = { retry: ["retry", "pending"], discard: ["lost"], stop: ["stop"] } as Record<string, string[]>
    for (const { status, code, emitter } of responses.errors) expect(does[emitter], code).toContain(contract.judge(status, code))
    expect(contract.judge(409, "RELEASE_PENDING")).toBe("pending")
    expect(contract.judge(502, null)).toBe("retry")
    expect(contract.judge(invalid.response.status, invalid.response.code)).toBe("lost")
})

it("versão encerrada descarta o lote em produção e encerra o emissor de teste", () => {
    expect(contract.judge(410, "RELEASE_ENDED")).toBe("lost")
    expect(testContract.judge(410, "PUBLICATION_ENDED")).toBe("stop")
    expect(testContract.judge(409, "PUBLICATION_PENDING")).toBe("pending")
    expect(testContract.judge(409, "RELEASE_PENDING")).toBe("lost")
})

it("só Clássico e Rust são lados, com todos os valores declarados e sempre a mesma lista", () => {
    const [engine, gesture] = contract.declare(["engine", "gesture"]) as { id: string; comparable: boolean; values?: typeof engineSides }[]
    expect(engine.values!.filter(({ side }) => side).map(({ id }) => id)).toEqual(["classic", "rust"])
    expect(engine.values!.map(({ id }) => id).sort()).toEqual([...dimensions.engine.values].sort())
    expect(new Set(engine.values!.map(({ id }) => id)).size).toBe(engine.values!.length)
    expect(engine.values!.length).toBeLessThanOrEqual(20)
    expect(contract.declare(["engine"])).toEqual([engine])
    // As mesmas definições do exemplo, para os valores que ele traz.
    for (const value of valid.dimensions[0].values!) expect(engine.values).toContainEqual(value)
    expect(gesture).toEqual({ id: "gesture", label: dimensions.gesture.label, comparable: false })
    for (const [name, { comparable }] of Object.entries(dimensions)) expect(comparable).toBe(name === "engine")
    expect(testContract.declare(["engine"])).toEqual([{ id: "engine", label: "Motor", comparable: true }])
})

it("só o recibo do Opex para este lote confirma", () => {
    expect(confirms(responses.accepted.body, id)).toBe(true)
    expect(confirms(responses.duplicate.body, id)).toBe(true)
    const { data } = responses.accepted.body
    for (const answer of [null, "<html>", {}, { success: true }, { success: true, data: null }, { success: false, data }, { success: true, data: { ...data, status: "queued" } }, { success: true, data: { ...data, batch: "outro" } }, { success: true, data: { status: data.status, batch: data.batch } }])
        expect(confirms(answer, id)).toBe(false)
})

it("o receptor copiado para os testes responde como os exemplos oficiais", () => {
    for (const batch of [valid, empty]) expect(parseProductionBatch(batch)).toEqual(batch)
    let refusal: unknown
    try {
        parseProductionBatch(invalid.batch)
    } catch (error) {
        refusal = error
    }
    expect(refusal).toBeInstanceOf(BatchRefused)
    expect(refusal).toMatchObject({ code: invalid.response.code, status: invalid.response.status })
    expect((refusal as BatchRefused).details.map(({ path }) => path).sort()).toEqual([...invalid.response.paths].sort())
})
