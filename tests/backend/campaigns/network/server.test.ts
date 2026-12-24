import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignModel } from "@/features/campaigns/models"
import { JournalEntries, JournalVersions, type JournalEntryDoc } from "@/features/campaigns/models/journal"
import { JournalMoments } from "@/features/campaigns/models/journal-moments"
import { plays } from "@/features/campaigns/models/plays"
import { Npcs } from "@/features/campaigns/models/preparation"
import { sessions } from "@/features/campaigns/models/recordings"
import { inputOf } from "@/features/campaigns/server/structure/sheets"
import { addEntry, addNpc, editEntry, journal, party, read, setupWorld, world } from "../world/fixture"
import { audit, publish, storage, U } from "../world/mocks"
import { addLink, addNight, between, buildIntrigue, graph, master, network, patchLink, revisionOf } from "./fixture"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => [U.gm, U.A, U.B] }))

setupWorld()
beforeEach(async () => {
    await Promise.all([JournalEntries.deleteMany({}), JournalVersions.deleteMany({}), JournalMoments.deleteMany({}), plays().deleteMany({}), sessions().deleteMany({})])
})
const doc = async (id: string) => (await JournalEntries.findById(id).lean<JournalEntryDoc>())!
const titles = (dto: { nodes: { title: string }[] }) => dto.nodes.map((node) => node.title).sort()
const only = (memberId: string) => ({ mode: "members", memberIds: [memberId] })

describe("a trajetória de um antagonista", () => {
    it("mostra a facção e o informante, registra a mudança de lado e compara antes e depois", async () => {
        const first = await addNight(1, { shared: true })
        const second = await addNight(8, { shared: true })
        const { strahd, cult, spy, duke } = await buildIntrigue()
        await addLink(strahd, cult, { type: "membership", label: "sumo sacerdote", since: first.playId })
        const ally = await addLink(spy, strahd, { type: "alliance", label: "informante de", context: "Passa os planos do duque.", since: first.playId })
        const [from, key] = ally.link!.split(":") as [string, string]
        await read(network(`links/${from}/${key}/change`, "POST", { id: randomUUID(), session: second.playId, to: duke, type: "alliance", label: "informante de" }, { rev: await revisionOf(spy) }), 201)

        const now = await graph()
        expect(between(now, spy, strahd)).toMatchObject([{ type: "alliance", ended: true, since: { session: first.playId }, until: { session: second.playId } }])
        expect(between(now, spy, duke)).toMatchObject([{ type: "alliance", ended: false, since: { session: second.playId } }])
        const before = await graph(U.gm, `at=${first.playId}`)
        expect(before).toMatchObject({ at: first.playId, canEdit: false })
        expect(between(before, spy, strahd)).toMatchObject([{ ended: false, until: null, context: "Passa os planos do duque." }])
        expect(between(before, spy, duke)).toEqual([])
        expect(now.sessions.map((session) => session.title)).toEqual(["Noite 1", "Noite 8"])

        // O jogador compara as mesmas sessões pelas gravações que ouve.
        const player = await graph(U.A, `at=${first.recordingId}`)
        expect(between(player, spy, strahd)).toMatchObject([{ ended: false, since: { session: first.recordingId, link: expect.stringContaining(first.recordingId!) } }])
        expect(between(player, spy, duke)).toEqual([])
    })

    it("mostra a situação da época, e nenhuma quando não há época", async () => {
        const night = await addNight(1)
        const { strahd } = await buildIntrigue({ status: undefined })
        await editEntry(strahd, 1, { title: "Strahd", body: "", status: "dead", visibility: party })
        expect((await graph()).nodes.find((node) => node.id === strahd)!.status).toBe("dead")
        expect((await graph(U.gm, `at=${night.playId}`)).nodes.find((node) => node.id === strahd)!.status).toBeNull()
        const now = { kind: "npc" as const, happened: true, made: {}, draft: { ...(await doc(strahd)).draft, status: "alive" as const } }
        await JournalMoments.create({ campaignId: world.id, entryId: strahd, session: "s1", startedAt: night.startedAt, now, before: null, publication: null, readers: [], closed: false })
        expect((await graph(U.gm, `at=${night.playId}`)).nodes.find((node) => node.id === strahd)!.status).toBe("alive")
    })

    it("liga pelo local e por com quem está, só para leitura", async () => {
        const place = await addEntry({ kind: "location", title: "Castelo", body: "", visibility: party })
        const holder = await addEntry({ title: "Strahd", body: "", visibility: party, details: { location: place.id, shared: ["location"] } })
        const item = await addEntry({ kind: "item", title: "Tomo", body: "", visibility: party, details: { holder: holder.id, shared: [] } })
        expect((await graph()).links.map(({ from, to, detail }) => [from, to, detail])).toEqual([[holder.id, place.id, "location"], [item.id, holder.id, "holder"]])
        expect((await graph(U.A)).links.map(({ detail }) => detail)).toEqual(["location"])
        await patchLink(`${item.id}:detail-holder`, { label: "x" }, 404)
    })

    it("avisa o mestre de possíveis duplicatas sem juntar ninguém", async () => {
        const a = await addEntry({ title: "Vasili", body: "", aliases: [{ name: "Conde", secret: true }], visibility: party })
        const b = await addEntry({ kind: "character", title: "Conde", body: "", visibility: party })
        const dto = await graph()
        expect(dto.nodes.map((node) => node.master!.twins)).toEqual([[b.id], [a.id]])
        const player = JSON.stringify(await graph(U.A))
        expect(player).not.toContain("twins")
        expect(JSON.parse(player).nodes[0].aliases).toEqual([])
    })
})

describe("privacidade", () => {
    it("não deixa vestígio do que é secreto, e cada jogador recebe só o dele", async () => {
        const unheard = await addNight(1, { shared: false, title: "Noite secreta" })
        const { strahd, cult, spy } = await buildIntrigue()
        const patron = (await addEntry({ title: "Baronesa Oculta", body: "", visibility: master })).id
        const forA = (await addEntry({ title: "Contato de A", body: "", visibility: only(world.a) })).id
        await addLink(strahd, cult, { type: "secret", label: "SEGREDO-VINCULO", context: "SEGREDO-CONTEXTO", hidden: true })
        // O intermediário é secreto: nem ele, nem as duas pontas dele.
        await addLink(strahd, patron, { type: "influence", label: "manda em" })
        await addLink(patron, spy, { type: "influence", label: "paga" })
        const shown = await addLink(spy, cult, { type: "debt", label: "deve ouro a", since: unheard.playId })
        await addLink(strahd, forA, { label: "conhece" })

        for (const user of [U.A, U.B]) {
            const dto = await graph(user)
            const raw = JSON.stringify(dto)
            for (const secret of ["SEGREDO", "Baronesa", patron, unheard.playId, unheard.recordingId!, "Noite secreta", "hidden", "master", "revision"]) expect(raw).not.toContain(secret)
            expect(dto).toMatchObject({ canEdit: false, sessions: [] })
            // A sessão que ele não conhece não aparece nem como número.
            expect(dto.links.find((link) => link.id === shown.link)).toMatchObject({ since: null, ended: false })
        }
        expect(titles(await graph(U.A))).toContain("Contato de A")
        expect((await graph(U.A)).links).toHaveLength(2)
        expect(JSON.stringify(await graph(U.B))).not.toContain(forA)
        expect((await graph(U.B)).links).toHaveLength(1)
        await read(network(`?at=${unheard.playId}`, "GET", undefined, { as: U.A }), 404)

        // "Ver como jogador" é a mesma leitura.
        expect(await graph(U.gm, `as=${world.a}`)).toEqual(await graph(U.A))
        expect(await graph(U.gm, `as=${world.b}`)).toEqual(await graph(U.B))
        await read(network(`?as=${world.a}`, "GET", undefined, { as: U.B }), 403)
    })

    it("ocultar depois de publicar tira o vínculo da leitura e fecha as épocas", async () => {
        const { strahd, cult } = await buildIntrigue()
        const link = (await addLink(strahd, cult, { type: "membership" })).link!
        const { publication } = await doc(strahd)
        const layer = { kind: "npc" as const, happened: true, made: {}, draft: (await doc(strahd)).draft }
        await JournalMoments.create({ campaignId: world.id, entryId: strahd, session: "s1", startedAt: 1, now: layer, before: null, publication, readers: [world.a], closed: false })
        expect((await graph(U.A)).links).toHaveLength(1)
        await patchLink(link, { hidden: true })
        expect((await graph(U.A)).links).toEqual([])
        expect((await JournalMoments.findOne({ entryId: strahd }).lean())!.closed).toBe(true)
        expect(JSON.stringify(await read(journal(`entries/${strahd}`, "GET", undefined, { as: U.A })))).not.toContain(cult)
        await patchLink(link, { hidden: false })
        expect((await graph(U.A)).links).toHaveLength(1)
    })

    it("esconde o apelido secreto e os links do contexto", async () => {
        const { strahd, cult } = await buildIntrigue()
        await editEntry(strahd, 1, { title: "Strahd", body: "", aliases: [{ name: "Vasili", secret: true }], visibility: party })
        await addLink(strahd, cult, { label: "Vasili serve", context: "Vasili fundou o culto." })
        expect(JSON.stringify(await graph(U.A))).not.toContain("Vasili")
        expect((await graph()).links[0]).toMatchObject({ context: "Vasili fundou o culto." })
    })

    it("não entrega o apelido secreto de quem o contexto cita, nem o que virou secreto depois", async () => {
        const { strahd, cult } = await buildIntrigue()
        const baron = await addEntry({ title: "Barão", body: "", aliases: [{ name: "Corvo", secret: true }], visibility: party })
        const hidden = await addEntry({ title: "Baronesa", body: "", aliases: [{ name: "Viúva", secret: true }], visibility: master })
        const menu = `[Corvo](#diario:npc:${baron.id})`
        await addLink(cult, strahd, { label: menu, context: `Obedece a ${menu}, a [Viúva](#diario:npc:${hidden.id}) e a [Lobo](#diario:npc:${baron.id}).` })
        expect((await graph(U.A)).links[0]).toMatchObject({ label: "[oculto]", context: "Obedece a Barão, a [oculto] e a Lobo." })
        // A cópia gravada já sai limpa: não depende da leitura.
        expect(JSON.stringify((await doc(cult)).publication!.relations)).not.toMatch(/Corvo|Viúva/)
        await editEntry(baron.id, 1, { title: "Barão", body: "", aliases: [{ name: "Corvo", secret: true }, { name: "Lobo", secret: true }], visibility: party })
        const raw = JSON.stringify(await graph(U.A))
        expect((await graph(U.A)).links[0]).toMatchObject({ context: "Obedece a Barão, a [oculto] e a Barão." })
        for (const secret of ["Corvo", "Lobo", "Viúva", hidden.id, "#diario"]) expect(raw).not.toContain(secret)
        expect(JSON.stringify(await read(journal(`entries/${cult}`, "GET", undefined, { as: U.A })))).not.toContain("Corvo")
    })

    it.each([
        ["imagem", (id: string) => `![Corvo](#diario:npc:${id})`],
        ["imagem por referência", (id: string) => `![Corvo][r]\n\n[r]: #diario:npc:${id}`],
        ["imagem que embute um link", (id: string) => `![[Corvo](#diario:npc:${id})](#diario:npc:${"a".repeat(24)})`],
        ["imagem externa que embute um link", (id: string) => `![[Corvo](#diario:npc:${id})](https://exemplo.com/a.png)`],
    ])("nem pelo texto alternativo de uma %s", async (_form, write) => {
        const { strahd, cult } = await buildIntrigue()
        const baron = await addEntry({ title: "Barão", body: "", visibility: party })
        const aliases = [{ name: "Corvo", secret: true }]
        await addLink(cult, strahd, { context: `Obedece a ${write(baron.id)}` })
        // Virou secreto depois de publicado: a leitura ainda sabe de quem é o nome.
        await editEntry(baron.id, 1, { title: "Barão", body: "", aliases, visibility: party })
        const [link] = (await graph(U.A)).links
        expect(link!.context.trim()).toBe("Obedece a Barão")
        // Publicado já sendo secreto: a cópia gravada sai limpa.
        await patchLink(link!.id, { context: `Hoje obedece a ${write(baron.id)}` })
        expect(JSON.stringify((await doc(cult)).publication!.relations)).not.toContain("Corvo")
        expect((await graph(U.A)).links[0]!.context.trim()).toBe("Hoje obedece a Barão")
    })

    it("a prévia de jogador pede o retrato que ele recebe", async () => {
        const npc = await addNpc("Strahd")
        await Npcs.updateOne({ _id: npc.id }, { $set: { portraitKey: "retrato-antigo" } })
        const { id } = await addEntry({ title: "Strahd", body: "", visibility: party, subject: { kind: "npc", id: npc.id } })
        const copy = (await doc(id)).publication!.subject!.portraitKey!
        await Npcs.updateOne({ _id: npc.id }, { $set: { portraitKey: "retrato-novo" } })
        const portrait = async (as: string, query = "") => {
            storage.getFileObject.mockClear()
            const { status } = await journal(`entries/${id}/portrait${query}`, "GET", undefined, { as })
            return [status, (storage.getFileObject.mock.calls as unknown[][])[0]?.[0]]
        }
        const url = (dto: { nodes: { id: string; portraitUrl: string | null }[] }) => dto.nodes.find((node) => node.id === id)!.portraitUrl!
        expect(url(await graph(U.gm, `as=${world.a}`))).toBe(`${url(await graph(U.A))}?as=${world.a}`)
        expect(await portrait(U.gm)).toEqual([200, "retrato-novo"])
        expect(await portrait(U.gm, `?as=${world.a}`)).toEqual([200, copy])
        expect(await portrait(U.A)).toEqual([200, copy])
        expect(await portrait(U.A, `?as=${world.b}`)).toEqual([403, undefined])
        expect(await portrait(U.gm, `?as=${"f".repeat(24)}`)).toEqual([404, undefined])
    })
})

describe("entrada pendente", () => {
    /** Uma edição que os jogadores ainda não receberam. */
    const pend = (id: string, set: Record<string, unknown>) => JournalEntries.updateOne({ _id: id }, { $set: { dirty: true, ...set } })

    it("leva aos jogadores só o vínculo alterado", async () => {
        const { strahd, cult, spy } = await buildIntrigue()
        const link = (await addLink(strahd, cult, { type: "membership" })).link!
        const relations = [...(await doc(strahd)).draft.relations, { entryId: spy, label: "NAO-SALVO" }]
        await pend(strahd, { "draft.body": "TEXTO-PENDENTE", "draft.relations": relations })
        await patchLink(link, { type: "rivalry" })
        const saved = await doc(strahd)
        expect(saved).toMatchObject({ dirty: true, draft: { body: "TEXTO-PENDENTE" }, publication: { body: "", relations: [{ type: "rivalry" }] } })
        expect(saved.publication!.relations).toHaveLength(1)
        await read(network(`links/${link.replace(":", "/")}`, "DELETE", undefined, { rev: saved.revision }))
        expect((await graph(U.A)).links).toEqual([])
    })

    it("oculta o vínculo mesmo quando o texto pendente é recusado", async () => {
        const { strahd, cult } = await buildIntrigue()
        const link = (await addLink(strahd, cult, { type: "membership" })).link!
        // O título que os jogadores leem virou apelido secreto: nenhuma cópia nova é aceita até o mestre salvar.
        await pend(strahd, { "draft.title": "O Conde", "draft.aliases": [{ name: "Strahd", secret: true }] })
        await patchLink(link, { hidden: true })
        expect(await doc(strahd)).toMatchObject({ dirty: true, publication: { title: "Strahd", relations: [] } })
        expect((await graph(U.A)).links).toEqual([])
    })
})

describe("escrita", () => {
    it("repetir o pedido não duplica, e cada mudança vira versão, auditoria só com ids e aviso", async () => {
        const { strahd, cult } = await buildIntrigue()
        const body = { id: randomUUID(), from: strahd, to: cult, type: "membership", label: "sumo sacerdote" }
        vi.clearAllMocks()
        const saved = await read(network("links", "POST", body, { rev: 1 }), 201)
        expect(saved).toEqual({ link: `${strahd}:${body.id}`, revision: 2 })
        expect(await read(network("links", "POST", body, { rev: 1 }), 201)).toEqual(saved)
        expect((await doc(strahd)).draft.relations).toHaveLength(1)
        expect(audit).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(audit.mock.calls)).toContain(body.id)
        expect(JSON.stringify(audit.mock.calls)).not.toContain("sumo sacerdote")
        expect(publish).toHaveBeenCalled()
        expect(JSON.stringify(publish.mock.calls)).not.toContain("sumo sacerdote")
        await patchLink(saved.link, { doubtful: true })
        expect(await JournalVersions.countDocuments({ entryId: strahd })).toBe(2)
        await read(network(`links/${strahd}/${body.id}`, "PATCH", { label: "x" }, { rev: 1 }), 409)
    })

    it("guarda mais de um vínculo no par, encerra, reabre e exclui", async () => {
        const [first, second] = [await addNight(1), await addNight(2)]
        const { strahd, spy } = await buildIntrigue()
        const kin = (await addLink(strahd, spy, { type: "kinship", mutual: true })).link!
        const debt = (await addLink(strahd, spy, { type: "debt", since: second.playId })).link!
        await patchLink(debt, { until: first.playId }, 400)
        await patchLink(debt, { until: second.playId })
        expect(between(await graph(), strahd, spy).map((link) => [link.type, link.mutual, link.ended])).toEqual([["kinship", true, false], ["debt", false, true]])
        await read(network(`links/${debt.replace(":", "/")}/change`, "POST", { id: randomUUID(), session: second.playId }, { rev: await revisionOf(strahd) }), 409)
        await patchLink(debt, { until: null })
        expect(between(await graph(), strahd, spy)[1]).toMatchObject({ ended: false, since: { session: second.playId } })
        await read(network(`links/${kin.replace(":", "/")}`, "DELETE", undefined, { rev: await revisionOf(strahd) }))
        expect((await graph()).links.map((link) => link.id)).toEqual([debt])
    })

    it("recusa jogador, outra campanha, campanha arquivada e referências inválidas", async () => {
        const { strahd, cult } = await buildIntrigue()
        const body = { id: randomUUID(), from: strahd, to: cult }
        await read(network("links", "POST", body, { as: U.A }), 403)
        await read(network("links", "POST", body, { campaign: world.other }), 404)
        await read(network("links", "POST", { ...body, to: strahd }), 400)
        await read(network("links", "POST", { ...body, to: "f".repeat(24) }), 400)
        await read(network("links", "POST", { ...body, since: randomUUID() }), 400)
        await read(network("links", "POST", { ...body, type: "inventada" }), 400)
        await read(network("", "GET", undefined, { as: "a00000000000000000000009" }), 404)
        await read(network(`links?as=${world.a}`, "POST", body), 400)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        await read(network("links", "POST", body), 409)
        expect(await graph()).toMatchObject({ canEdit: false, nodes: expect.arrayContaining([expect.objectContaining({ title: "Strahd" })]) })
        expect((await doc(strahd)).draft.relations).toEqual([])
    })
})

describe("nenhum caminho apaga o que o vínculo guarda", () => {
    const full = (entryId: string, playId: string) => ({ entryId, id: randomUUID(), label: "sumo sacerdote", type: "membership", mutual: true, context: "Fundou o culto.", doubtful: true, since: { kind: "play", playId, at: null, lineId: null }, until: { kind: "play", playId, at: null, lineId: null } })

    it("editor, restauração e estruturação", async () => {
        const { playId } = await addNight(1)
        const { strahd, cult } = await buildIntrigue()
        const relations = [full(cult, playId), { entryId: cult, label: "antiga" }]
        await editEntry(strahd, 1, { title: "Strahd", body: "", visibility: party, relations })
        const draft = await read(journal(`entries/${strahd}/draft`))
        expect(draft.relations).toEqual(relations)
        // Salvar o que o editor recebeu não cria versão nem muda a cópia dos jogadores.
        const saved = await doc(strahd)
        await editEntry(strahd, 2, { title: "Strahd", body: "", visibility: party, relations: draft.relations })
        expect((await doc(strahd)).publication!.version).toBe(saved.publication!.version)
        expect(await JournalVersions.countDocuments({ entryId: strahd })).toBe(1)
        expect(inputOf(await doc(strahd)).relations).toEqual(relations)

        await editEntry(strahd, 3, { title: "Strahd", body: "", visibility: party, relations: [{ ...relations[0], hidden: true }] })
        const version = (await JournalVersions.find({ entryId: strahd }).sort({ version: -1 }).lean())[0]!.version
        await read(journal(`entries/${strahd}/versions/${version}/restore`, "POST", {}, { rev: 4 }))
        // O que hoje é só do mestre não volta aos jogadores com a versão antiga.
        expect((await doc(strahd)).draft.relations).toMatchObject([{ ...relations[0], hidden: true }, relations[1]!])
        expect((await doc(strahd)).publication!.relations).toEqual([relations[1]])
    })

    it("relação antiga salva de novo continua igual", async () => {
        const { strahd, cult } = await buildIntrigue()
        await editEntry(strahd, 1, { title: "Strahd", body: "", visibility: party, relations: [{ entryId: cult, label: "serve" }] })
        expect((await doc(strahd)).draft.relations).toEqual([{ entryId: cult, label: "serve" }])
        const link = (await graph()).links[0]!
        expect(link).toMatchObject({ key: cult, type: null, since: null })
        await patchLink(link.id, { type: "influence" })
        expect((await doc(strahd)).draft.relations).toEqual([{ entryId: cult, label: "serve", type: "influence" }])
    })
})
