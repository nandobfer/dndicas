import { describe, expect, it, vi } from "vitest"
import { already, join, portioned } from "@/features/campaigns/server/structure/prompts"
import { inSlices } from "@/features/campaigns/server/structure/split"
import { StageError } from "@/features/campaigns/server/structure/job"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)

interface Answer {
    people: { name: string; checks: { text: string }[] }[]
}
const TOTAL = 6000
/** Uma lista que só vem de um em um, num pedido em que o histórico inteiro não caberia. */
const write = async (answer: (prompt: string) => Answer) => {
    const sizes: number[] = []
    const value = await inSlices<Answer, string>(["people"], {
        facts: ["um fato"],
        total: TOTAL,
        request: (facts, { done, portion }) => ({ instructions: "x".repeat(1500), prompt: join(facts.join(), already(done), portioned(portion)) }),
        send: async ({ instructions, prompt }, { portion }) => {
            const size = instructions.length + prompt.length
            if (size > TOTAL) throw new StageError("size", true)
            if (portion?.piece?.rows !== 1) throw new StageError("length")
            sizes.push(size)
            return answer(prompt)
        },
    })
    return { value, sizes }
}
const lastOf = (prompt: string, tag: string) => Number([...(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(prompt)?.[1] ?? "").matchAll(/nº (\d+)/g)].at(-1)?.[1] ?? -1)

describe("histórico de uma resposta em partes", () => {
    it("centenas de itens já escritos cabem no pedido e nenhum se perde", async () => {
        const names = Array.from({ length: 300 }, (_, i) => `${"Guarda da cripta do duque ".repeat(3)}nº ${i}`)
        const { value, sizes } = await write((prompt) => ({ people: names.slice(lastOf(prompt, "ja_escritos") + 1).slice(0, 1).map((name) => ({ name, checks: [] })) }))
        expect(value.people.map((row) => row.name)).toEqual(names)
        expect(Math.max(...sizes)).toBeLessThanOrEqual(TOTAL)
    })

    it("um item com centenas de entradas longas também", async () => {
        const checks = Array.from({ length: 300 }, (_, i) => `${"Percepção para notar a armadilha. ".repeat(8)}nº ${i}`)
        const { value, sizes } = await write((prompt) => ({ people: checks.slice(lastOf(prompt, "incompleto") + 1).slice(0, 1).map((text) => ({ name: "Mira", checks: [{ text }] })) }))
        expect(value.people).toHaveLength(1)
        expect(value.people[0]!.checks.map((row) => row.text)).toEqual(checks)
        expect(Math.max(...sizes)).toBeLessThanOrEqual(TOTAL)
    })
})
