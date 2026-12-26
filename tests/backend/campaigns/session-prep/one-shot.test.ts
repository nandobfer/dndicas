import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { EMPTY_DEFAULTS, type CampaignDefaults } from "@/features/campaigns/format/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { parts, versions } from "@/features/campaigns/models/materials"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { holdPrepWorker } from "@/features/campaigns/server/session-prep/wake"
import { sweepPreps } from "@/features/campaigns/server/session-prep/worker"
import { budgetFor } from "@/features/campaigns/server/structure/capacity"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import { acceptSuggestion, rewriteBlock, settledPlace } from "@/features/campaigns/session-prep/merge"
import { joinOutline, type OutlinedScene } from "@/features/campaigns/session-prep/scenes"
import type { BlockDraft, PrepBlock } from "@/features/campaigns/session-prep/types"
import { add, P, plan } from "../plan/build"
import { addMaterial } from "../structure/mocks"
import { caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { agent, ai, block, calls, part, promptsOf, resetPreps, story } from "./mocks"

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
    await Promise.all([sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), structureStages().deleteMany({}), AuditLog.deleteMany({}), CampaignPlans.deleteMany({})])
})

const api = caller("session-prep", sessionPrepRoute as unknown as Handler)
const [ONE, TWO] = ["Noite 1", "Noite 2"].map(P) as [string, string]
const load = (id = ONE) => read(api(id)) as Promise<SessionPrepDto>
const seed = (names = ["Noite 1", "Noite 2"], ...commands: PlanCommand[]) =>
    CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter", null, { summary: "O túmulo do duque." }), ...names.map((name) => add(name, "session", "A cripta", { summary: `Resumo da ${name}.` })), ...commands), revision: 1, editedAt: new Date(), updatedBy: U.gm })
const format = (defaults: Partial<CampaignDefaults>, kind = "one_shot") => CampaignModel.updateOne({ _id: world.id }, { $set: { format: kind, defaults: { ...EMPTY_DEFAULTS, ...defaults } } })
const work = async () => {
    for (let i = 0; i < 12 && (await sessionPreps().countDocuments({ state: "running" })); i++) {
        await sessionPreps().updateMany({}, { $set: { next: 0 } })
        await sweepPreps({ schedule: false })
    }
}
const run = async (id: string, minutes: number | null = 120, freedom = "balanced") => {
    ai.generate.mockClear()
    await read(api("start", "POST", { sessions: [{ id, revision: 0, scopes: null }], minutes, pace: "normal", freedom, guidance: "", houseRules: "" }), 202)
    await work()
    return load(id)
}
const asked = (mark: string) => ai.generate.mock.calls.map(([call]) => call).find((call) => call.instructions.includes(mark))!
const OUTLINE = "Monte a lista de cenas"
const FRAME = "já estão prontas"

describe("o roteiro da one-shot", () => {
    it("a primeira de duas sessões pausa e puxa a próxima; a última encerra com os três desfechos", async () => {
        await seed()
        await format({ sessions: 2, minutes: 120 })
        const first = await run(ONE)
        expect(first.place).toEqual({ at: 1, of: 2, last: false })
        expect(block(asked(OUTLINE).prompt, "mesa")).toContain("sessão 1 de 2")
        expect(block(asked(OUTLINE).prompt, "mesa")).toContain("de folga")
        expect(asked(FRAME).instructions).toContain("A aventura não termina aqui")
        expect(asked(FRAME).instructions).not.toContain("três desfechos")
        // As cenas obrigatórias somam 100 dos 110 minutos que sobram sem a folga.
        expect(first.timing).toMatchObject({ required: 100, slack: 10, target: 120, fit: "ok" })

        const text = (value: string) => [part(value, [], true)]
        ai.answers = { ...ai.answers, frame: (prompt, instructions) => ({ ...(story.frame!(prompt, instructions) as object), endings: ["O grupo consegue", "Por um triz", "O grupo falha"].map((title) => ({ title, text: text(title) })), hooks: [] }) }
        const last = await run(TWO)
        expect(last.place).toEqual({ at: 2, of: 2, last: true })
        expect(asked(FRAME).instructions).toContain("três desfechos da aventura")
        expect(last.blocks.filter((row) => row.content.kind === "ending")).toHaveLength(3)
        // O gancho é opcional: a aventura fecha sem ele.
        expect(last.blocks.filter((row) => row.content.kind === "hook")).toEqual([])
    })

    it("no modo Fiel não inventa desfecho; sem a duração, não fala em horas", async () => {
        await seed(["Noite 1"])
        await format({ sessions: 1 })
        const dto = await run(ONE, null, "faithful")
        expect(asked(FRAME).instructions).toContain("não invente um desfecho que a fonte não traz")
        expect(block(asked(OUTLINE).prompt, "mesa")).toContain("Não cite horas nem minutos")
        // Nenhum pedido traz uma noite comum no lugar do que o mestre não disse.
        for (const [call] of ai.generate.mock.calls) expect(call.instructions + call.prompt).not.toMatch(/noite comum|3 a 4 h/)
        expect(asked(OUTLINE).prompt).toContain("duração não informada, não presuma nenhuma")
        expect(dto.timing).toMatchObject({ target: null, fit: "unknown" })
        expect(dto.place).toEqual({ at: 1, of: 1, last: true })
    })

    it("os minutos e a prioridade que o mestre revisou no capítulo chegam ao roteiro", async () => {
        const [feira, torre] = [P("A feira"), P("A torre")]
        const brief = [["A feira", feira], ["A torre", torre]].map(([title, id]) => ({ id: id!, section: "situation" as const, title: title!, text: `${title}.`, status: "suggested" as const, refs: [], sources: [], entryId: null, ways: [], requires: [] }))
        await seed(["Noite 1"], { type: "update", id: P("A cripta"), changes: { brief } }, { type: "update", id: ONE, changes: { session: { minutes: 105, size: "short", covers: [{ id: torre, minutes: 60, required: true }, { id: feira, minutes: 45, required: false }] } } })
        await format({ sessions: 1, minutes: 120 })
        await run(ONE)
        const { prompt, instructions } = asked(OUTLINE)
        expect(prompt).toContain("A torre | 60 min | essencial | ")
        expect(prompt).toContain("A feira | 45 min | se der tempo | ")
        expect(instructions).toContain("sem reclassificar")
        await format({ sessions: 1, minutes: 120 }, "campaign")
        await read(api("start", "POST", { sessions: [{ id: ONE, revision: (await load()).run!.revision, scopes: null }], minutes: 120, pace: "normal", freedom: "balanced", guidance: "", houseRules: "" }), 202)
        ai.generate.mockClear()
        await work()
        expect(asked(OUTLINE).prompt).not.toMatch(/\| essencial \||se der tempo/)
    })

    it("quando o previsto não cabe no pedido, só o texto é resumido: tempo e prioridade vão inteiros", async () => {
        const names = Array.from({ length: 12 }, (_, i) => `Situação ${i + 1}`)
        const brief = names.map((title) => ({ id: P(title), section: "situation" as const, title, text: `Começo de ${title}. ${"Descrição da sala. ".repeat(190)}`, status: "suggested" as const, refs: [], sources: [], entryId: null, ways: [], requires: [] }))
        const covers = names.map((name, i) => ({ id: P(name), minutes: 10 + i, required: i % 2 === 0 }))
        await seed(["Noite 1"], { type: "update", id: P("A cripta"), changes: { brief } }, { type: "update", id: ONE, changes: { session: { minutes: 186, size: "long", covers } } })
        await format({ sessions: 1, minutes: 240 })
        await run(ONE, 240)
        const planned = block(asked(OUTLINE).prompt, "previsto")
        // A IA simulada devolve um resumo que não fala de minutos nem de prioridade.
        expect(planned).toMatch(/Resumo de \d+ casos/)
        expect(planned).not.toContain("Descrição da sala")
        covers.forEach(({ minutes, required }, i) => expect(planned).toMatch(new RegExp(`^\\S+ \\| Situações \\| Situação ${i + 1} \\| ${minutes} min \\| ${required ? "essencial" : "se der tempo"}$`, "m")))
        expect(promptsOf("condense").join("\n")).toContain("Começo de Situação 12")
    })

    it("quando só os nomes do previsto já passam do pedido, ele vai em partes e as cenas se juntam", async () => {
        const long = (name: string) => `${name} ${"do reino das brumas ".repeat(8)}`.slice(0, 149) + "."
        const situations = Array.from({ length: 60 }, (_, i) => long(`Situação ${i + 1}`))
        const milestones = Array.from({ length: 120 }, (_, i) => long(`Marco ${i + 1}`))
        const brief = situations.map((title) => ({ id: P(title), section: "situation" as const, title, text: "", status: "suggested" as const, refs: [], sources: [], entryId: null, ways: [], requires: [] }))
        const covers = situations.map((title, i) => ({ id: P(title), minutes: 5 + (i % 3), required: i % 2 === 0 }))
        await seed(["Noite 1"], { type: "update", id: P("A cripta"), changes: { brief } }, { type: "update", id: ONE, changes: { session: { minutes: 360, size: "long", covers } } }, ...milestones.map((title) => add(title, "milestone", "Noite 1")))
        await format({ sessions: 1, minutes: 240 })
        const base = story.outline!
        const rowsOf = (prompt: string) => (block(prompt, "previsto") ?? "").split("\n").filter((row) => /^T\d+ \|/.test(row))
        ai.answers = {
            ...ai.answers,
            ways: () => ({ clues: [] }),
            outline: (prompt, instructions) => {
                const all = base(prompt, instructions) as { scenes: object[]; clues: object[] }
                const [first] = all.scenes
                const ready = (block(prompt, "cenas_prontas") ?? "").split("\n").filter(Boolean)
                const own = { ...first, covers: rowsOf(prompt).map((row) => row.split(" | ")[0]) }
                if (!ready.length) return { ...all, scenes: [{ ...own, title: "A travessia", minutes: 40 }, { ...first, title: "O clímax", minutes: 30 }] }
                // Cada parte seguinte soma à travessia e põe uma cena nova logo depois dela.
                const code = ready.find((row) => row.includes("A travessia"))!.split(" | ")[0]
                return { ...all, scenes: [{ ...own, is: code, title: "A travessia", minutes: 10 }, { ...first, title: `Desvio ${ready.length - 1}`, required: false, minutes: 5, after: code }] }
            },
        }
        await read(api("start", "POST", { sessions: [{ id: ONE, revision: 0, scopes: null }], minutes: 240, pace: "normal", freedom: "balanced", guidance: "", houseRules: "" }), 202)
        // Um modelo de 16.384 tokens com 8.192 reservados para a resposta.
        const { structurer } = agent.settings
        const budget = budgetFor({ provider: structurer.provider, model: structurer.model, output: null, window: 16_384 })
        expect(budget.total).toBeLessThan(26_000)
        expect([...situations, ...milestones].join("").length).toBeGreaterThan(budget.total)
        await sessionPreps().updateMany({}, { $set: { budget } })
        ai.generate.mockClear()
        ai.before = (stage) => {
            if (stage === "frame") throw new Error("fora do ar")
        }
        await work()
        expect((await load()).run!.state).toBe("failed")
        const sentCalls = ai.generate.mock.calls.map(([call]) => call)
        // Continuar repete os mesmos pedidos: nenhuma parte é paga de novo.
        ai.before = null
        ai.generate.mockClear()
        await read(api(`${ONE}/retry`, "POST", {}, { rev: (await load()).run!.revision }))
        await work()
        const dto = await load()
        expect(dto.run!.state).toBe("ready")
        expect(calls()).toEqual(["frame"])

        const outlines = sentCalls.filter((call) => call.instructions.includes(OUTLINE))
        expect(outlines.length).toBeGreaterThan(1)
        for (const call of sentCalls) expect(call.instructions.length + call.prompt.length).toBeLessThanOrEqual(budget.total)
        // Cada item vai uma vez só, com o nome inteiro, o tempo e a prioridade.
        const sent = outlines.flatMap(({ prompt }) => rowsOf(prompt))
        expect(sent.map((row) => row.split(" | ")[2])).toEqual([...situations, ...milestones])
        covers.forEach(({ minutes, required }, i) => expect(sent[i]).toMatch(new RegExp(`\\| ${minutes} min \\| ${required ? "essencial" : "se der tempo"}$`)))
        expect(block(outlines[1]!.prompt, "parte")).toMatch(/^Itens \d+ a \d+ dos 180 previstos\.\nAs cenas obrigatórias já prontas somam 70 min\.$/)
        expect(outlines[1]!.instructions).toContain("vale para a sessão inteira")

        // A travessia é uma cena só, com os minutos de todas as partes; os desvios entram antes do clímax.
        const more = outlines.length - 1
        const titles = dto.scenes.map((scene) => scene.title)
        expect(titles).toHaveLength(2 + more)
        expect([titles[0], titles.at(-1)]).toEqual(["A travessia", "O clímax"])
        const pace = dto.blocks.find((row) => row.sceneId === dto.scenes[0]!.id && row.content.kind === "pace")!.content
        expect(pace).toMatchObject({ required: true, minutes: 40 + 10 * more })
        // A pista que todas as partes trouxeram também é uma só.
        expect(dto.blocks.filter((row) => row.content.kind === "clue" && row.content.title === "Carta queimada")).toHaveLength(1)
    })

    it("obrigatórias que comem a folga avisam", async () => {
        await seed(["Noite 1"])
        await format({ sessions: 1, minutes: 105 })
        // 100 minutos cabem em 105, mas não com os 10 de folga.
        expect((await run(ONE, 105)).timing.fit).toBe("over")
    })

    it("continuar depois de uma falha mantém o lugar da sessão e não paga de novo as cenas", async () => {
        await seed(["Noite 1"])
        await format({ sessions: 1, minutes: 120 })
        ai.before = (stage) => {
            if (stage === "frame") throw new Error("fora do ar")
        }
        expect((await run(ONE)).run!.state).toBe("failed")
        await format({ sessions: 4, minutes: 120 })
        ai.before = null
        ai.generate.mockClear()
        await read(api(`${ONE}/retry`, "POST", {}, { rev: (await load()).run!.revision }))
        await work()
        expect((await load()).run!.state).toBe("ready")
        expect(calls()).toEqual(["frame"])
        expect(asked(FRAME).instructions).toContain("três desfechos da aventura")
    })

    it("na convencional, nada muda", async () => {
        await seed()
        await format({ sessions: 2, minutes: 120 }, "campaign")
        const dto = await run(TWO)
        expect(ai.generate.mock.calls.filter(([call]) => /<mesa>|ONE-SHOT/.test(call.instructions + call.prompt))).toEqual([])
        expect(dto.place).toBeNull()
        expect(dto.timing).not.toHaveProperty("slack")
    })
})

describe("o previsto que vai em partes", () => {
    type Listed = { scenes: object[]; clues: object[] }
    /** Prepara uma sessão cujo previsto só cabe em vários pedidos; `answer` recebe o número da parte e as cenas prontas. */
    const inParts = async (answer: (at: number, ready: string[]) => Listed, scopes: object[] | null = null) => {
        const milestones = Array.from({ length: 180 }, (_, i) => `${`Marco ${i + 1} ${"do reino das brumas ".repeat(8)}`.slice(0, 149)}.`)
        await seed(["Noite 1"], ...milestones.map((title) => add(title, "milestone", "Noite 1")))
        await format({ sessions: 1, minutes: 240 })
        const seen: string[] = []
        ai.answers = {
            ...ai.answers,
            ways: () => ({ clues: [] }),
            outline: (prompt) => {
                if (!seen.includes(prompt)) seen.push(prompt)
                return answer(seen.indexOf(prompt), (block(prompt, "cenas_prontas") ?? "").split("\n").filter(Boolean))
            },
        }
        await read(api("start", "POST", { sessions: [{ id: ONE, revision: 0, scopes }], minutes: 240, pace: "normal", freedom: "balanced", guidance: "", houseRules: "" }), 202)
        const { structurer } = agent.settings
        await sessionPreps().updateMany({}, { $set: { budget: budgetFor({ provider: structurer.provider, model: structurer.model, output: null, window: 16_384 }) } })
        ai.generate.mockClear()
        await work()
        const dto = await load()
        expect(dto.run!.state).toBe("ready")
        expect(seen.length).toBeGreaterThan(2)
        return { dto, count: seen.length }
    }
    const scene = (title: string, required: boolean, minutes: number, is: string | null = null) => ({ is, title, type: "exploration", required, minutes, summary: [part(`${title}, ${minutes} minutos.`, [], true)], involved: [], covers: [], after: null })
    const clue = (title: string, scenes: string[], truth = part(`${title}.`, [], true)) => ({ code: null, title, truth, important: true, scenes })
    const cluesOf = (dto: SessionPrepDto) => dto.blocks.flatMap((row) => (row.content.kind === "clue" ? [{ ...row, content: row.content }] : []))

    it.each(["pelo nome", "pelo código"])("cenas de mesmo nome e prioridades diferentes continuam duas, cada uma com o seu tempo: %s", async (by) => {
        const base = story.scene!
        ai.answers.scene = (prompt, instructions) => ({ ...(base(prompt, instructions) as object), clues: [] })
        const { dto, count } = await inParts((at, ready) => {
            if (!at) return { scenes: [scene("A ponte", true, 20)], clues: [clue("O selo", ["A ponte"])] }
            // A segunda parte cita a essencial, mas o que ela traz é “se der tempo”.
            const cited = by === "pelo código" && at === 1 ? ready[0]!.split(" | ")[0]! : null
            return { scenes: [scene("A ponte", false, at === 1 ? 25 : 5, cited)], clues: at === 1 ? [clue("O bilhete", ["A ponte"])] : [] }
        })
        expect(dto.scenes.map((row) => row.title)).toEqual(["A ponte", "A ponte"])
        // As opcionais das partes seguintes somam à opcional, nunca à essencial.
        const optional = 25 + 5 * (count - 2)
        const paces = dto.scenes.map((row) => dto.blocks.find((one) => one.sceneId === row.id && one.content.kind === "pace")!.content)
        expect(paces).toMatchObject([{ required: true, minutes: 20 }, { required: false, minutes: optional }])
        expect(dto.timing).toMatchObject({ required: 20, optional })
        // O nome que a pista diz é o da cena da parte dela: a essencial não vai parar na que se pode pular.
        expect(cluesOf(dto).map((row) => [row.content.title, row.sceneId])).toEqual(expect.arrayContaining([["O selo", dto.scenes[0]!.id], ["O bilhete", dto.scenes[1]!.id]]))
    })

    /** A essencial vem na primeira parte e a opcional de mesmo nome, na segunda; a terceira traz outra cena e `clues`. */
    const homonyms = (clues: (codes: string[]) => object[]) => {
        const base = story.scene!
        ai.answers.scene = (prompt, instructions) => ({ ...(base(prompt, instructions) as object), clues: [] })
        return inParts((at, ready) => {
            if (at < 2) return { scenes: [scene("A ponte", !at, at ? 25 : 20)], clues: [] }
            return { scenes: [scene("A torre", true, 5)], clues: at === 2 ? clues(ready.map((row) => row.split(" | ")[0]!)) : [] }
        })
    }

    it("a pista de uma parte seguinte vai para a cena que o código diz, mesmo com outra de mesmo nome", async () => {
        const { dto } = await homonyms(([essential, optional]) => [clue("O bilhete", [optional!]), clue("O selo", [essential!])])
        expect(dto.scenes.map((row) => row.title)).toEqual(["A ponte", "A ponte", "A torre"])
        const [essential, optional] = dto.scenes.map((row) => row.id)
        expect(new Map(cluesOf(dto).map((row) => [row.content.title, row.sceneId]))).toEqual(new Map([["O bilhete", optional], ["O selo", essential]]))
        expect(cluesOf(dto).flatMap((row) => row.alerts)).not.toContain("scene")
        // O pedido que detalha cada cena só traz a pista dela.
        expect(promptsOf("scene").filter((prompt) => prompt.includes("- O bilhete"))).toHaveLength(1)
        expect(promptsOf("scene").filter((prompt) => prompt.includes("- O bilhete") && prompt.includes("- O selo"))).toEqual([])
        const [part] = ai.generate.mock.calls.filter(([call]) => call.prompt.includes("<cenas_prontas>"))
        expect(part![0].instructions).toContain("diga cada cena de <cenas_prontas> pelo código, nunca pelo título")
    })

    it("com duas cenas de mesmo nome, a pista que só diz o título pede a escolha do mestre, mesmo sem ser importante", async () => {
        const { dto } = await homonyms(() => [clue("O bilhete", ["A ponte"]), { ...clue("O selo", ["A ponte"]), important: false }])
        const clues = cluesOf(dto)
        expect(clues.map((row) => [row.content.title, row.content.important, row.alerts.includes("scene")])).toEqual([["O bilhete", true, true], ["O selo", false, true]])
        expect(promptsOf("scene").join("\n")).not.toMatch(/- O (bilhete|selo)/)
        // Levar a pista para a outra cena responde ao aviso.
        const [note] = clues
        const other = dto.scenes.find((row) => row.title === "A ponte" && row.id !== note!.sceneId)!.id
        await read(api(`${ONE}/blocks/${note!.id}`, "POST", { type: "move", sceneId: other, index: 0 }, { rev: note!.revision }))
        const after = cluesOf(await load())
        expect(after.find((row) => row.id === note!.id)).toMatchObject({ sceneId: other })
        expect(after.map((row) => row.alerts.includes("scene")).sort()).toEqual([false, true])
    })

    /** Os caminhos de cada pista, com a cena de cada um. */
    const waysOf = (dto: SessionPrepDto, title: string) => cluesOf(dto).find((row) => row.content.title === title)!.content.ways.map((way) => [way.text, way.sceneId])
    const way = (value: string, scene: string | null = null) => ({ text: value, cites: [], invented: true, via: null, scene })
    /** “O bilhete” só diz o título das duas pontes, e a IA sugere um caminho sem cena, um com código que não existe e um na torre. */
    const unsure = async () => {
        const { dto } = await homonyms(() => {
            ai.answers.ways = (prompt) => {
                const tower = block(prompt, "cenas").split("\n").find((row) => row.includes("A torre"))!.match(/S\d+/)![0]
                return { clues: block(prompt, "pedidos").split("\n").filter(Boolean).map((row) => ({ code: row.split(" | ")[0], ways: row.includes("O bilhete") ? [way("Perguntar ao vigia."), way("Seguir o corvo.", "S99"), way("Subir a torre.", tower)] : [way("Olhar a lama.")] })) }
            }
            return [clue("O bilhete", ["A ponte"]), clue("O selo", ["A torre"])]
        })
        const note = cluesOf(dto).find((row) => row.content.title === "O bilhete")!
        const other = dto.scenes.find((row) => row.title === "A ponte" && row.id !== note.sceneId)!.id
        return { dto, note, other, tower: dto.scenes.find((row) => row.title === "A torre")!.id }
    }
    const command = async (id: string, body: object) => {
        const revision = cluesOf(await load()).find((row) => row.id === id)!.revision
        await read(api(`${ONE}/blocks/${id}`, "POST", body, { rev: revision }))
        return load()
    }

    it("o caminho sem cena de uma pista que espera a escolha do mestre não fica preso à cena provisória", async () => {
        const { dto, note, other, tower } = await unsure()
        const expected = [["Perguntar ao vigia.", null], ["Seguir o corvo.", null], ["Subir a torre.", tower]]
        expect(note.alerts).toContain("scene")
        expect(waysOf(dto, "O bilhete")).toEqual(expected)
        // Quem tem cena certa continua a dar a sua ao caminho que não diz nenhuma.
        expect(waysOf(dto, "O selo")).toEqual([["Olhar a lama.", tower]])
        const after = await command(note.id, { type: "move", sceneId: other, index: 0 })
        const moved = cluesOf(after).find((row) => row.id === note.id)!
        expect(moved.sceneId).toBe(other)
        expect(moved.alerts).not.toContain("scene")
        expect(waysOf(after, "O bilhete")).toEqual(expected)
    })

    it.each(["redo", "alternative"])("refazer a pista não escolhe a cena pelo mestre: %s", async (mode) => {
        const { dto, note, other } = await unsure()
        ai.answers.rewrite = () => ({ name: "O bilhete", important: true, truth: part("Outra versão.", [], true), reveals: part("Alguém escreveu.", [], true), ways: [{ text: "Abrir o cofre.", cites: [], invented: true, via: null }] })
        ai.answers.ways = (prompt) => ({ clues: [{ code: block(prompt, "pedidos").split(" | ")[0], ways: [way("Ouvir o sino.")] }] })
        await read(api(`${ONE}/rewrite`, "POST", { mode, target: { type: "block", id: note.id }, guidance: "" }, { rev: dto.run!.revision }))
        await work()
        expect((await load()).run!.state).toBe("ready")
        const again = cluesOf(await load()).find((row) => row.id === note.id)!
        expect(again).toMatchObject({ sceneId: note.sceneId })
        expect(again.alerts).toContain("scene")
        let after = await command(note.id, { type: "move", sceneId: other, index: 0 })
        if (mode === "alternative") after = await command(note.id, { type: "suggestion", use: true })
        const moved = cluesOf(after).find((row) => row.id === note.id)!
        expect(moved).toMatchObject({ sceneId: other, content: { truth: "Outra versão." } })
        expect(moved.alerts).not.toContain("scene")
        expect(waysOf(after, "O bilhete")).toEqual([["Abrir o cofre.", null], ["Ouvir o sino.", null]])
    })

    it.each([["direto", false], ["depois de outra edição do texto", true]])("aceitar uma sugestão com dúvida nova sobre a cena mantém o aviso até o mestre escolher: %s", async (_, editAgain) => {
        const { dto } = await homonyms(([, optional]) => [clue("O bilhete", [optional!])])
        const [note] = cluesOf(dto)
        const [essential, optional] = dto.scenes.map((row) => row.id)
        expect(note).toMatchObject({ sceneId: optional, alerts: expect.not.arrayContaining(["scene"]) })
        await command(note!.id, { type: "edit", content: { ...note!.content, reveals: "O que eu escrevi." } })
        // Na rodada seguinte, a IA muda a pista e só diz o título, que serve às duas pontes.
        ai.answers.outline = (prompt) => {
            const codes = block(prompt, "ja_existe").split("\n").filter((row) => /A (ponte|torre)/.test(row)).map((row) => row.split(" | ")[0]!)
            return { scenes: [scene("A ponte", true, 20, codes[0]), scene("A ponte", false, 25, codes[1]), scene("A torre", true, 5, codes[2])], clues: [clue("O bilhete", ["A ponte"], part("Uma verdade nova.", [], true))] }
        }
        await read(api("start", "POST", { sessions: [{ id: ONE, revision: (await load()).run!.revision, scopes: null }], minutes: 240, pace: "normal", freedom: "balanced", guidance: "", houseRules: "" }), 202)
        await work()
        const again = await load()
        expect(again.run!.state).toBe("ready")
        expect(again.scenes.map((row) => row.id).slice(0, 2)).toEqual([essential, optional])
        const waiting = cluesOf(again).find((row) => row.id === note!.id)!
        expect(waiting).toMatchObject({ sceneId: optional, alerts: expect.not.arrayContaining(["scene"]), suggestion: { alerts: expect.arrayContaining(["scene"]) } })
        // O trecho não tinha a dúvida: mudar o texto dele não responde à que a sugestão trouxe.
        if (editAgain) await command(note!.id, { type: "edit", content: { ...waiting.content, reveals: "O que eu escrevi depois." } })
        const accepted = cluesOf(await command(note!.id, { type: "suggestion", use: true })).find((row) => row.id === note!.id)!
        expect(accepted).toMatchObject({ sceneId: optional, content: { truth: "Uma verdade nova." }, suggestion: null })
        expect(accepted.alerts).toContain("scene")
        const moved = cluesOf(await command(note!.id, { type: "move", sceneId: essential, index: 0 })).find((row) => row.id === note!.id)!
        expect(moved.sceneId).toBe(essential)
        expect(moved.alerts).not.toContain("scene")
    })

    it("editar a pista responde também à dúvida que a alternativa pendente e as continuações dela herdaram", async () => {
        const { dto, note } = await unsure()
        ai.answers.rewrite = () => ({ name: "O bilhete", important: true, truth: part("Outra versão.", [], true), reveals: part("Alguém escreveu.", [], true), ways: [] })
        ai.answers.ways = () => ({ clues: [] })
        await read(api(`${ONE}/rewrite`, "POST", { mode: "alternative", target: { type: "block", id: note.id }, guidance: "" }, { rev: dto.run!.revision }))
        await work()
        const waiting = cluesOf(await load()).find((row) => row.id === note.id)!
        expect(waiting).toMatchObject({ alerts: expect.arrayContaining(["scene"]), suggestion: { alerts: expect.arrayContaining(["scene"]) } })
        const more = [{ content: { ...waiting.content, title: "O bilhete (continuação)" }, trace: [], alerts: ["scene"] }]
        await sessionBlocks().updateOne({ _id: note.id } as never, { $set: { "suggestion.more": more } as never })
        const edited = cluesOf(await command(note.id, { type: "edit", content: { ...waiting.content, reveals: "O que eu escrevi." } })).find((row) => row.id === note.id)!
        expect(edited.alerts).not.toContain("scene")
        const after = cluesOf(await command(note.id, { type: "suggestion", use: true })).filter((row) => row.content.title.startsWith("O bilhete"))
        expect(after).toHaveLength(2)
        expect(after[0]).toMatchObject({ content: { truth: "Outra versão." }, suggestion: null })
        expect(after.map((row) => row.alerts.includes("scene"))).toEqual([false, false])
    })

    it("a pista movida enquanto a IA a refaz não volta a ter dúvida", async () => {
        const { dto, note, other } = await unsure()
        ai.answers.rewrite = () => ({ name: "O bilhete", important: true, truth: part("Outra versão.", [], true), reveals: part("Alguém escreveu.", [], true), ways: [] })
        ai.answers.ways = () => ({ clues: [] })
        await read(api(`${ONE}/rewrite`, "POST", { mode: "redo", target: { type: "block", id: note.id }, guidance: "" }, { rev: dto.run!.revision }))
        await sessionBlocks().updateOne({ _id: note.id } as never, { $set: { sceneId: other, edited: true, alerts: note.alerts.filter((alert) => alert !== "scene") } as never })
        await work()
        expect((await load()).run!.state).toBe("ready")
        const after = cluesOf(await command(note.id, { type: "suggestion", use: true })).find((row) => row.id === note.id)!
        expect(after).toMatchObject({ sceneId: other, content: { truth: "Outra versão." } })
        expect(after.alerts).not.toContain("scene")
    })

    it("a pista refeita que não coube num trecho só leva o aviso nas continuações, e mover responde a todas", async () => {
        const { note } = await unsure()
        const row = { ...note, order: 0, home: undefined, suggestion: null } as unknown as PrepBlock
        const draft = (truth: string): BlockDraft => ({ ...row, is: row.id, content: { ...row.content, truth } as BlockDraft["content"], alerts: [] })
        const [waiting] = rewriteBlock([row], row.id, [draft("Começo."), draft("Resto.")], "alternative", () => "novo")
        const doubts = (block: PrepBlock) => [block.suggestion!, ...block.suggestion!.more!].map((piece) => piece.alerts.includes("scene"))
        expect(doubts(waiting!)).toEqual([true, true])
        const settled = settledPlace(waiting!)
        expect(doubts(settled)).toEqual([false, false])
        expect(acceptSuggestion([waiting!], waiting!, waiting!.suggestion!, () => "novo").map((block) => block.alerts)).toEqual([["scene"], ["scene"]])
        expect(acceptSuggestion([settled], settled, settled.suggestion!, () => "novo").map((block) => block.alerts)).toEqual([[], []])
    })

    it("a frase que duas partes sustentam com páginas diferentes aparece uma vez, com as duas origens", async () => {
        const quotes = ["O duque abriu a cripta em segredo", "Foi o duque quem desceu à cripta"]
        const book = await addMaterial(world.id, "Livro", "Capa.")
        const version = (await versions().findOneAndUpdate({ material: book }, { $set: { total: 37, counts: { total: 37, done: 37 } } as never }))!
        const { _id: _first, ...page } = (await parts().findOne({ version: version._id, n: 1 }))!
        await parts().insertMany(Array.from({ length: 36 }, (_, i) => ({ ...page, _id: `${version._id}:${i + 2}`, n: i + 2, label: `Página ${i + 2}`, text: `${{ 12: quotes[0], 37: quotes[1] }[i + 2] ?? "Nada aqui"}.` })))
        ai.answers.read = () => ({ facts: quotes.map((quote, i) => ({ kind: "event", name: "Duque", text: `${quote}.`, passage: `S${i + 1}`, quote })) })
        const base = story.scene!
        // Nenhuma cena reescreve a pista: ela é gravada direto da lista.
        ai.answers.scene = (prompt, instructions) => ({ ...(base(prompt, instructions) as object), clues: [] })
        const { dto } = await inParts(
            (at) => ({ scenes: [scene("A cripta aberta", true, 10)], clues: at < 2 ? [clue("Quem abriu", ["A cripta aberta"], part("O duque abriu a cripta.", [`E${at + 1}`]))] : [] }),
            [{ materialId: book, from: 12, to: 12 }, { materialId: book, from: 37, to: 37 }],
        )
        const [found, ...others] = cluesOf(dto)
        expect(others).toEqual([])
        expect(found!.content).toMatchObject({ title: "Quem abriu", truth: "O duque abriu a cripta." })
        const truth = found!.trace.filter((row) => row.field === "truth")
        expect(truth).toHaveLength(1)
        expect(truth[0]!.origin).toBe("material")
        expect(truth[0]!.sources.map((ref) => [ref.materialId, ref.part])).toEqual([[book, 12], [book, 37]])
        // Quem escreve a cena também a lê uma vez só.
        expect(promptsOf("scene")[0]!.split("O duque abriu a cripta.")).toHaveLength(2)
    })
})

describe("as cenas que chegam em partes", () => {
    const scene = (id: string, over: Partial<OutlinedScene & { after: string | null }> = {}) => ({ id, claimed: null, title: `Cena ${id}`, required: true, minutes: 30, summary: [id], involved: [], covers: [], after: null, ...over })
    const ids = (rows: readonly OutlinedScene[]) => rows.map((row) => row.id)
    const ready = joinOutline<OutlinedScene>([], [scene("a"), scene("b")])

    it("a nova entra depois da que ela diz, antes de todas ou no fim", () => {
        expect(ids(joinOutline(ready, [scene("c")]))).toEqual(["a", "b", "c"])
        expect(ids(joinOutline(ready, [scene("c", { after: "a" }), scene("d")]))).toEqual(["a", "c", "d", "b"])
        expect(ids(joinOutline(ready, [scene("c", { after: "first" }), scene("d")]))).toEqual(["c", "d", "a", "b"])
        expect(ids(joinOutline(ready, [scene("c", { after: "sumiu" })]))).toEqual(["a", "b", "c"])
        // Duas no mesmo lugar ficam na ordem da resposta.
        expect(ids(joinOutline(ready, [scene("c", { after: "a" }), scene("d", { after: "a" })]))).toEqual(["a", "c", "d", "b"])
        expect(ids(joinOutline(ready, [scene("c", { after: "first" }), scene("d", { after: "first" })]))).toEqual(["c", "d", "a", "b"])
    })

    it("a que volta pelo código ou pelo nome soma o que a parte traz", () => {
        const before = joinOutline<OutlinedScene>([], [scene("a", { covers: ["T1"] }), scene("b")])
        const [a, b, ...others] = joinOutline(before, [scene("x", { claimed: "a", title: "Outro nome", minutes: 15, covers: ["T2"] }), scene("y", { title: "cena B", minutes: 5 })])
        expect(others).toEqual([])
        expect(a).toMatchObject({ title: "Cena a", required: true, minutes: 45, summary: ["a", "x"], covers: ["T1", "T2"] })
        expect(b).toMatchObject({ minutes: 35, summary: ["b", "y"] })
        // Sem tempo a somar, o da cena pronta não muda; uma cena nova nunca fica sem ele.
        expect(joinOutline(before, [scene("x", { claimed: "a", minutes: 0 }), scene("c", { minutes: 0 })]).map((row) => row.minutes)).toEqual([30, 5, 30])
    })

    it("de outra prioridade, vira uma cena nova ao lado da citada ou soma à de mesmo nome que já é dessa prioridade", () => {
        const both = joinOutline(ready, [scene("c", { claimed: "a", title: "Cena a", required: false, minutes: 25 })])
        expect(both).toMatchObject([{ id: "a", required: true, minutes: 30 }, { id: "c", claimed: null, required: false, minutes: 25 }, { id: "b" }])
        const again = joinOutline(both, [scene("d", { claimed: "a", title: "Cena a", required: false, minutes: 5 }), scene("e", { claimed: "c", title: "Cena a", minutes: 10 })])
        expect(again).toMatchObject([{ id: "a", required: true, minutes: 40 }, { id: "c", required: false, minutes: 30 }, { id: "b" }])
    })

    it("dentro da mesma resposta, duas cenas de mesmo nome continuam duas", () => {
        expect(joinOutline<OutlinedScene>([], [scene("a", { title: "A ponte" }), scene("b", { title: "A ponte" })])).toHaveLength(2)
    })
})
