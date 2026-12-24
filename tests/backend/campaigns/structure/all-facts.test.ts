import { beforeEach, describe, expect, it, vi } from "vitest"
import { structureItems, structures, structureStages } from "@/features/campaigns/models/structure"
import { sha256 } from "@/features/campaigns/server/materials/job"
import { stageId } from "@/features/campaigns/server/structure/ai"
import { budgetFor } from "@/features/campaigns/server/structure/capacity"
import { readInstructions, readMorePrompt, readPrompt } from "@/features/campaigns/server/structure/prompts"
import { structureRoute } from "@/features/campaigns/server/structure/route"
import { accounted, complete, condense, memberLabel, partition, rowSize, sameMember, sizeOf } from "@/features/campaigns/server/structure/split"
import { castParts, unify } from "@/features/campaigns/server/structure/survey"
import { holdStructureWorker } from "@/features/campaigns/server/structure/wake"
import { sweepStructures } from "@/features/campaigns/server/structure/worker"
import { planCalls } from "@/features/campaigns/structure/calls"
import { estimateCast } from "@/features/campaigns/server/structure/estimate"
import { coverageOf, entitiesOf } from "@/features/campaigns/structure/coverage"
import type { StructureDto, StructureEstimateDto } from "@/features/campaigns/structure/dto"
import { isSheet } from "@/features/campaigns/structure/constants"
import { logger } from "@/lib/logger"
import { U } from "../world/mocks"
import { caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { bigBook, caseName, codesIn, factLines, isPerson, reader } from "./big"
import { addMaterial, ai, calls, code, part, promptsOf, resetStructurer, type Stage } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
beforeEach(async () => {
    resetStructurer()
    ai.answers = { ...reader }
    ai.settings = { ...ai.settings, concurrency: 4 }
    holdStructureWorker(true)
    await Promise.all([structures().deleteMany({}), structureItems().deleteMany({}), structureStages().deleteMany({})])
})

const api = caller("structure", structureRoute as unknown as Handler)
const load = () => read(api("")) as Promise<StructureDto>
const input = (over: Record<string, unknown> = {}) => ({ materials: [], idea: "", houseRules: "", freedom: "balanced", levels: null, chapters: null, ...over })
const work = async () => {
    await structures().updateMany({}, { $set: { next: 0 } })
    await sweepStructures({ schedule: false })
}
const run = async (body: Record<string, unknown>) => {
    await read(api("start", "POST", input(body), { rev: (await load()).run?.revision ?? 0 }))
    await work()
    return load()
}
const command = async (body: unknown, status = 200) => read(api("commands", "POST", body, { rev: (await load()).run!.revision }), status) as Promise<StructureDto>
const names = (dto: StructureDto) => dto.items.filter((item) => isSheet(item.kind)).map((item) => item.content.title)
const unseen = (stages: readonly Stage[], total: number) => {
    const seen = new Set(stages.flatMap(promptsOf).flatMap(codesIn))
    return Array.from({ length: total }, (_, i) => `E${i + 1}`).filter((one) => !seen.has(one))
}
/** Poucos fatos por pedido: um material pequeno já é dividido. */
const narrow = () => void (ai.settings = { ...ai.settings, structurer: { ...ai.settings.structurer, maxOutputTokens: 1200 } })

describe("um livro que não cabe num pedido", () => {
    const FACTS = 1120
    it("usa todos os fatos, sem passar do tamanho de nenhum pedido, e a rodada não avisa de corte", async () => {
        const half = 700
        const [first, second] = [await addMaterial(world.id, "Livro A", bigBook(1, half)), await addMaterial(world.id, "Livro B", bigBook(half + 1, FACTS))]
        const info = vi.spyOn(logger, "info")
        const dto = await run({ materials: [first, second] })
        expect(dto.run).toMatchObject({ state: "ready", trimmed: 0, missing: [] })
        expect(unseen(["survey"], FACTS)).toEqual([])

        const people = Array.from({ length: FACTS }, (_, i) => i + 1).filter(isPerson)
        expect(names(dto).length).toBe(people.length)
        expect(people.length).toBeGreaterThan(150)
        // O último do último bloco também: antes, era o primeiro a sumir.
        expect(names(dto)).toContain(caseName(people.at(-1)!))
        const last = dto.items.find((item) => item.content.title === caseName(people.at(-1)!))!
        expect(last.content.segments[0]).toMatchObject({ origin: "material", sources: [{ materialId: second }] })

        const { total } = (await structures().findOne({ _id: world.id }))!.budget!
        for (const [call] of ai.generate.mock.calls) expect(call.instructions.length + call.prompt.length).toBeLessThanOrEqual(total)
        const log = info.mock.calls.find(([, text]) => text === "Estruturação concluída.")![0] as unknown as Record<string, unknown>
        // As partes cheias têm mais nomes do que a lista de uma resposta: quatro delas pediram a continuação.
        const [firsts, rest] = [promptsOf("survey").filter((prompt) => !prompt.includes("<ja_escritos>")), promptsOf("survey").filter((prompt) => prompt.includes("<ja_escritos>"))]
        expect([firsts.length, rest.length]).toEqual([5, 4])
        expect(log).toMatchObject({ facts: FACTS, missing: 0, parts: 5 })
        expect(JSON.stringify(log)).not.toMatch(/Pessoa|Livro/)
        expect(JSON.stringify(log)).not.toContain(world.id)
        info.mockRestore()
    })

    it("um modelo de janela pequena recebe pedidos menores, e nenhum fato sai", async () => {
        ai.window = 24_000
        const book = await addMaterial(world.id, "Livro", bigBook(1, 400))
        const dto = await run({ materials: [book] })
        expect(dto.run).toMatchObject({ state: "ready", missing: [] })
        expect(unseen(["survey"], 400)).toEqual([])
        const { total } = (await structures().findOne({ _id: world.id }))!.budget!
        expect(total).toBeLessThan(80_000)
        for (const [call] of ai.generate.mock.calls) expect(call.instructions.length + call.prompt.length).toBeLessThanOrEqual(total)
    })

    it("bloco de leitura maior do que o pedido do modelo é dividido, e nenhum fato sai", async () => {
        ai.window = 9000
        const book = await addMaterial(world.id, "Livro", bigBook(1, 60))
        const dto = await run({ materials: [book] })
        expect(dto.run).toMatchObject({ state: "ready", missing: [] })
        const { total } = (await structures().findOne({ _id: world.id }))!.budget!
        expect(total).toBeLessThan(24_000)
        for (const [call] of ai.generate.mock.calls) expect(call.instructions.length + call.prompt.length).toBeLessThanOrEqual(total)
        expect(names(dto)).toEqual(Array.from({ length: 20 }, (_, i) => caseName((i + 1) * 3)))
    })

    it("falha no meio de cada etapa nova: a retomada só paga o que falta", async () => {
        const book = await addMaterial(world.id, "Livro", bigBook(1, 600))
        for (const stage of ["survey", "unify", "story", "cast"] as Stage[]) {
            await Promise.all([structures().deleteMany({}), structureItems().deleteMany({}), structureStages().deleteMany({})])
            ai.generate.mockClear()
            let seen = 0
            ai.before = (now) => {
                if (now === stage && ++seen === (stage === "survey" || stage === "cast" ? 2 : 1)) throw new Error("fora do ar")
            }
            expect((await run({ materials: [book] })).run!.state).toBe("running")
            const before = calls().length
            await work()
            expect((await load()).run!.state).toBe("ready")
            const all = ai.generate.mock.calls.map(([call]) => call.instructions + call.prompt)
            // Só o pedido que falhou se repete.
            expect([stage, all.length - new Set(all).size, before < all.length]).toEqual([stage, 1, true])
        }
    })

    it("o tamanho dos pedidos fica guardado: o catálogo fora do ar não muda a divisão na retomada", async () => {
        ai.window = 24_000
        const book = await addMaterial(world.id, "Livro", bigBook(1, 400))
        ai.before = (stage) => {
            if (stage === "story") throw new Error("fora do ar")
        }
        await run({ materials: [book] })
        ai.window = null
        ai.before = null
        ai.generate.mockClear()
        await work()
        expect((await load()).run!.state).toBe("ready")
        expect(calls()).not.toContain("survey")
    })

    it("resposta cortada: o grupo é dividido, e a retomada não paga o pedido grande de novo", async () => {
        const book = await addMaterial(world.id, "Livro", bigBook(1, 400))
        ai.finish = (stage, prompt) => (stage === "survey" && factLines(prompt).length > 130 ? "length" : undefined)
        ai.before = (stage) => {
            if (stage === "story") throw new Error("fora do ar")
        }
        await run({ materials: [book] })
        expect(unseen(["survey"], 400)).toEqual([])
        expect(promptsOf("survey").filter((prompt) => factLines(prompt).length <= 130).length).toBeGreaterThan(2)
        ai.before = null
        ai.generate.mockClear()
        await work()
        const dto = await load()
        expect(dto.run).toMatchObject({ state: "ready", missing: [] })
        expect(calls()).not.toContain("survey")
    })

    it("pedido que estoura o tempo duas vezes também é dividido", async () => {
        const book = await addMaterial(world.id, "Livro", bigBook(1, 400))
        ai.settings = { ...ai.settings, timeoutSeconds: 1 }
        const answer = ai.generate.getMockImplementation()!
        const slow = (prompt: string) => factLines(prompt).length > 130
        ai.generate.mockImplementation(async (call) => {
            const { signal, prompt } = call as typeof call & { signal: AbortSignal }
            if (promptsOf("survey").includes(prompt) && slow(prompt)) await new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("tempo"))))
            return answer(call)
        })
        try {
            await run({ materials: [book] })
            for (let i = 0; i < 3 && (await load()).run!.state === "running"; i++) await work()
            expect((await load()).run).toMatchObject({ state: "ready", missing: [] })
            const big = promptsOf("survey").filter(slow)
            for (const prompt of new Set(big)) expect(big.filter((one) => one === prompt)).toHaveLength(2)
            expect(unseen(["survey"], 400)).toEqual([])
        } finally {
            ai.generate.mockImplementation(answer)
        }
    })
})

describe("leituras", () => {
    const block = { title: "Livro", materialId: "m", versionId: "v", passages: [{ code: "S1", label: "Página 1", text: "O duque.", master: false, ref: { materialId: "m", version: 1, part: 1, offset: 0 } }] }
    it("o pedido de leitura é o mesmo de antes, letra por letra: mudá-lo faria pagar tudo de novo", () => {
        expect(sha256(readInstructions("Seja breve."), readPrompt(block))).toBe("e6a54757899cb51f8240426969df82c966cf5a168e72f9bad916ede142d9aac4")
    })
    it("bloco com o máximo de fatos recebe só um complemento, também quando a leitura já estava paga", async () => {
        const book = await addMaterial(world.id, "Denso", bigBook(1, 90, 0))
        const dto = await run({ materials: [book] })
        const [whole, more] = promptsOf("read")
        expect(promptsOf("read").length).toBe(2)
        expect(more).toContain("<ja_listados>")
        expect(names(dto)).toHaveLength(30)

        // Como era antes: só a primeira resposta guardada.
        const call = ai.generate.mock.calls.map(([call]) => call).find((call) => call.prompt === more)!
        await structureStages().deleteOne({ _id: stageId(world.id, "read", { instructions: call.instructions, prompt: more! }) })
        const estimate = (await read(api("estimate", "POST", input({ materials: [book] })))) as StructureEstimateDto
        ai.generate.mockClear()
        await run({ materials: [book] })
        expect(promptsOf("read")).toEqual([more])
        const after = (await read(api("estimate", "POST", input({ materials: [book] })))) as StructureEstimateDto
        expect(estimate.calls - after.calls).toBe(1)
        expect(whole).not.toContain("<ja_listados>")
        expect(readMorePrompt(block, ["Um fato."])).toContain("Um fato.")
    })
    it("fatos que a IA mandou além do pedido e estavam guardados são recuperados", async () => {
        const book = await addMaterial(world.id, "Denso", bigBook(1, 100, 0))
        const base = reader.read!
        // Uma resposta com 95: o esquema de antes aproveitava 80.
        ai.answers.read = (prompt) => {
            if (prompt.includes("<ja_listados>")) return base(prompt)
            const [first] = [base(prompt) as { facts: { text: string }[] }]
            const rest = base(`${prompt}\n<ja_listados>\n${first.facts.map((fact) => fact.text).join("\n")}\n</ja_listados>`) as { facts: unknown[] }
            return { facts: [...first.facts, ...rest.facts.slice(0, 15)] }
        }
        await run({ materials: [book] })
        expect(promptsOf("read")[1]!.match(/Caso \d{4}/g)!.length).toBeGreaterThanOrEqual(95)
        expect(unseen(["survey", "foundation"], 100)).toEqual([])
    })
})

describe("a mesma pessoa em partes diferentes", () => {
    let used: string[] = []
    /** Duas partes: na primeira, o ferreiro; na segunda, o nome dele em inglês. */
    const split = async (unify: (a: string, b: string) => unknown, over: { second?: string; role?: string } = {}) => {
        narrow()
        const second = over.second ?? "Smith Tharden"
        const [one, two] = [await addMaterial(world.id, "Livro A", `${bigBook(1, 19)}\n\nO Ferreiro Tharden acha a mina.`), await addMaterial(world.id, "Livro B", `${bigBook(21, 39)}\n\n${second} guards the forge.`)]
        const base = reader.read!
        ai.answers.read = (prompt) => {
            const { facts } = base(prompt) as { facts: unknown[] }
            const rows = [
                ["Ferreiro Tharden", "O Ferreiro Tharden acha a mina"],
                [second, `${second} guards the forge`],
            ].filter(([, quote]) => prompt.includes(quote!))
            const passage = [...prompt.matchAll(/\[(S\d+)\]/g)].at(-1)![1]
            return { facts: [...facts, ...rows.map(([name, quote]) => ({ kind: "npc", name, text: `${quote}.`, passage, quote }))] }
        }
        ai.answers.unify = (prompt) => unify(code(prompt, "| Ferreiro Tharden |"), prompt.split("\n").filter((row) => row.includes(`| ${second} |`)).at(-1)?.split(" | ")[0] ?? "")
        used = [one, two]
        return run({ materials: used })
    }
    const smiths = (dto: StructureDto) => dto.items.filter((item) => /Tharden/.test(item.content.title))

    it("nome traduzido vira uma ficha só, com o outro nome como apelido e os fatos das duas partes", async () => {
        const dto = await split((a, b) => ({ same: [{ a, b }] }))
        expect(smiths(dto)).toHaveLength(1)
        expect(smiths(dto)[0]!.content).toMatchObject({ title: "Ferreiro Tharden", aliases: ["Smith Tharden"] })
        expect(promptsOf("cast").find((prompt) => prompt.includes("O Ferreiro Tharden acha"))).toContain("guards the forge")
        expect(dto.run!.doubts).toEqual([])
    })

    it("dois com o mesmo nome e papéis diferentes continuam separados", async () => {
        const dto = await split((a, b) => ({ different: [{ a, b }] }), { second: "Ferreiro Tharden" })
        expect(smiths(dto)).toHaveLength(2)
    })

    it("na dúvida, mantém os dois e pergunta ao mestre; a resposta vale agora e nas próximas rodadas", async () => {
        const dto = await split((a, b) => ({ doubt: [{ a, b, reason: "Nomes parecidos." }] }))
        const [a, b] = smiths(dto)
        expect(dto.run!.doubts).toMatchObject([{ a: a!.id, b: b!.id, reason: "Nomes parecidos." }])
        const doubt = dto.run!.doubts[0]!.id
        const joined = await command({ type: "identity", id: doubt, same: true })
        expect(smiths(joined)).toHaveLength(1)
        expect(smiths(joined)[0]!.content).toMatchObject({ title: "Ferreiro Tharden", aliases: ["Smith Tharden"] })
        expect(smiths(joined)[0]!.content.segments).toHaveLength(2)
        expect(joined.run!.doubts).toEqual([])
        await command({ type: "identity", id: doubt, same: true }, 404)
        const again = await run({ materials: used })
        expect(smiths(again)).toHaveLength(1)
        expect(smiths(again)[0]!.id).toBe(a!.id)
        expect(again.run!.doubts).toEqual([])
    })

    it("quem o mestre disse que são diferentes não volta a ser perguntado", async () => {
        const dto = await split((a, b) => ({ doubt: [{ a, b, reason: "" }] }))
        const after = await command({ type: "identity", id: dto.run!.doubts[0]!.id, same: false })
        expect(smiths(after)).toHaveLength(2)
        const again = await run({ materials: used })
        expect(smiths(again)).toHaveLength(2)
        expect(again.run!.doubts).toEqual([])
    })
})

describe("união do elenco", () => {
    const person = (name: string, facts: string[], role = "Alguém") => ({ is: null, kind: "npc" as const, name, aliases: [], role, facts })
    const reading = { budget: budgetFor({ provider: null, model: null, output: null, window: null }), width: 1 }
    const join = (parts: Parameters<typeof unify>[2], answer: unknown, identities: Parameters<typeof unify>[3] = []) => unify((async () => answer) as never, reading, parts, identities, async () => undefined)

    it("homônimo que chega na continuação não some: vai à união com os fatos dele", async () => {
        const first = Array.from({ length: 60 }, (_, i) => person(`Vigia ${i}`, [`E${i + 1}`]))
        const answers = [{ cast: first }, { cast: [person("Vigia 0", ["E1"]), person("Vigia 0", ["E99"], "Outro homem")] }]
        const { value, turns } = await complete(async () => answers.shift()!, [{ key: "cast", max: 60, label: memberLabel, repeats: sameMember }])
        expect(value.cast).toHaveLength(61)
        const parts = castParts(turns.map((turn) => turn.cast))
        expect(parts.map((part) => part.length)).toEqual([60, 1])
        const { cast, doubts } = await join(parts, { same: [], different: [], doubt: [] })
        expect(cast.filter((row) => row.name === "Vigia 0").map((row) => row.facts)).toEqual([["E1"], ["E99"]])
        expect(doubts).toHaveLength(1)
    })

    it("continuação cheia de repetidos ainda pede o resto", async () => {
        const rows = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => person(`Vigia ${from + i}`, [`E${from + i}`]))
        const answers = [{ cast: rows(0, 60) }, { cast: rows(30, 90) }, { cast: rows(90, 95) }]
        const { value, full } = await complete(async () => answers.shift()!, [{ key: "cast", max: 60, label: memberLabel, repeats: sameMember }])
        expect(value.cast).toHaveLength(95)
        expect(full).toBe(false)
    })

    it("a dúvida não é desfeita por um terceiro nome igual aos dois", async () => {
        const parts = [[person("Ana", ["E1"])], [person("Anna", ["E2"])], [person("Aninha", ["E3"])]].map((rows) => castParts([rows])[0]!)
        const answer = { same: [{ a: "N1", b: "N2" }, { a: "N2", b: "N3" }], different: [], doubt: [{ a: "N1", b: "N3", reason: "Idades diferentes." }] }
        const { cast, doubts } = await join(parts, answer)
        expect(cast).toHaveLength(2)
        expect(doubts).toEqual([{ a: 0, b: 1, reason: "Idades diferentes." }])
        // O que o mestre já respondeu continua valendo por cima da dúvida.
        expect((await join(parts, answer, [{ a: "npc:ana", b: "npc:aninha", same: true }])).cast).toHaveLength(1)
    })

    it("a previsão conta um pedido por par de grupos quando o elenco não cabe numa lista", () => {
        const budget = { facts: 120_000, share: 45_000, count: 250 }
        const plan = (known: { about: string | null; chars: number }[], unread = 0) => {
            const cast = estimateCast(known, unread, budget)
            return { cast, unify: planCalls({ facts: known.length + unread, chars: known.length * 150 + unread * 290 }, budget, { chapters: null, faithful: false, cast }).stages.unify }
        }
        // Nada lido ainda: vale a proporção comum.
        expect([plan([], 100), plan([], 1118), plan([], 4000)].map((row) => row.unify)).toEqual([0, 1, 6])
        // Já lido: valem os nomes. 750 pessoas são seis grupos de 125, e quinze pares.
        const people = Array.from({ length: 750 }, (_, i) => ({ about: `npc:pessoa ${i}`, chars: 150 }))
        expect(plan(people)).toEqual({ cast: { listed: 750, sheets: 750 }, unify: 15 })
        // O mesmo nome em todas as partes conta uma vez em cada, e só uma ficha; fato sem nome não conta; o que falta ler soma.
        expect(plan(people.map((row, i) => ({ ...row, about: i % 2 ? "npc:ana" : null }))).cast).toEqual({ listed: 3, sheets: 1 })
        expect(plan(people, 80).cast).toEqual({ listed: 760, sheets: 760 })
    })
})

describe("continuação da leitura", () => {
    it("duas citações do mesmo fato em lugares diferentes valem as duas; a mesma citação repetida, não", async () => {
        const text = "A Rainha Ilde governa o vale. Muitos anos depois, Ilde ainda governa o vale."
        const book = await addMaterial(world.id, "Livro", text)
        const fact = (quote: string) => ({ kind: "npc", name: "Rainha Ilde", text: "Ilde governa o vale.", passage: "S1", quote })
        const filler = Array.from({ length: 79 }, (_, i) => ({ kind: "other", name: "", text: `Detalhe ${i}.`, passage: "S1", quote: "A Rainha Ilde governa o vale" }))
        ai.answers.read = (prompt) => ({ facts: prompt.includes("<ja_listados>") ? [fact("A Rainha Ilde governa o vale"), fact("Ilde ainda governa o vale")] : [fact("A Rainha Ilde governa o vale"), ...filler] })
        await run({ materials: [book] })
        expect(promptsOf("read")).toHaveLength(2)
        const rows = promptsOf("foundation")[0]!.split("\n").filter((row) => row.includes("Ilde governa o vale."))
        expect(rows).toHaveLength(2)
    })
})

describe("cobertura", () => {
    const TEXT = "A Rainha Ilde governa o vale. O Cofre de Âmbar fica na torre dela."
    const reading = { facts: [{ kind: "npc", name: "Rainha Ilde", text: "A Rainha Ilde governa o vale.", passage: "S1", quote: "A Rainha Ilde governa o vale" }, { kind: "item", name: "Cofre de Âmbar", text: "O Cofre de Âmbar fica na torre da rainha.", passage: "S1", quote: "O Cofre de Âmbar fica na torre dela" }] }
    const foundation = (minor: unknown[]) => (prompt: string) => ({ story: { synopsis: [] }, endings: [], cast: [{ is: null, kind: "npc", name: "Rainha Ilde", aliases: [], role: "Rainha", facts: [code(prompt, "governa o vale")] }], minor, contradictions: [] })
    const start = async (over: { minor?: boolean; cast?: (prompt: string) => unknown[]; freedom?: string; check?: (text: string) => boolean } = {}) => {
        const book = await addMaterial(world.id, "Livro", TEXT)
        ai.answers.read = () => reading
        ai.answers.foundation = (prompt) => foundation(over.minor ? [{ kind: "item", name: "Cofre de Âmbar", within: "Rainha Ilde", facts: [code(prompt, "fica na torre")] }] : [])(prompt)
        ai.answers.cast = (prompt) => ({ sheets: [{ code: code(prompt, "Rainha Ilde"), text: over.cast?.(prompt) ?? [part("Governa o vale.", [code(prompt, "governa o vale")])] }] })
        return { book, dto: await run({ materials: [book], freedom: over.freedom ?? "balanced" }) }
    }

    it("tesouro contado na ficha de outro não falta, e a ficha diz quem está nela", async () => {
        const { dto } = await start({ minor: true, cast: (prompt) => [part("Guarda o Cofre de Âmbar na torre.", [code(prompt, "fica na torre")])] })
        expect(promptsOf("cast")[0]).toContain("<incorporar>")
        expect(calls()).not.toContain("cover")
        expect(dto.items.find((item) => item.kind === "npc")!.holds).toEqual(["Cofre de Âmbar"])
        expect(dto.run!.missing).toEqual([])
    })

    it("dizer que incorporou não basta: sem o texto, é pedido de novo, e o que persiste aparece pelo nome com a página", async () => {
        const { dto } = await start({ minor: true })
        expect(promptsOf("cover")).toHaveLength(1)
        expect(dto.run!.missing).toMatchObject([{ kind: "item", name: "Cofre de Âmbar", segments: [{ text: "O Cofre de Âmbar fica na torre da rainha.", sources: [{ part: 1 }] }] }])
    })

    it("a complementação cria a ficha ou completa a de outro", async () => {
        ai.answers.cover = (prompt) => ({ into: [{ codes: ["U1"], to: code(prompt, "Rainha Ilde"), text: [part("Esconde o Cofre de Âmbar.", [code(prompt, "fica na torre")])] }] })
        const { dto } = await start()
        expect(dto.run!.missing).toEqual([])
        expect(dto.items.find((item) => item.kind === "npc")!.content.segments).toHaveLength(2)
        await structures().deleteMany({})
        await structureItems().deleteMany({})
        await structureStages().deleteMany({})
        ai.answers.cover = (prompt) => ({ sheets: [{ code: "U1", text: [part("Um cofre.", [code(prompt, "fica na torre")])] }] })
        const { dto: other } = await start()
        expect(names(other)).toEqual(["Rainha Ilde", "Cofre de Âmbar"])
    })

    it("no modo Fiel, o trecho que a fonte não sustenta não conta", async () => {
        const base = ai.answers.check!
        ai.answers.check = (prompt) => ({ supported: (base(prompt) as { supported: number[] }).supported.filter((n) => !prompt.includes(`${n} | `) || !new RegExp(`^${n} \\| [^|]* \\| .*Cofre`, "m").test(prompt)) })
        const { dto } = await start({ minor: true, freedom: "faithful", cast: (prompt) => [part("Governa o vale.", [code(prompt, "governa o vale")]), part("Perdeu o Cofre de Âmbar.", [code(prompt, "fica na torre")])] })
        expect(dto.items.find((item) => item.kind === "npc")!.content.segments).toHaveLength(1)
        // Nem o fato lido passou na conferência: fica à vista, mas não vira ficha sem apoio da fonte.
        expect(dto.run!.missing).toMatchObject([{ name: "Cofre de Âmbar", segments: [], unchecked: [{ text: "O Cofre de Âmbar fica na torre da rainha." }] }])
        await command({ type: "include", id: dto.run!.missing[0]!.id }, 409)
    })

    it("no modo Fiel, a ficha que ficou em branco não recebe fato que a fonte não sustenta", async () => {
        ai.answers.check = () => ({ supported: [] })
        const { dto } = await start({ freedom: "faithful", cast: () => [] })
        const texts = dto.items.flatMap((item) => item.content.segments.map((segment) => segment.text))
        expect(texts).toEqual([])
        expect(dto.run!.missing.map((row) => row.name).sort()).toEqual(["Cofre de Âmbar", "Rainha Ilde"])
        for (const row of dto.run!.missing) expect(row).toMatchObject({ segments: [], unchecked: [{}] })
    })

    it("código citado de passagem não conta como lugar", async () => {
        const { dto } = await start({ minor: true, cast: (prompt) => [part("Governa o vale com mão firme.", [code(prompt, "governa o vale"), code(prompt, "fica na torre")])] })
        expect(dto.run!.missing).toMatchObject([{ name: "Cofre de Âmbar" }])
    })

    it("o que só entrou no texto de um item bloqueado continua faltando", async () => {
        const { book, dto } = await start({ minor: true })
        const queen = dto.items.find((item) => item.kind === "npc")!
        await command({ type: "lock", id: queen.id, locked: true })
        ai.answers.cast = (prompt) => ({ sheets: [{ code: code(prompt, "Rainha Ilde"), text: [part("Guarda o Cofre de Âmbar.", [code(prompt, "fica na torre")])] }] })
        const again = await run({ materials: [book] })
        expect(again.items.find((item) => item.id === queen.id)!.content.segments).toEqual(queen.content.segments)
        expect(again.run!.missing).toMatchObject([{ name: "Cofre de Âmbar" }])
    })

    it("incluir cria a ficha na hora com o que foi lido, sem chamar a IA, e ela fica nas próximas rodadas", async () => {
        const { book, dto } = await start()
        ai.generate.mockClear()
        const after = await command({ type: "include", id: dto.run!.missing[0]!.id })
        expect(ai.generate).not.toHaveBeenCalled()
        expect(after.run!.missing).toEqual([])
        const vault = after.items.find((item) => item.kind === "item")!
        expect(vault.content).toMatchObject({ title: "Cofre de Âmbar", segments: [{ text: "O Cofre de Âmbar fica na torre da rainha.", origin: "material" }] })
        const again = await run({ materials: [book] })
        expect(again.items.find((item) => item.id === vault.id)!.content.title).toBe("Cofre de Âmbar")
        expect(again.run!.missing).toEqual([])
    })

    it("dispensar tira da lista de vez, e item recusado não volta a faltar", async () => {
        const { book, dto } = await start()
        expect((await command({ type: "dismiss", id: dto.run!.missing[0]!.id })).run!.missing).toEqual([])
        await command({ type: "reject", ids: [dto.items.find((item) => item.kind === "npc")!.id] })
        ai.answers.foundation = () => ({ story: { synopsis: [] }, endings: [], cast: [], contradictions: [] })
        expect((await run({ materials: [book] })).run!.missing).toEqual([])
        await command({ type: "include", id: "nada" }, 404)
    })

    it("material pequeno e já coberto não ganha pedido novo", async () => {
        ai.answers.cast = undefined
        await start({ minor: true, cast: (prompt) => [part("Guarda o Cofre de Âmbar.", [code(prompt, "fica na torre")])] })
        expect(calls()).toEqual(["read", "foundation", "cast", "outline", "milestones"])
    })
})

describe("divisão e resumo", () => {
    const rows = (count: number, size = 200) => Array.from({ length: count }, (_, i) => ({ code: `E${i + 1}`, kind: "event", name: "", text: "x".repeat(size), label: "Página 1" }))
    const budget = budgetFor({ provider: null, model: null, output: null, window: null })
    it("os grupos seguem a ordem e nenhum passa do espaço", () => {
        const groups = partition(rows(100), rowSize, 2000, 250)
        expect(groups.flat()).toEqual(rows(100))
        for (const group of groups) expect(sizeOf(group)).toBeLessThanOrEqual(2000)
    })
    it("o que cabe volta intacto; o resto vira linhas com todos os códigos, e o que a IA esquecer segue inteiro", async () => {
        const ask = vi.fn(async (part: readonly { code: string }[]) => [{ text: "Resumo.", codes: part.map((row) => row.code).filter((one) => one !== "E7") }])
        expect(await condense({ rows: rows(3), room: 5000, budget, width: 1, ask })).toEqual(rows(3))
        expect(ask).not.toHaveBeenCalled()
        const short = await condense({ rows: rows(100), room: 5000, budget, width: 1, ask })
        expect(sizeOf(short)).toBeLessThanOrEqual(5000)
        expect(new Set(short.flatMap((row) => row.code.split(" ")))).toEqual(new Set(rows(100).map((row) => row.code)))
        expect(short.find((row) => row.code === "E7")!.text).toBe("x".repeat(200))
        expect(await accounted(rows(2), [], 200, async () => [])).toEqual(rows(2))
    })
    it("resumo que não encolhe para com um motivo, em vez de cortar", async () => {
        await expect(condense({ rows: rows(100), room: 5000, budget, width: 1, ask: async (part) => part.map((row) => ({ text: "y".repeat(200), codes: [row.code] })) })).rejects.toMatchObject({ code: "size", final: true })
    })
    it("cobertura: o nome num resumo longo conta; o código sozinho num resumo longo, não", () => {
        const entities = entitiesOf([{ code: "E1", kind: "npc", name: "O Bardo" }, { code: "E2", kind: "npc", name: "Bruxa" }], [])
        const codes = Array.from({ length: 12 }, (_, i) => `E${i + 1}`)
        const placed = [{ id: "x", names: ["Vila"], sheet: true, cited: [{ codes, text: "Na vila mora o Bardo." }], loose: "" }]
        expect(coverageOf(entities, placed, new Set()).missing.map((row) => row.name)).toEqual(["Bruxa"])
    })
})
