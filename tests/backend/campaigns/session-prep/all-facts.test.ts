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
const settle = async () => {
    for (let i = 0; i < 6 && (await sessionPreps().countDocuments({ state: "running" })); i++) {
        await sessionPreps().updateMany({}, { $set: { next: 0 } })
        await sweepPreps({ schedule: false })
    }
}
const run = async (materialId: string | null, over: Record<string, unknown> = {}) => {
    const { sessions } = (await read(api(""))) as SessionPrepsDto
    await read(api("start", "POST", body(materialId, sessions.find((row) => row.id === ONE)!.run?.revision ?? 0, over)), 202)
    await settle()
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

describe("refazer um trecho", () => {
    const rewrite = async (dto: SessionPrepDto, id: string, mode = "redo") => {
        await read(api(`${ONE}/rewrite`, "POST", { mode, target: { type: "block", id }, guidance: "" }, { rev: dto.run!.revision }))
        await settle()
        return load()
    }
    const command = async (row: SessionPrepDto["blocks"][number], body: unknown) => (await read(api(`${ONE}/blocks/${row.id}`, "POST", body, { rev: row.revision }))) as SessionPrepDto
    const long = (mark: string, count = 4) => Array.from({ length: count }, (_, i) => part(`${mark} ${i}. ${"A cena continua. ".repeat(160)}`, [], true))
    const textOf = (row: SessionPrepDto["blocks"][number]) => ("text" in row.content ? row.content.text : "")
    const notes = (dto: SessionPrepDto) => dto.blocks.find((row) => row.content.kind === "development")!

    it("leva inteiro o fato de onde o texto saiu, mesmo que não diga o nome do trecho", async () => {
        const base = story.scene!
        ai.answers = { ...ai.answers, read: reader.read!, scene: (prompt) => ({ ...(base(prompt, "") as object), development: [part("O segredo aparece.", [factLines(prompt).findLast((row) => /^E\d+$/.test(row.code))!.code])] }) }
        const outline = story.outline!
        ai.answers.outline = (prompt) => {
            const answer = outline(prompt, "") as { scenes: object[] }
            return { ...answer, scenes: answer.scenes.map((scene) => ({ ...scene, summary: [part("O que está em jogo.", [`E${FACTS}`])] })) }
        }
        await seed()
        const dto = await run(await addMaterial(world.id, "Livro", bigBook(1, FACTS, 60)))
        await rewrite(dto, notes(dto).id)
        const [prompt] = promptsOf("rewrite")
        expect(factLines(prompt!).find((row) => row.code === `E${FACTS}`)?.text).toContain(`Caso 0${FACTS}`)
        await limits()
    })

    it("o que passa do espaço do trecho continua logo depois dele", async () => {
        await seed()
        const dto = await run(null)
        const target = notes(dto)
        ai.answers.rewrite = () => ({ title: "", text: long("Novo") })
        const after = await rewrite(dto, target.id)
        const here = after.blocks.filter((row) => row.sceneId === target.sceneId).sort((a, b) => a.order - b.order)
        const at = here.findIndex((row) => row.id === target.id)
        expect(here.length).toBeGreaterThan(dto.blocks.filter((row) => row.sceneId === target.sceneId).length)
        expect(textOf(here[at]!)).toContain("Novo 0.")
        expect(textOf(here[at + 1]!)).toMatch(/Novo \d\./)
        const texts = here.map(textOf).join("\n")
        for (let i = 0; i < 4; i++) expect(texts).toContain(`Novo ${i}.`)
    })

    it("no texto do mestre, a versão inteira espera a decisão dele, e usar traz tudo", async () => {
        await seed()
        const dto = await run(null)
        const target = notes(dto)
        const edited = await command(target, { type: "edit", content: { ...target.content, text: "Escrito pelo mestre." } })
        ai.answers.rewrite = () => ({ title: "", text: long("Novo") })
        const after = await rewrite(edited, target.id)
        const row = after.blocks.find((one) => one.id === target.id)!
        expect(textOf(row)).toBe("Escrito pelo mestre.")
        expect(after.blocks).toHaveLength(dto.blocks.length)
        expect(row.suggestion!.more!.length).toBeGreaterThan(0)
        const used = await command(row, { type: "suggestion", use: true })
        const texts = used.blocks.map(textOf).join("\n")
        for (let i = 0; i < 4; i++) expect(texts).toContain(`Novo ${i}.`)
        expect(used.blocks).toHaveLength(dto.blocks.length + row.suggestion!.more!.length)
    })

    it("aprofundar um trecho quase cheio mantém o que já estava escrito", async () => {
        const base = story.scene!
        ai.answers.scene = (prompt) => ({ ...(base(prompt, "") as object), development: long("Antigo", 2) })
        await seed()
        const dto = await run(null)
        ai.answers.rewrite = () => ({ title: "", text: long("Novo", 1) })
        const after = await rewrite(dto, notes(dto).id, "deepen")
        const texts = after.blocks.map(textOf).join("\n")
        for (const mark of ["Antigo 0.", "Antigo 1.", "Novo 0."]) expect(texts).toContain(mark)
    })
})

describe("resposta cortada", () => {
    const only = (prompt: string) => /preencha ([^.]*) e deixe/.exec(prompt)?.[1]?.split(", ") ?? []
    it("a lista de cenas, cada cena e o fechamento são pedidos em partes, sem perder nem repetir trecho", async () => {
        const [scene, outline, frame] = [story.scene!, story.outline!, story.frame!]
        const pick = (answer: unknown, prompt: string) => (only(prompt).length ? Object.fromEntries(Object.entries(answer as object).filter(([key]) => only(prompt).includes(key))) : answer)
        await seed()
        ai.answers = { ...ai.answers, outline: (prompt) => pick(outline(prompt, ""), prompt), scene: (prompt) => pick(scene(prompt, ""), prompt), frame: (prompt) => pick(frame(prompt, ""), prompt) }
        // Nem metade dos campos cabe numa resposta.
        ai.finish = (stage, prompt) => (["outline", "scene", "frame"].includes(stage) && only(prompt).length !== 1 ? "length" : undefined)
        const dto = await run(null)
        expect(dto.run?.state).toBe("ready")
        expect(dto.scenes.map((row) => row.title)).toEqual(["chegada", "encontro", "desvio"].map((name) => expect.stringContaining(name)))
        const count = (kind: string) => dto.blocks.filter((row) => row.content.kind === kind).length
        // O mesmo que uma resposta só traria: nada a menos, nada repetido.
        expect(Object.fromEntries(["aloud", "development", "npc", "clue", "encounter", "reward", "pace", "alternative", "resume", "opening", "ending", "hook"].map((kind) => [kind, count(kind)]))).toEqual({ aloud: 3, development: 3, npc: 1, clue: 1, encounter: 1, reward: 1, pace: 3, alternative: 3, resume: 1, opening: 1, ending: 1, hook: 1 })
    })

    it("um campo só que não cabe divide os fatos da cena", async () => {
        const base = story.scene!
        ai.answers = {
            ...ai.answers,
            read: reader.read!,
            scene: (prompt) => {
                const rows = factLines(prompt)
                const all = { ...(base(prompt, "") as object), development: rows.map((row) => part(row.text, [row.code])) }
                return only(prompt).length ? Object.fromEntries(Object.entries(all).filter(([key]) => only(prompt).includes(key))) : all
            },
            outline: (prompt) => {
                const answer = story.outline!(prompt, "") as { scenes: object[] }
                return { ...answer, scenes: answer.scenes.map((scene) => ({ ...scene, summary: [part("Tudo.", codesIn(prompt))] })) }
            },
        }
        ai.finish = (stage, prompt) => (stage === "scene" && (only(prompt).length !== 1 || (only(prompt)[0] === "development" && factLines(prompt).length > 10)) ? "length" : undefined)
        await seed()
        const dto = await run(await addMaterial(world.id, "Livro", bigBook(1, 30, 60)))
        expect(dto.run?.state).toBe("ready")
        for (const scene of dto.scenes) {
            const texts = dto.blocks.filter((row) => row.sceneId === scene.id).map((row) => ("text" in row.content ? row.content.text : "")).join("\n")
            expect(new Set([...texts.matchAll(/Caso (\d{4})/g)].map((found) => found[1])).size).toBe(30)
        }
    })

    /** A lista de encontros não cabe nem sozinha: responde o que o pedido permite, a partir do que ele diz que já veio. */
    const small = (fits: (max: { items: number; rows: number | null }) => boolean) => {
        const base = story.scene!
        const all = ["Emboscada", "Duelo"].map((name) => ({ is: null, name, type: "combat", objective: part(`${name} na cripta.`, [], true), participants: Array.from({ length: 5 }, (_, i) => ({ who: `${name} guarda ${i}`, count: 1, role: "Vigia" })), checks: Array.from({ length: 5 }, (_, i) => part(`${name} teste ${i}.`, [], true)) }))
        const sizeIn = (prompt: string) => {
            const rows = /no máximo (\d+) entradas? em cada lista/.exec(prompt)?.[1]
            const items = /Traga no máximo (\d+) ite/.exec(prompt)?.[1]
            return { items: rows ? 1 : Number(items ?? 99), rows: rows ? Number(rows) : null }
        }
        const encounters = (prompt: string) => {
            const { items, rows } = sizeIn(prompt)
            const done = block(prompt, "ja_escritos") ?? ""
            const open = block(prompt, "incompleto") ?? ""
            if (rows === null) return all.filter((row) => !done.includes(`encounters: ${row.name}`)).slice(0, items)
            const left = <T,>(list: T[], label: (row: T) => string) => list.filter((row) => !open.includes(label(row))).slice(0, rows)
            const now = all.find((row) => open.startsWith(row.name))
            const more = now && { ...now, objective: null, participants: left(now.participants, (row) => row.who), checks: left(now.checks, (row) => row.text) }
            if (more && (more.participants.length || more.checks.length)) return [more]
            const next = all.find((row) => !done.includes(`encounters: ${row.name}`))
            return next ? [{ ...next, participants: next.participants.slice(0, rows), checks: next.checks.slice(0, rows) }] : []
        }
        ai.answers = {
            ...ai.answers,
            scene: (prompt) => {
                const answer = { ...(base(prompt, "") as object), encounters: encounters(prompt) }
                return only(prompt).length ? Object.fromEntries(Object.entries(answer).filter(([key]) => only(prompt).includes(key))) : answer
            },
        }
        ai.finish = (stage, prompt) => (stage === "scene" && (only(prompt).length !== 1 || (only(prompt)[0] === "encounters" && !fits(sizeIn(prompt)))) ? "length" : undefined)
    }
    const expectWhole = (dto: Awaited<ReturnType<typeof run>>) => {
        expect(dto.run?.state).toBe("ready")
        for (const scene of dto.scenes) {
            const rows = dto.blocks.flatMap((row) => (row.sceneId === scene.id && row.content.kind === "encounter" ? [row.content] : []))
            expect(rows.map((row) => row.title)).toEqual(["Emboscada", "Duelo"])
            for (const row of rows) {
                expect(row.participants.map((one) => one.name)).toEqual(Array.from({ length: 5 }, (_, i) => `${row.title} guarda ${i}`))
                for (let i = 0; i < 5; i++) expect(row.checks.map((one) => one.text).join("\n").split(`${row.title} teste ${i}.`)).toHaveLength(2)
                expect(row.objective).toContain("na cripta")
            }
        }
    }

    it("sem fatos para dividir, a lista de um campo só vem item por item", async () => {
        await seed()
        small(({ items }) => items === 1)
        expectWhole(await run(null))
    })

    it("e, se nem um item cabe, ele vem em pedaços; a retomada não paga de novo o que já veio nem o que já se sabe que não cabe", async () => {
        await seed()
        small(({ rows }) => rows === 1)
        let pieces = 0
        ai.before = (stage) => {
            if (stage === "scene" && promptsOf("scene").at(-1)?.includes("<incompleto>") && ++pieces === 4) throw new Error("fora do ar")
        }
        await read(api("start", "POST", body(null)), 202)
        await sweepPreps({ schedule: false })
        expect((await load()).run?.state).toBe("running")
        await settle()
        expectWhole(await load())
        const all = ai.generate.mock.calls.map(([call]) => call.instructions + call.prompt)
        // Só o pedido que falhou se repete.
        expect(all.length - new Set(all).size).toBe(1)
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
