import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { Characters } from "@/features/campaigns/models/preparation"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { holdPrepWorker } from "@/features/campaigns/server/session-prep/wake"
import { sweepPreps } from "@/features/campaigns/server/session-prep/worker"
import type { PrepEstimateDto, SessionPrepDto, SessionPrepsDto } from "@/features/campaigns/session-prep/dto"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { add, P, plan } from "../plan/build"
import { bigBook, codesIn, factLines, reader } from "../structure/big"
import { addMaterial } from "../structure/mocks"
import { addEntry, caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { ai, block, part, promptsOf, resetPreps, story } from "./mocks"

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
    resetPreps()
    holdPrepWorker(true)
    await Promise.all([sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), structureStages().deleteMany({}), CampaignPlans.deleteMany({}), Characters.deleteMany({})])
})

const api = caller("session-prep", sessionPrepRoute as unknown as Handler)
const ONE = P("Noite 1")
const load = () => read(api(ONE)) as Promise<SessionPrepDto>
const body = (materialId: string | null, revision = 0, over: Record<string, unknown> = {}) => ({ sessions: [{ id: ONE, revision, scopes: materialId ? [{ materialId, from: 1, to: 1 }] : null }], minutes: 120, pace: "normal", freedom: "balanced", guidance: "", houseRules: "", ...over })
const run = async (materialId: string | null, over: Record<string, unknown> = {}) => {
    const { sessions } = (await read(api(""))) as SessionPrepsDto
    await read(api("start", "POST", body(materialId, sessions.find((row) => row.id === ONE)!.run?.revision ?? 0, over)), 202)
    for (let i = 0; i < 6 && (await sessionPreps().countDocuments({ state: "running" })); i++) {
        await sessionPreps().updateMany({}, { $set: { next: 0 } })
        await sweepPreps({ schedule: false })
    }
    return load()
}
const seed = () => CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter", null, { summary: "O túmulo do duque." }), add("Noite 1", "session", "A cripta", { summary: "Resumo da Noite 1." })), revision: 1, editedAt: new Date(), updatedBy: U.gm })
const limits = async () => {
    const { total } = (await sessionPreps().findOne({ _id: ONE }))!.budget!
    for (const [call] of ai.generate.mock.calls) expect(call.instructions.length + call.prompt.length).toBeLessThanOrEqual(total)
}
const FACTS = 600

describe("um trecho que não cabe num pedido", () => {
    it("todo fato chega às cenas, inteiro ou resumido, e a cena recebe todos os que citou", async () => {
        const base = story.outline!
        // Cada cena cita um terço do livro: mais do que cabe no pedido dela.
        ai.answers = {
            ...ai.answers,
            read: reader.read!,
            outline: (prompt) => {
                const answer = base(prompt, "") as { scenes: { summary: unknown[] }[] }
                const codes = [...new Set(codesIn(prompt))]
                return { ...answer, scenes: answer.scenes.map((scene, i) => ({ ...scene, summary: [part("O que está em jogo.", codes.filter((_, n) => n % 3 === i))] })) }
            },
        }
        await seed()
        const book = await addMaterial(world.id, "Livro", bigBook(1, FACTS, 60))
        const estimate = async () => ((await read(api("estimate", "POST", body(book)))) as PrepEstimateDto).calls
        const before = await estimate()
        const dto = await run(book)
        expect(dto.run?.state).toBe("ready")
        expect(dto.trimmed).toBe(0)
        const asked = new Set(codesIn(promptsOf("outline")[0]!))
        const cited = promptsOf("scene").map((prompt) => new Set(codesIn(prompt)))
        expect(cited).toHaveLength(3)
        const all = Array.from({ length: FACTS }, (_, i) => `E${i + 1}`)
        expect(all.filter((code) => !asked.has(code))).toEqual([])
        expect(all.filter((code) => !cited.some((codes) => codes.has(code)))).toEqual([])
        await limits()
        expect(await estimate()).toBeLessThan(before)
    })

    it("as últimas cenas de um roteiro longo chegam a quem escreve o começo e o fim", async () => {
        const base = story.scene!
        ai.answers.scene = (prompt) => ({ ...(base(prompt, "") as object), development: Array.from({ length: 4 }, (_, i) => part(`Trecho ${i} de ${block(prompt, "cena_pedida").split(" | ")[1]}. ${"A cena continua. ".repeat(160)}`, [], true)) })
        await seed()
        const dto = await run(null)
        const texts = dto.blocks.map((row) => ("text" in row.content ? row.content.text : "")).join("\n")
        for (const scene of dto.scenes) for (let i = 0; i < 4; i++) expect(texts).toContain(`Trecho ${i} de ${scene.title}`)
        const seen = [...promptsOf("condense"), ...promptsOf("frame")].join("\n")
        for (const scene of dto.scenes) for (let i = 0; i < 4; i++) expect(seen).toContain(`Trecho ${i} de ${scene.title}`)
        await limits()
    })
})

describe("sigilo", () => {
    const long = (mark: string, i: number) => Array.from({ length: 90 }, (_, n) => `${mark} ${i}-${n} aconteceu na cripta e mudou o rumo da história do duque.`).join(" ")
    it("o que só o mestre sabe é resumido em pedidos separados e nunca chega à recapitulação", async () => {
        for (let i = 0; i < 12; i++) await addEntry({ kind: "event", title: `Noite aberta ${i}`, body: long("ABERTO", i), happened: true, visibility: { mode: "party", memberIds: [] } })
        for (let i = 0; i < 6; i++) await addEntry({ kind: "event", title: `Noite oculta ${i}`, body: long("OCULTO", i), happened: true })
        ai.answers.condense = (prompt) => ({ lines: [{ text: prompt.includes("OCULTO") ? "Resumo OCULTO." : "Resumo ABERTO.", codes: factLines(prompt).flatMap((row) => row.code.split(" ")) }] })
        await seed()
        expect((await run(null, { freedom: "faithful" })).run?.state).toBe("ready")
        const asked = promptsOf("condense")
        expect(asked.some((prompt) => prompt.includes("ABERTO 11-89 "))).toBe(true)
        expect(asked.some((prompt) => prompt.includes("OCULTO 5-89 "))).toBe(true)
        expect(asked.filter((prompt) => prompt.includes("OCULTO") && prompt.includes("ABERTO"))).toEqual([])
        const recaps = promptsOf("recap")
        expect(recaps.length).toBeGreaterThan(0)
        for (const prompt of recaps) expect(prompt).not.toMatch(/OCULTO|oculta/)
        await limits()
    })
})

describe("listas e textos longos", () => {
    it("um bloco com mais do que aceita continua em outro, com tudo o que a IA escreveu", async () => {
        const base = story.scene!
        const line = (value: string) => part(value, [], true)
        ai.answers.scene = (prompt) => {
            const answer = base(prompt, "") as { encounters: { participants: unknown[]; checks: unknown[] }[]; rewards: { items: unknown[] }[] }
            for (const row of answer.encounters) Object.assign(row, { participants: Array.from({ length: 27 }, (_, i) => ({ who: `Guarda ${i}`, count: 1, role: "Vigia" })), checks: Array.from({ length: 27 }, (_, i) => line(`Teste ${i} CD 13.`)) })
            for (const row of answer.rewards) row.items = Array.from({ length: 33 }, (_, i) => ({ who: `Joia ${i}`, count: 1 }))
            return answer
        }
        await seed()
        const dto = await run(null)
        const of = <K extends string>(kind: K) => dto.blocks.flatMap((row) => (row.content.kind === kind ? [row.content] : [])) as Extract<SessionPrepDto["blocks"][number]["content"], { kind: K }>[]
        expect(of("encounter").flatMap((row) => row.participants.map((one) => one.name))).toEqual(Array.from({ length: 27 }, (_, i) => `Guarda ${i}`))
        expect(of("encounter").flatMap((row) => row.checks)).toHaveLength(27)
        expect(of("reward").flatMap((row) => row.items)).toHaveLength(33)
        // Preparar de novo reconhece as continuações: nada se repete.
        const again = await run(null)
        expect(again.blocks).toHaveLength(dto.blocks.length)
    })

    it("a sessão continua aceitando um bloco escrito pelo mestre no meio", async () => {
        await seed()
        await read(api(`${ONE}/blocks`, "POST", { id: randomUUID(), sceneId: null, index: null, content: { ...emptyBlock("hook"), text: "Do mestre." } }))
        expect((await run(null)).blocks.some((row) => "text" in row.content && row.content.text === "Do mestre.")).toBe(true)
    })
})
