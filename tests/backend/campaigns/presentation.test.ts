import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import type { StreamCall } from "./scene-prep/types"
import { GET as inviteRoute, POST as acceptRoute } from "@/app/api/campaigns/invites/[token]/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { Pregens } from "@/features/campaigns/models/pregens"
import { presentations } from "@/features/campaigns/models/presentation"
import type { MasterPresentation, PresentationDto } from "@/features/campaigns/presentation/types"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
import { inviteLink, rotateInvite } from "@/features/campaigns/server/invites"
import { expirePresentations, settlePresentations } from "@/features/campaigns/server/presentation/suggest"
import { presentationRoute } from "@/features/campaigns/server/presentation/route"
import { fresh, preparation, results } from "../telemetry/signals"
import { seedPlayers } from "./accounts"
import { plan } from "./plan/build"
import { addEntry, addNpc, link, op, party, read, setupWorld, world, type Handler } from "./world/fixture"
import { audit, publish, state, U } from "./world/mocks"

const ai = vi.hoisted(() => ({ available: true, generate: vi.fn() }))
vi.mock("@/lib/db", async () => (await import("./world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./world/mocks")).actor)
vi.mock("@/lib/ai/stream", () => ({ generateAiText: ai.generate }))
vi.mock("@/features/ai/server/campaign-structurer", async () => {
    const { defaults } = await import("@/features/ai/campaign-structurer")
    const settings = { ...defaults, structurer: { ...defaults.structurer, provider: "openai", model: "texto" } }
    return { loadCampaignStructurer: async () => ({ settings }), structurerAvailability: async () => ({ available: ai.available, reason: null }) }
})

setupWorld()
const GUEST = "a00000000000000000000004"
const show = { duration: true, level: true, players: true }
const TEXT = "Uma vila some no nevoeiro, e vocês chegam na noite errada."
const good = { synopsis: "Algo ronda a vila. Vocês chegam ao anoitecer.", style: "Investigação e suspense" }
const answers = (value: unknown = good) =>
    ai.generate.mockImplementation(async ({ dispatch }: StreamCall) => {
        await dispatch()
        return { text: typeof value === "string" ? value : JSON.stringify(value) }
    })
beforeEach(async () => {
    fresh()
    ai.available = true
    ai.generate.mockReset()
    answers()
    await seedPlayers([U.gm, U.A, U.B, GUEST])
    await Promise.all([presentations().deleteMany({}), CampaignPlans.deleteMany({}), Pregens.deleteMany({})])
    await CampaignModel.updateOne({ _id: world.id }, { $set: { description: "Uma vila cercada pela névoa.", format: "one_shot", defaults: { sessions: 1, minutes: 180, level: 3, players: 4, experience: null } } })
})

interface Options {
    as?: string
    rev?: number
    operation?: string
    stamp?: string
}
const call = (path = "", method = "GET", body?: unknown, { as = U.gm, rev = 0, operation = op(), stamp }: Options = {}) => {
    state.user = as
    const req = new NextRequest(`http://localhost/api/campaigns/${world.id}/presentation/${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: { "If-Match": String(rev), "X-Operation": operation, ...(stamp ? { "X-Confirm-Exposure": stamp } : {}) },
    })
    return (presentationRoute as unknown as Handler)(req, { params: Promise.resolve({ id: world.id, path: path ? [path] : [] }) as Promise<{ id: string }> })
}
const load = async () => ((await read(call())) as PresentationDto).master as MasterPresentation
const seen = (as: string) => read(call("", "GET", undefined, { as })) as Promise<PresentationDto>
const save = (over: object = {}, rev = 0, status = 200) => read(call("", "PUT", { synopsis: TEXT, style: "Terror", show, ...over }, { rev }), status)
const publishAt = (rev: number, status = 200, stamp?: string) => read(call("publish", "POST", {}, { rev, stamp }), status)
async function guest(accept = false) {
    const token = (await inviteLink(world.id, U.gm)).token ?? (await rotateInvite(world.id, U.gm)).token
    state.user = GUEST
    const req = new NextRequest(`http://localhost/api/campaigns/invites/${token}`, { method: accept ? "POST" : "GET" })
    return read((accept ? acceptRoute : inviteRoute)(req, { params: Promise.resolve({ token }) }) as Promise<Response>)
}
const suggest = (body: object = {}, operation = op(), status = 202) => read(call("suggest", "POST", body, { operation }), status)
const suggested = async (body?: object) => {
    await suggest(body)
    await settlePresentations()
    return load()
}

describe("rascunho e publicação", () => {
    it("só o que foi publicado chega ao convite e aos jogadores, sem rascunho nem lista de convidados", async () => {
        await save()
        for (const read of [await seen(U.A), await guest()]) expect(JSON.stringify(read)).not.toContain("nevoeiro")
        expect(await seen(U.A)).toEqual({ published: null })
        await publishAt(1)
        const presentation = { synopsis: TEXT, style: "Terror", format: "one_shot", sessions: 1, minutes: 180, level: 3, players: 4 }
        expect(await seen(U.A)).toEqual({ published: presentation })
        // Mudar o rascunho depois não muda o que o grupo lê.
        await save({ synopsis: "SEGREDO-DO-MESTRE" }, 1)
        expect(await seen(U.A)).toEqual({ published: presentation })
        const invite = await guest()
        expect(invite).toMatchObject({ name: "Ravenloft", presentation, memberCount: 3 })
        expect(Object.keys(invite).sort()).toEqual(["alreadyMember", "campaignId", "characters", "memberCount", "name", "ownerName", "presentation"])
        expect(results("presentation.publish")).toEqual({ ok: 1 })
    })

    it("salvar devolve a própria revisão, mesmo com outra janela gravando antes da resposta", async () => {
        // O aviso sai depois da gravação e antes da leitura que monta a resposta.
        publish.mockImplementationOnce(async () => void (await save({ style: "Da outra janela" }, 1)))
        const first = await save()
        expect(first).toMatchObject({ saved: 1, master: { revision: 2, draft: { style: "Da outra janela" } } })
        // Continuar da revisão própria acusa o conflito em vez de apagar o estilo novo.
        expect((await save({ synopsis: "Mais uma frase." }, first.saved, 409)).code).toBe("REVISION_CONFLICT")
        expect((await load()).draft.style).toBe("Da outra janela")
        // Repetir o que já está salvo não cria revisão.
        expect((await save({ style: "Da outra janela" }, 2)).saved).toBe(2)
    })

    it("avisa só o mestre do rascunho e todos da publicação, sem o texto", async () => {
        await save()
        const events = () => publish.mock.calls.filter(([, name]) => name === "campaigns.presentation.changed")
        expect(events()).toEqual([[[`private-campaigns-u-${U.gm}`], "campaigns.presentation.changed", { campaignId: world.id }]])
        await publishAt(1)
        expect(events().at(-1)![0]).toHaveLength(3)
        expect(events().at(-1)![2]).toEqual({ campaignId: world.id })
        expect(JSON.stringify(audit.mock.calls)).not.toContain("nevoeiro")
    })

    it("respeita o que o mestre escolheu mostrar e avisa quando o previsto muda", async () => {
        await save({ show: { duration: false, level: true, players: false } })
        await publishAt(1)
        expect((await seen(U.A)).published).toMatchObject({ sessions: null, minutes: null, level: 3, players: null })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { "defaults.level": 5 } })
        expect((await seen(U.A)).published).toMatchObject({ level: 3 })
        expect(await load()).toMatchObject({ outdated: true, pending: false })
        await publishAt(1)
        expect((await seen(U.A)).published).toMatchObject({ level: 5 })
    })

    it("retirar apaga do convite e do lobby e mantém o rascunho", async () => {
        await save()
        await publishAt(1)
        await read(call("publish", "DELETE"))
        expect(await seen(U.A)).toEqual({ published: null })
        expect((await load()).draft.synopsis).toBe(TEXT)
    })

    it("recusa revisão antiga, jogador, estranho, simulação, texto vazio e campanha arquivada", async () => {
        await save()
        expect((await save({ synopsis: "Outra" }, 0, 409)).code).toBe("REVISION_CONFLICT")
        expect((await publishAt(0, 409)).code).toBe("REVISION_CONFLICT")
        for (const [path, method] of [["", "PUT"], ["publish", "POST"], ["publish", "DELETE"], ["suggest", "POST"]] as const) await read(call(path, method, { synopsis: "x", style: "", show }, { as: U.A, rev: 1 }), 403)
        await read(call("", "GET", undefined, { as: GUEST }), 404)
        state.realUserId = U.A
        expect(await read(call())).toEqual({ published: null })
        state.realUserId = undefined
        await save({ synopsis: " " }, 1)
        expect((await publishAt(2, 400)).code).toBe("SYNOPSIS_REQUIRED")
        await save({ synopsis: "x".repeat(1201) }, 2, 400)
        await archiveCampaign(world.id, U.gm)
        await save({}, 2, 409)
        expect((await load()).canEdit).toBe(false)
    })
})

describe("o que não pode sair", () => {
    it.each(["> [!segredo] O duque é o vilão", "Veja [a ponte](#diario:6ae2827b3a8b66d141966500)", "Mapa: /api/campaigns/6ae2827b3a8b66d141966500/maps/1"])("recusa publicar: %s", async (synopsis) => {
        await save({ synopsis })
        expect((await publishAt(1, 400)).code).toBe("PRIVATE_CONTENT")
        expect(await seen(U.A)).toEqual({ published: null })
    })

    it("pergunta antes de mostrar nomes ocultos, e a confirmação vale só para os nomes lidos", async () => {
        await addEntry({ title: "Duque Varn" })
        await addEntry({ title: "Barovia", kind: "location", visibility: party })
        await addNpc("Strahd")
        await save({ synopsis: "Em Barovia, o Duque Varn dá as ordens." })
        const refused = await publishAt(1, 409)
        expect(refused).toMatchObject({ code: "MASTER_ONLY", details: { names: ["Duque Varn"] } })
        expect(await seen(U.A)).toEqual({ published: null })
        await save({ synopsis: "Em Barovia, o Duque Varn teme Strahd." }, 1)
        const again = await publishAt(2, 409, refused.details.stamp)
        expect(again.details.names).toEqual(["Duque Varn", "Strahd"])
        await publishAt(2, 200, again.details.stamp)
        expect((await seen(U.A)).published?.synopsis).toContain("Strahd")
    })
})

describe("ficha vinculada no Diário", () => {
    const linked = async (npc: string, entry: object) => addEntry({ visibility: party, subject: { kind: "npc", id: (await addNpc(npc)).id }, ...entry })
    const asked = async (name: string) => {
        expect(await publishAt(1, 409)).toMatchObject({ code: "MASTER_ONLY", details: { names: [name] } })
        expect(await seen(U.A)).toEqual({ published: null })
    }
    it("o vínculo que o Diário esconde não libera o nome secreto", async () => {
        await linked("Duque Varn", { title: "O conselheiro", aliases: [{ name: "Duque Varn", secret: true }] })
        await save({ synopsis: "O conselheiro é o Duque Varn." })
        await asked("Duque Varn")
    })
    it("o vínculo que o mestre ainda não mostrou ao grupo também não", async () => {
        const { id } = await addNpc("Duque Varn")
        const entry = await addEntry({ title: "O conselheiro", visibility: party })
        await read(link("npc", id, { id: entry.id, revision: entry.revision }), 201)
        await save({ synopsis: "O conselheiro é o Duque Varn." })
        await asked("Duque Varn")
    })
    it("o nome da ficha que o grupo já lê não pede confirmação", async () => {
        await linked("Strahd", { title: "O conde" })
        await save({ synopsis: "Strahd recebe vocês." })
        await publishAt(1)
    })
})

describe("convite", () => {
    it("conta só os preparados livres, sem nomes", async () => {
        const row = (name: string, over: object) => ({ campaignId: world.id, createdBy: U.gm, operation: op(), sheet: { name }, active: true, ...over })
        await Pregens.collection.insertMany([row("KAEL-OCULTO", { available: false }), row("MIRA-LIVRE", { available: true }), row("TOR-TOMADO", { available: true, claimedBy: world.a })])
        await CampaignModel.updateOne({ _id: world.id }, { $set: { characterOptions: { create: false, link: true, pregens: true } } })
        const invite = await guest()
        expect(invite.characters).toEqual({ create: false, link: true, pregens: 1 })
        expect(JSON.stringify(invite)).not.toMatch(/KAEL|MIRA|TOR-/)
        await guest(true)
        expect(await MemberModel.countDocuments({ campaignId: world.id, userId: GUEST, status: "joined" })).toBe(1)
    })
})

describe("sugestão da IA", () => {
    const story = { synopsis: "A vila de Barovia some.", premise: "Um convite estranho.", context: "", tone: "Sombrio", conflict: "SEGREDO-CONFLITO", endings: [{ id: "f1", title: "SEGREDO-FINAL", text: "SEGREDO-DESFECHO" }] }
    it("recebe só a parte geral da história, preenche o rascunho vazio e não publica", async () => {
        await CampaignPlans.create({ campaignId: world.id, ...plan(), story, revision: 1, editedAt: new Date(), updatedBy: U.gm })
        const master = await suggested()
        const { prompt } = ai.generate.mock.calls[0]![0] as StreamCall
        expect(prompt).toContain("A vila de Barovia some.")
        expect(prompt).not.toContain("SEGREDO")
        expect(master).toMatchObject({ draft: good, suggestion: good, pending: true, generation: null, failure: null })
        expect(await seen(U.A)).toEqual({ published: null })
        expect(results("presentation.suggest")).toEqual({ ok: 1 })
        expect(preparation("requests_total", "presentation.suggest")).toEqual({ one: 1 })
    })

    it("nunca troca o que o mestre escreveu, nem antes do pedido", async () => {
        await save()
        expect(await suggested()).toMatchObject({ draft: { synopsis: TEXT, style: "Terror" }, suggestion: good, revision: 1 })
    })

    it("aceita o que o mestre digitava enquanto a IA preenchia", async () => {
        await suggest()
        const { revision } = await load()
        await settlePresentations()
        await save({}, revision)
        expect((await load()).draft.synopsis).toBe(TEXT)
    })

    it("repetir o mesmo pedido não paga de novo; gerar outra paga", async () => {
        const operation = op()
        await suggest({}, operation)
        await settlePresentations()
        await suggest({}, operation)
        await settlePresentations()
        expect(ai.generate).toHaveBeenCalledTimes(1)
        answers({ synopsis: "Outra versão.", style: "" })
        expect(await suggested({ fresh: true })).toMatchObject({ draft: { synopsis: "Outra versão.", style: "" } })
        expect(ai.generate).toHaveBeenCalledTimes(2)
    })

    it("falha com aviso, preserva o texto e deixa tentar de novo", async () => {
        answers("isto não é JSON")
        const failed = await suggested()
        expect(failed.failure).toContain("não devolveu um texto")
        expect(failed).toMatchObject({ generation: null, draft: { synopsis: "" } })
        answers()
        expect(await suggested({ fresh: true })).toMatchObject({ failure: null, draft: good })
    })

    it("para a geração em curso e não grava o que chegar depois", async () => {
        const sent = Promise.withResolvers<void>()
        ai.generate.mockImplementation(async ({ dispatch, signal }: StreamCall) => {
            await dispatch()
            sent.resolve()
            await new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("parou"))))
        })
        const operation = op()
        await suggest({}, operation)
        await sent.promise
        expect((await load()).generation).toBe(operation)
        await suggest({}, op(), 409)
        await read(call("suggest", "DELETE", undefined, { operation }))
        await settlePresentations()
        expect(await load()).toMatchObject({ generation: null, suggestion: null, failure: expect.stringContaining("parada") })
        expect(results("presentation.suggest")).toEqual({ cancelled: 1 })
    })

    it("recusa sem IA ou sem texto de origem, dizendo por quê", async () => {
        ai.available = false
        expect((await load()).unavailable).toContain("desligada")
        expect((await suggest({}, op(), 409)).code).toBe("AI_UNAVAILABLE")
        ai.available = true
        await CampaignModel.updateOne({ _id: world.id }, { $set: { description: "" } })
        expect((await suggest({}, op(), 409)).code).toBe("SOURCE_MISSING")
        expect(ai.generate).not.toHaveBeenCalled()
    })

    it("a geração de um processo que caiu vira falha", async () => {
        await save()
        await presentations().updateOne({ _id: world.id }, { $set: { job: { operation: op(), round: 1, synopsis: "", style: "", sent: true, until: Date.now() - 1 } } })
        expect(await expirePresentations()).toBe(1)
        expect(await load()).toMatchObject({ generation: null, failure: expect.stringContaining("interrompida") })
    })
})
