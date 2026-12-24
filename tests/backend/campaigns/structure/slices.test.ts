import { describe, expect, it, vi } from "vitest"
import { already, join, portioned } from "@/features/campaigns/server/structure/prompts"
import { complete, inSlices, memberLabel, sameMember } from "@/features/campaigns/server/structure/split"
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

    const block = (prompt: string, tag: string) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(prompt)?.[1] ?? ""
    /** Antes de seguir, a IA repete estes, um por vez, sempre que não os vê inteiros no pedido. */
    const stray = (rows: readonly string[], tag: string, old: readonly number[]) => (prompt: string) => {
        const last = lastOf(prompt, tag)
        const unseen = old.find((i) => i < last && !block(prompt, tag).includes(rows[i]!))
        return rows.slice(unseen ?? last + 1).slice(0, 1)
    }

    it("repetir um item que saiu do histórico não encerra a lista: ele volta a aparecer e a escrita segue", async () => {
        const names = Array.from({ length: 200 }, (_, i) => `${"Guarda da cripta do duque ".repeat(3)}nº ${i}`)
        const next = stray(names, "ja_escritos", [0, 1, 7, 40])
        let repeats = 0
        const { value, sizes } = await write((prompt) => {
            const people = next(prompt).map((name) => ({ name, checks: [] }))
            if (people[0] && names.indexOf(people[0].name) < lastOf(prompt, "ja_escritos")) repeats++
            return { people }
        })
        expect(repeats).toBeGreaterThanOrEqual(4)
        expect(value.people.map((row) => row.name)).toEqual(names)
        expect(Math.max(...sizes)).toBeLessThanOrEqual(TOTAL)
    })

    it("repetir uma entrada que saiu do item incompleto também não encerra o item", async () => {
        const checks = Array.from({ length: 200 }, (_, i) => `${"Percepção para notar a armadilha. ".repeat(8)}nº ${i}`)
        const next = stray(checks, "incompleto", [0, 5])
        const { value, sizes } = await write((prompt) => {
            // Encerrado o item, a IA não volta a ele.
            if (!block(prompt, "incompleto") && block(prompt, "ja_escritos")) return { people: [] }
            const rows = next(prompt)
            return { people: rows.length ? [{ name: "Mira", checks: rows.map((text) => ({ text })) }] : [] }
        })
        expect(value.people).toHaveLength(1)
        expect(value.people[0]!.checks.map((row) => row.text)).toEqual(checks)
        expect(Math.max(...sizes)).toBeLessThanOrEqual(TOTAL)
    })

    it("se a IA repete mais do que cabe mostrar, a rodada para com o motivo em vez de dar a lista por completa", async () => {
        const names = Array.from({ length: 300 }, (_, i) => `${"Guarda da cripta do duque ".repeat(3)}nº ${i}`)
        await expect(write((prompt) => ({ people: stray(names, "ja_escritos", names.map((_, i) => i))(prompt).map((name) => ({ name, checks: [] })) }))).rejects.toMatchObject({ code: "size" })
    })

    it("resposta só com itens visíveis ou vazia encerra a lista", async () => {
        const last = await write(() => ({ people: [{ name: "Mira", checks: [] }] }))
        expect(last.value.people).toHaveLength(1)
        expect(last.sizes.length).toBeLessThanOrEqual(4)
        expect((await write(() => ({ people: [] }))).value.people).toHaveLength(0)
    })

    it("a continuação de uma lista cheia também mostra o que a IA repetiu", async () => {
        const names = Array.from({ length: 180 }, (_, i) => `${"Cripta do duque ".repeat(3)}nº ${i}.`)
        const { value } = await complete<Answer>(
            (earlier, known) =>
                inSlices<Answer, string>(["people"], {
                    facts: ["um fato"],
                    total: TOTAL,
                    earlier,
                    known,
                    request: (facts, { done, portion }) => ({ instructions: "x".repeat(1500), prompt: join(facts.join(), already(done), portioned(portion)) }),
                    send: async ({ prompt }) => {
                        const written = block(prompt, "ja_escritos")
                        const last = lastOf(prompt, "ja_escritos")
                        const unseen = last >= 0 && !written.includes(names[0]!) ? [names[0]!] : []
                        return { people: (unseen.length ? Array.from({ length: 60 }, () => unseen[0]!) : names.slice(last + 1, last + 61)).map((name) => ({ name, checks: [] })) }
                    },
                }),
            [{ key: "people", max: 60 }],
        )
        expect(value.people.map((row) => row.name)).toEqual(names)
    })

    interface Cast {
        cast: { kind: string; name: string; facts: string[] }[]
    }
    const crowd = Array.from({ length: 180 }, (_, i) => ({ kind: "npc", name: i ? `${"Guarda da cripta do duque ".repeat(3)}nº ${i}` : "Mira", facts: [`E${i + 1}`] }))
    /** Duas respostas cheias tiram a primeira Mira do histórico; as seguintes são as do teste, e depois delas a IA não tem mais nada. */
    const cast = async (...answers: Cast["cast"][]) => {
        const prompts: string[] = []
        const { value } = await complete<Cast>(
            (earlier, known) =>
                inSlices<Cast, string>(["cast"], {
                    facts: ["um fato"],
                    total: TOTAL,
                    earlier,
                    known,
                    request: (facts, { done }) => ({ instructions: "x".repeat(1500), prompt: join(facts.join(), already(done)) }),
                    send: async ({ prompt }) => {
                        prompts.push(prompt)
                        const turn = prompts.length - 1
                        return { cast: turn < 2 ? crowd.slice(turn * 90, turn * 90 + 90) : (answers[turn - 2] ?? []) }
                    },
                }),
            [{ key: "cast", max: 90, label: memberLabel, repeats: sameMember }],
        )
        expect(block(prompts[2]!, "ja_escritos")).not.toContain("Mira")
        return { cast: value.cast, prompts }
    }

    it("um homônimo com fatos novos, ou de outro tipo, entra no elenco mesmo com o primeiro fora do histórico", async () => {
        for (const other of [{ kind: "npc", name: "Mira", facts: ["E900"] }, { kind: "npc", name: "Mira", facts: ["E1", "E900"] }, { kind: "location", name: "Mira", facts: ["E1"] }]) {
            const { cast: found, prompts } = await cast([other])
            expect(found).toEqual([...crowd, other])
            expect(prompts).toHaveLength(3)
        }
    })

    it("a mesma pessoa repetida volta ao histórico, e o homônimo que vem depois entra", async () => {
        const other = { kind: "npc", name: "Mira", facts: ["E900"] }
        const { cast: found, prompts } = await cast([{ kind: "npc", name: "mira", facts: ["e1"] }], [other])
        expect(block(prompts[3]!, "ja_escritos")).toContain("Mira (E1)")
        expect(found).toEqual([...crowd, other])
    })

    it("outra parte de um item que saiu do histórico não é tomada por repetição", async () => {
        const names = Array.from({ length: 179 }, (_, i) => `${"Guarda da cripta do duque ".repeat(3)}nº ${i}`)
        const calls: string[][] = []
        const value = await inSlices<Answer, string>(["people"], {
            facts: ["a", "b"],
            total: TOTAL,
            request: (facts, { done }) => ({ instructions: "x".repeat(1500), prompt: join(facts.join(), already(done)) }),
            send: async ({ prompt }) => {
                const facts = prompt.split("\n")[0]!.split(",")
                if (facts.length > 1) throw new StageError("length")
                calls.push(facts)
                if (facts[0] === "a") return { people: ["Mira", ...names].map((name) => ({ name, checks: [] })) }
                expect(block(prompt, "ja_escritos")).not.toContain("Mira")
                return { people: [{ name: "Mira", checks: [{ text: "Só no segundo fato." }] }] }
            },
        })
        expect(calls).toHaveLength(2)
        expect(value.people.at(-1)).toEqual({ name: "Mira", checks: [{ text: "Só no segundo fato." }] })
    })
})
