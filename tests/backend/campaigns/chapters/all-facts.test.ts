import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChapterDto, ChapterEstimateDto, ChaptersDto } from "@/features/campaigns/chapters/dto"
import { chapterParts, chapterPreps } from "@/features/campaigns/models/chapters"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { structureStages } from "@/features/campaigns/models/structure"
import { chaptersRoute } from "@/features/campaigns/server/chapters/route"
import { freeze, thaw } from "@/features/campaigns/server/chapters/frozen"
import { holdChapterWorker } from "@/features/campaigns/server/chapters/wake"
import { sweepChapters } from "@/features/campaigns/server/chapters/worker"
import { add, P, plan, update } from "../plan/build"
import { bigBook, codesIn, factLines, reader } from "../structure/big"
import { addMaterial, part } from "../structure/mocks"
import { addEntry, caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { ai, block, calls, promptsOf, resetChapters, story } from "./mocks"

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
    resetChapters()
    ai.answers = { ...ai.answers, read: reader.read! }
    holdChapterWorker(true)
    await Promise.all([chapterPreps().deleteMany({}), chapterParts().deleteMany({}), structureStages().deleteMany({}), CampaignPlans.deleteMany({})])
})

const api = caller("chapters", chaptersRoute as unknown as Handler)
const CRYPT = P("A cripta")
const load = () => read(api(CRYPT)) as Promise<ChapterDto>
const body = (materialId: string | null, revision = 0, over: Record<string, unknown> = {}) => ({ chapters: [{ id: CRYPT, revision, scopes: materialId ? [{ materialId, from: 1, to: 1 }] : null }], minutes: 120, pace: "normal", freedom: "balanced", guidance: "", ...over })
const work = async () => {
    await chapterPreps().updateMany({}, { $set: { next: 0 } })
    await sweepChapters({ schedule: false })
}
const run = async (materialId: string | null, over: Record<string, unknown> = {}) => {
    const revision = ((await read(api(""))) as ChaptersDto).runs[0]?.revision ?? 0
    await read(api("start", "POST", body(materialId, revision, over)), 202)
    await work()
    return load()
}
const seed = (...commands: Parameters<typeof plan>) => CampaignPlans.create({ campaignId: world.id, ...plan(add("Chegada", "chapter", null, { summary: "A estrada até a vila." }), add("A cripta", "chapter", null, { summary: "O túmulo do duque." }), add("A guerra", "chapter"), ...commands), revision: 1, editedAt: new Date(), updatedBy: U.gm })
const limits = async () => {
    const { total } = (await chapterPreps().findOne({ _id: CRYPT }))!.budget!
    for (const [call] of ai.generate.mock.calls) expect(call.instructions.length + call.prompt.length).toBeLessThanOrEqual(total)
}
const FACTS = 600

describe("um trecho que não cabe num pedido", () => {
    it("todo fato do trecho chega a um pedido de escrita ou de resumo, nenhum pedido passa do tamanho e nada é dado como cortado", async () => {
        await seed()
        const text = bigBook(1, FACTS, 60)
        expect(text.length).toBeGreaterThan(90_000)
        const dto = await run(await addMaterial(world.id, "Livro", text))
        expect(dto).toMatchObject({ run: { state: "ready" }, trimmed: 0 })
        const seen = new Set([...promptsOf("condense"), ...promptsOf("situations")].flatMap(codesIn))
        expect(Array.from({ length: FACTS }, (_, i) => `E${i + 1}`).filter((code) => !seen.has(code))).toEqual([])
        // O pedido principal leva todos, ainda que resumidos.
        const asked = new Set(codesIn(promptsOf("situations")[0]!))
        expect(Array.from({ length: FACTS }, (_, i) => `E${i + 1}`).filter((code) => !asked.has(code))).toEqual([])
        await limits()
    })

    it("a falha depois dos resumos não os paga de novo", async () => {
        await seed()
        const book = await addMaterial(world.id, "Livro", bigBook(1, FACTS, 60))
        let failed = false
        ai.before = (stage) => {
            if (stage !== "situations" || failed) return
            failed = true
            throw new Error("fora do ar")
        }
        expect((await run(book)).run.state).toBe("running")
        await work()
        expect((await load()).run.state).toBe("ready")
        const all = ai.generate.mock.calls.map(([call]) => call.instructions + call.prompt)
        expect(all.length - new Set(all).size).toBe(1)
    })

    it("a estimativa conta os pedidos a mais, e um trecho pequeno continua com os de sempre", async () => {
        await seed()
        const [big, small] = [await addMaterial(world.id, "Livro", bigBook(1, FACTS, 60)), await addMaterial(world.id, "Conto", "A cripta tem uma porta selada.")]
        const estimate = async (id: string) => ((await read(api("estimate", "POST", body(id)))) as ChapterEstimateDto).calls
        const [many, few] = [await estimate(big), await estimate(small)]
        await run(big)
        // Lido o trecho, sobram os pedidos de sempre e os resumos, que agora saem do tamanho real.
        const after = await estimate(big)
        expect(after).toBeLessThan(many)
        expect(after).toBeGreaterThan(few)
        expect(Math.abs(after - 7 - promptsOf("condense").length)).toBeLessThanOrEqual(1)
        ai.generate.mockClear()
        ai.answers = { ...ai.answers, read: story.read! }
        // As respostas iguais às do livro grande já estariam pagas.
        await structureStages().deleteMany({})
        await run(small)
        expect(calls()).toEqual(["read", "situations", "cast", "routes", "minutes", "names"])
    })
})

describe("refazer uma parte", () => {
    const redo = async (dto: ChapterDto, id: string) => {
        await read(api(`${CRYPT}/parts/${id}/redo`, "POST", { guidance: "" }, { rev: dto.run.revision }))
        await work()
        return load()
    }

    it("leva inteiros os fatos de onde o texto saiu, mesmo que não digam o nome dela", async () => {
        const base = story.situations!
        ai.answers.situations = (prompt) => {
            const answer = base(prompt) as { situations: { title: string; text: unknown }[] }
            const last = codesIn(prompt).at(-1)!
            return { ...answer, situations: answer.situations.map((row) => (row.title === "O guardião" ? { ...row, text: [part("Um cavaleiro sem nome vigia.", [last])] } : row)) }
        }
        await seed()
        const dto = await run(await addMaterial(world.id, "Livro", bigBook(1, FACTS, 60)))
        const target = dto.parts.find((row) => row.content.title === "O guardião")!
        ai.answers.redo = () => ({ title: "O guardião", text: [part("Agora é um fantasma.", [], true)], ways: [] })
        await redo(dto, target.id)
        const [prompt] = promptsOf("redo")
        expect(factLines(prompt!).find((row) => row.code === `E${FACTS}`)?.text).toContain(`Caso 0${FACTS}`)
        // O resto do trecho vai junto, ainda que resumido.
        const seen = new Set(codesIn(prompt!))
        expect(Array.from({ length: FACTS }, (_, i) => `E${i + 1}`).filter((code) => !seen.has(code))).toEqual([])
        await limits()
    })

    it("o texto que passa do espaço da parte continua em outras", async () => {
        await seed()
        const dto = await run(null)
        const target = dto.parts.find((row) => row.content.title === "O guardião")!
        ai.answers.redo = () => ({ title: "O guardião", text: Array.from({ length: 5 }, (_, i) => part(`Trecho novo ${i}. ${"O fantasma volta. ".repeat(140)}`, [], true)), ways: [] })
        const after = await redo(dto, target.id)
        const texts = after.parts.flatMap((row) => row.content.segments.map((segment) => segment.text)).join("\n")
        for (let i = 0; i < 5; i++) expect(texts).toContain(`Trecho novo ${i}.`)
        expect(after.parts.length).toBeGreaterThan(dto.parts.length)
        expect(after.parts.find((row) => row.id === target.id)!.content.segments[0]!.text).toContain("Trecho novo 0.")
    })
})

describe("o contexto da campanha", () => {
    it("vai inteiro, resumido quando não cabe, sem misturar o que o grupo sabe com o que só o mestre sabe", async () => {
        const long = (mark: string, i: number) => Array.from({ length: 90 }, (_, n) => `${mark} ${i}-${n} aconteceu na cripta e mudou o rumo da história do duque.`).join(" ")
        const links: string[] = []
        for (let i = 0; i < 12; i++) links.push((await addEntry({ kind: "event", title: `Noite aberta ${i}`, body: long("ABERTO", i), happened: true, visibility: { mode: "party", memberIds: [] } })).id)
        for (let i = 0; i < 6; i++) links.push((await addEntry({ kind: "event", title: `Noite oculta ${i}`, body: long("OCULTO", i), happened: true })).id)
        await seed()
        expect((await run(null)).run.state).toBe("ready")
        const { context } = (await chapterPreps().findOne({ _id: CRYPT }))!
        // O que fica guardado é o texto inteiro.
        expect(context!.happened).toContain("ABERTO 11-89")
        expect(context!.happened).toContain("OCULTO 5-89")
        const told = promptsOf("condense").join("\n")
        for (const mark of ["ABERTO 0-0 ", "ABERTO 11-89 ", "OCULTO 0-0 ", "OCULTO 5-89 "]) expect(told).toContain(mark)
        await limits()
    })

    it("o registro citado que tem ficha longa chega inteiro ao pedido", async () => {
        const mira = await addEntry({ title: "Mira", body: `${"Guia da região. ".repeat(60)}Ela guarda a chave do fim.` })
        await seed(update("A cripta", { involved: [mira.id] }))
        await run(null)
        expect(block(promptsOf("situations")[0]!, "fichas_da_campanha")).toContain("a chave do fim")
    })

    it("maior do que um documento do banco, é guardado em pedaços e volta igual", async () => {
        const owner = { _id: CRYPT, campaignId: world.id, batch: "b", round: 1 }
        const value = { text: "ação 😀 ".repeat(900_000) }
        expect(await freeze(owner, { text: "pequeno" })).toBe(false)
        expect(await thaw(owner)).toBeNull()
        expect(await freeze(owner, value)).toBe(true)
        expect(await thaw(owner)).toEqual(value)
        // Outra rodada não lê o contexto desta.
        expect(await thaw({ ...owner, round: 2 })).toBeNull()
        // Um pedaço que se perdeu não vira meio contexto.
        await structureStages().deleteOne({ _id: `${world.id}:context:${CRYPT}:b:1:1` })
        expect(await thaw(owner)).toBeNull()
    })
})

describe("listas e textos longos", () => {
    it("resposta cortada: as situações são pedidas em partes, e nada falta", async () => {
        await seed()
        ai.finish = (stage, prompt) => (stage === "situations" && !prompt.includes("Este pedido traz só uma parte") ? "length" : undefined)
        const base = story.situations!
        ai.answers.situations = (prompt) => {
            const answer = base(prompt) as Record<string, unknown[]>
            const only = /preencha ([^.]*) e deixe/.exec(prompt)?.[1]?.split(", ") ?? Object.keys(answer)
            return Object.fromEntries(Object.entries(answer).map(([key, rows]) => [key, only.includes(key) ? rows : []]))
        }
        const dto = await run(null)
        expect(dto.run.state).toBe("ready")
        const titles = dto.parts.map((row) => row.content.title)
        for (const title of ["A porta selada", "O guardião", "O túmulo", "Quem traiu o duque", "Mira", "Entrar", "Os guardas"]) expect(titles.filter((one) => one === title)).toHaveLength(1)
    })

    it("elenco no máximo do pedido é continuado, e o texto que passa de um bloco segue no próximo", async () => {
        const base = story.situations!
        const people = Array.from({ length: 34 }, (_, i) => ({ is: null, kind: "npc", name: `Vigia ${i}`, aliases: [], role: "Guarda", facts: [] }))
        ai.answers.situations = (prompt) => {
            const done = prompt.includes("Vigia 0")
            const answer = base(prompt) as Record<string, unknown[]>
            if (done) return { opening: [], goals: [], conflicts: [], situations: [], revelations: [], cast: people.slice(30) }
            return { ...answer, opening: Array.from({ length: 5 }, (_, i) => part(`Abertura ${i}. ${"Muita coisa acontece. ".repeat(120)}`, [], true)), cast: people.slice(0, 30) }
        }
        await seed()
        const dto = await run(null)
        const names = new Set(dto.parts.map((row) => row.content.title))
        expect(people.filter((row) => !names.has(row.name))).toEqual([])
        const opening = dto.parts.filter((row) => row.section === "opening").flatMap((row) => row.content.segments.map((segment) => segment.text)).join("\n")
        for (let i = 0; i < 5; i++) expect(opening).toContain(`Abertura ${i}.`)
    })
})
