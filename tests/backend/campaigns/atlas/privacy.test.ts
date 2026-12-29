import mongoose from "mongoose"
import { afterEach, describe, expect, it, vi } from "vitest"
import { entryLink } from "@/features/campaigns/journal/links"
import { Atlases, AtlasJourneys, AtlasMarks, AtlasNodes } from "@/features/campaigns/models/atlas"
import { MapAssets } from "@/features/campaigns/models/maps"
import { joinByInvite, rotateInvite } from "@/features/campaigns/server/invites"
import { imageRef } from "@/features/campaigns/server/atlas/view"
import { removeMember } from "@/features/campaigns/server/members"
import { setExposure } from "@/features/campaigns/server/scene-prep/commands"
import { MemberModel } from "@/features/campaigns/models"
import { addEntry, editEntry, read, setupWorld, world } from "../world/fixture"
import { publish, storage, U } from "../world/mocks"
import { addJourney, addMap, addMark, addPlace, addLocation, atlas, buildRegion, card, imageOf, mapOf, master, overview, party, patchPlace, stop } from "./fixture"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => [U.gm, U.A, U.B] }))

setupWorld()
afterEach(() => vi.restoreAllMocks())

/** Tudo o que um jogador recebe do atlas, em texto. */
async function everything(as: string) {
    const list = await overview(as)
    const maps = await Promise.all(list.places.map((place) => mapOf(place.id, as)))
    const cards = await Promise.all(list.places.map((place) => card(place.entryId, as)))
    return JSON.stringify([list, maps, cards])
}

describe("o que o jogador recebe do atlas", () => {
    it("ponto público com entrada secreta não aparece em lugar nenhum", async () => {
        const { places } = await buildRegion()
        const secret = await addLocation("Cripta de Strahd")
        await addMark(places.region, { entryId: secret.id, points: [{ x: 777.25, y: 555.75 }], visibility: party })
        const text = await everything(U.A)
        for (const leak of ["Cripta", secret.id, "777.25", "555.75"]) expect(text).not.toContain(leak)
        const mark = (await mapOf(places.region)).marks.find((item) => item.entryId === secret.id)!
        expect(mark).toMatchObject({ title: "Cripta de Strahd", master: { entryHidden: true } })
    })

    it("marca só do mestre e lugar só do mestre somem, e a imagem, as cenas e os ids do mapa não saem", async () => {
        const { places, maps } = await buildRegion()
        await addMark(places.city, { shape: "path", label: "Túnel secreto", points: [{ x: 611.25, y: 1 }, { x: 622, y: 2 }] })
        await patchPlace(places.cellar, { visibility: master })
        const text = await everything(U.A)
        for (const leak of ["Túnel", "611.25", "Porão", places.cellar, "master", "sceneIds", maps.city.mapId, maps.city.versionId, maps.city.assetId, "suggest", "mapa/"]) expect(text).not.toContain(leak)
        expect((await mapOf(places.tavern)).marks[0]!.master).toMatchObject({ placeHidden: true, entryHidden: false })
        const unknown = await read(atlas(`nodes/${"f".repeat(24)}`, "GET", undefined, { as: U.A }), 404)
        expect(await read(atlas(`nodes/${places.cellar}`, "GET", undefined, { as: U.A }), 404)).toEqual(unknown)
    })

    it("com o pai oculto, o filho sobe sem indicar que falta algo", async () => {
        const { places } = await buildRegion()
        await patchPlace(places.city, { visibility: master })
        const { places: seen } = await overview(U.A)
        expect(seen.map((place) => [place.id, place.parentId])).toEqual([[places.region, null], [places.tavern, places.region], [places.cellar, places.tavern]])
        expect(JSON.stringify(seen)).not.toContain(places.city)
    })

    it("cada jogador vê só o que foi liberado para ele", async () => {
        const { places } = await buildRegion()
        const only = { mode: "members", memberIds: [world.a] }
        const den = await addLocation("Covil", { visibility: only })
        await addMark(places.region, { entryId: den.id, visibility: party })
        expect((await mapOf(places.region, U.A)).marks.map((mark) => mark.title)).toContain("Covil")
        expect(JSON.stringify(await mapOf(places.region, U.B))).not.toContain("Covil")
    })

    it("quem sai e volta por convite não recupera nada do que o atlas mostrava só a ele", async () => {
        const { entries, places } = await buildRegion()
        const both = { mode: "members", memberIds: [world.a, world.b] }
        const den = await addLocation("Covil", { visibility: party })
        const denPlace = await addPlace({ entryId: den.id, parentId: places.region, point: { x: 640, y: 480 } })
        await patchPlace(denPlace.id, { visibility: both })
        await addMark(places.region, { shape: "path", label: "Trilha de Bia", points: [{ x: 1, y: 1 }, { x: 2, y: 2 }], visibility: both })
        await addJourney({ name: "Fuga de Bia", visibility: both, stops: [stop(entries.city.id), stop(entries.region.id)] })
        await Atlases.updateOne({ campaignId: world.id }, { $push: { withheld: { entryId: "f".repeat(24), visibility: both } } })
        expect(await everything(U.A)).toContain("Fuga de Bia")
        const revisions = async () => (await Promise.all([AtlasNodes.findById(denPlace.id), AtlasMarks.findOne({ label: "Trilha de Bia" }), AtlasJourneys.findOne({ name: "Fuga de Bia" })])).map((doc) => doc!.revision)
        const before = await revisions()

        await removeMember(world.id, U.A)
        await joinByInvite((await rotateInvite(world.id, U.gm)).token, U.A)

        const text = await everything(U.A)
        for (const leak of ["Covil", "Trilha de Bia", "Fuga de Bia"]) expect(text).not.toContain(leak)
        // Quem ficou continua vendo, e a edição aberta em outra janela vira conflito em vez de devolver o acesso.
        expect(await everything(U.B)).toContain("Trilha de Bia")
        expect(await revisions()).toEqual(before.map((revision) => revision + 1))
        expect((await Atlases.findOne({ campaignId: world.id }))!.withheld.map(({ visibility }) => visibility.memberIds)).toEqual([[world.b]])
    })

    it("a parada oculta some, as outras são renumeradas e o desvio não é desenhado", async () => {
        const { entries, places } = await buildRegion()
        const port = await addLocation("Porto", { visibility: party })
        const lair = await addLocation("Covil oculto")
        await addPlace({ entryId: lair.id, parentId: places.region, point: { x: 640.25, y: 480 } })
        await addMark(places.region, { entryId: port.id, points: [{ x: 900, y: 100 }], visibility: party })
        const stops = [stop(entries.city.id), stop(lair.id), stop(port.id)]
        await addJourney({ visibility: party, stops, traces: [{ nodeId: places.region, from: stops[0]!.id, to: stops[1]!.id, points: [{ x: 451.25, y: 333 }] }] })
        const route = (await mapOf(places.region, U.A)).routes[0]!
        expect(route.stops.map((item) => item.numbers)).toEqual([[1], [2]])
        // Ninguém foi direto de Vallaki ao Porto.
        expect(route.lines).toEqual([])
        const text = await everything(U.A)
        for (const leak of ["Covil", lair.id, "640.25", "451.25", "traces", "dismissed"]) expect(text).not.toContain(leak)
        expect((await mapOf(places.region)).routes[0]!.stops).toHaveLength(3)
    })

    it("tirar do atlas um lugar oculto não revela o ponto nem a parada que sobraram", async () => {
        const { entries, places } = await buildRegion()
        await patchPlace(places.cellar, { visibility: { mode: "members", memberIds: [world.b] } })
        const extra = await addMark(places.city, { entryId: entries.cellar.id, points: [{ x: 733.25, y: 41 }], visibility: party })
        await addJourney({ visibility: party, stops: [stop(entries.city.id), stop(entries.cellar.id)] })
        const before = await everything(U.A)
        for (const leak of ["Porão", entries.cellar.id, "733.25"]) expect(before).not.toContain(leak)
        publish.mockClear()
        const revision = (await overview()).places.find((place) => place.id === places.cellar)!.master!.revision
        await read(atlas(`nodes/${places.cellar}`, "DELETE", undefined, { rev: revision }))
        expect(await everything(U.A)).toBe(before)
        // Quem via o lugar continua vendo o que sobrou dele, e só essa pessoa e o mestre são avisados.
        expect(await everything(U.B)).toContain("733.25")
        expect(publish.mock.calls.find(([, event]) => event === "campaigns.atlas.changed")![0]).toHaveLength(2)
        expect((await mapOf(places.city)).marks.find((mark) => mark.id === extra.id)!.master).toMatchObject({ placeHidden: true })
        // De volta ao atlas, quem o vê é decidido nele.
        const back = await addPlace({ entryId: entries.cellar.id, parentId: places.tavern })
        expect(await everything(U.B)).not.toContain("733.25")
        await patchPlace(back.id, { visibility: party })
        expect(await everything(U.A)).toContain("733.25")
    })

    it.each([
        ["o mapa", async (city: string) => JSON.stringify(await mapOf(city, U.A))],
        ["as viagens", async () => JSON.stringify(await overview(U.A))],
    ])("a remoção confirmada no meio da leitura não revela o que sobrou: %s", async (_name, look) => {
        const { entries, places } = await buildRegion()
        await patchPlace(places.cellar, { visibility: master })
        await addMark(places.city, { entryId: entries.cellar.id, points: [{ x: 733.25, y: 41 }], visibility: party })
        await addJourney({ visibility: party, stops: [stop(entries.city.id), stop(entries.cellar.id)] })
        const before = await look(places.city)
        const revision = (await overview()).places.find((place) => place.id === places.cellar)!.master!.revision
        // A leitura vê a retenção de antes; o lugar sai do atlas; só então ela procura os lugares.
        const exec = mongoose.Query.prototype.exec
        let withheldRead = () => {}
        const withheldSeen = new Promise<void>((resolve) => (withheldRead = resolve))
        let removed = false
        vi.spyOn(mongoose.Query.prototype, "exec").mockImplementation(async function (this: mongoose.Query<unknown, unknown>) {
            if (this.model === (Atlases as unknown) && !removed) {
                const found = await exec.call(this)
                withheldRead()
                return found
            }
            if (this.model === (AtlasNodes as unknown) && !removed) {
                await withheldSeen
                removed = true
                await read(atlas(`nodes/${places.cellar}`, "DELETE", {}, { rev: revision }))
            }
            return exec.call(this)
        })
        const during = await look(places.city)
        expect(removed).toBe(true)
        expect(await AtlasNodes.exists({ _id: places.cellar })).toBeNull()
        expect(during).toBe(before)
        for (const leak of ["Porão", entries.cellar.id, "733.25"]) expect(during).not.toContain(leak)
    })

    it("uma rota só com paradas ocultas não é anunciada, nem a que é só do mestre", async () => {
        const { entries } = await buildRegion()
        const lair = await addLocation("Covil oculto")
        await addJourney({ name: "Rastro", visibility: party, stops: [stop(lair.id)] })
        await addJourney({ name: "Plano", kind: "planned", stops: [stop(entries.city.id)] })
        expect((await overview(U.A)).journeys).toEqual([])
        expect((await overview()).journeys.map((item) => item.kind)).toEqual(["traveled", "planned"])
    })

    it("o cartão traz NPCs, missões e acontecimentos visíveis, e nada mais", async () => {
        const { entries } = await buildRegion()
        const owner = await addEntry({ title: "Urwin", visibility: party, details: { location: entries.tavern.id, shared: ["location"] } })
        await addEntry({ title: "Espião", details: { location: entries.tavern.id } })
        const hint = await addEntry({ title: "Guarda", visibility: party, details: { location: entries.tavern.id } })
        const link = `[Estalagem](${entryLink("location", entries.tavern.id)})`
        await addEntry({ kind: "quest", title: "Vinho sumido", body: link, visibility: party })
        await addEntry({ kind: "event", title: "Emboscada", body: link })
        const mine = await card(entries.tavern.id)
        expect(mine.npcs.map((npc) => npc.title).sort()).toEqual(["Espião", "Guarda", "Urwin"])
        expect(mine.quests.map((quest) => quest.title)).toEqual(["Vinho sumido"])
        expect(mine.events.map((event) => event.title)).toEqual(["Emboscada"])
        const theirs = await card(entries.tavern.id, U.A)
        expect(theirs.npcs.map((npc) => npc.id)).toEqual([owner.id])
        expect(theirs.npcs.map((npc) => npc.id)).not.toContain(hint.id)
        expect(theirs).toMatchObject({ quests: [{ title: "Vinho sumido" }], events: [] })
        expect(theirs.master).toBeUndefined()
    })
})

describe("imagem do lugar", () => {
    const image = (id: string, as: string, versionId: string, query = "") => atlas(`nodes/${id}/image?v=${imageRef(versionId)}${query}`, "GET", undefined, { as })

    it("o jogador só recebe a imagem dele, e só com a marca “Pode ir aos jogadores”", async () => {
        const { places, maps } = await buildRegion()
        const covered = await addMap({ mapId: maps.city.mapId, covers: maps.city.versionId })
        await patchPlace(places.city, { playerVersionId: covered.versionId })
        // Coberta, mas ainda não conferida.
        for (const query of ["", "&thumbnail=1"]) expect((await image(places.city, U.A, covered.versionId, query)).status).toBe(404)
        expect((await overview()).places.find((place) => place.id === places.city)!.master!.playerImage).toBe("unchecked")
        await MapAssets.updateOne({ _id: covered.assetId }, { $set: { exposure: "master" } })
        expect((await image(places.city, U.A, covered.versionId)).status).toBe(404)
        await MapAssets.updateOne({ _id: covered.assetId }, { $set: { exposure: "players" } })
        const response = await image(places.city, U.A, covered.versionId)
        expect(response.status).toBe(200)
        expect(response.headers.get("Cache-Control")).toContain("no-store")
        expect(storage.getFileObject).toHaveBeenLastCalledWith(covered.key)
        // A miniatura, que abre o mapa, é a da mesma versão.
        expect((await image(places.city, U.A, covered.versionId, "&thumbnail=1")).status).toBe(200)
        expect(storage.getFileObject).toHaveBeenLastCalledWith(covered.key.replace("mapa/", "mini/"))
        expect((await image(places.city, U.gm, maps.city.versionId)).status).toBe(200)
        expect(storage.getFileObject).toHaveBeenLastCalledWith(maps.city.key)
    })

    it("trocada a imagem entre a miniatura e o original, a leitura antiga não recebe a nova", async () => {
        const { places, maps } = await buildRegion()
        const old = maps.city.versionId
        expect((await mapOf(places.city)).image!.key).toBe(imageRef(old))
        expect((await image(places.city, U.gm, old, "&thumbnail=1")).status).toBe(200)
        const next = await addMap({ mapId: maps.city.mapId, covers: old })
        await patchPlace(places.city, { map: imageOf(next) })
        storage.getFileObject.mockClear()
        for (const query of ["", "&thumbnail=1"]) expect((await image(places.city, U.gm, old, query)).status).toBe(404)
        expect((await atlas(`nodes/${places.city}/image`)).status).toBe(404)
        expect(storage.getFileObject).not.toHaveBeenCalled()
        expect((await image(places.city, U.gm, next.versionId)).status).toBe(200)

        // Trocada com o arquivo já aberto.
        const cancel = vi.fn()
        const last = await addMap({ mapId: maps.city.mapId, covers: next.versionId })
        storage.getFileObject.mockImplementationOnce(async () => {
            await patchPlace(places.city, { map: imageOf(last) })
            return { contentType: "image/png", body: new ReadableStream({ cancel }) }
        })
        expect((await image(places.city, U.gm, next.versionId)).status).toBe(404)
        expect(cancel).toHaveBeenCalledOnce()
    })

    it("acesso perdido durante a leitura, outra campanha e estranho recebem 404", async () => {
        const { places, maps } = await buildRegion()
        const { versionId } = maps.city
        storage.getFileObject.mockImplementationOnce(async () => {
            await MemberModel.updateOne({ campaignId: world.id, userId: U.A }, { $set: { status: "removed" } })
            return { contentType: "image/png", body: new Response(new Uint8Array([1])).body }
        })
        expect((await image(places.city, U.A, versionId)).status).toBe(404)
        expect((await atlas(`nodes/${places.city}/image?v=${imageRef(versionId)}`, "GET", undefined, { campaign: world.other })).status).toBe(404)
        expect((await image(places.city, U.admin, versionId)).status).toBe(404)
    })
})

describe("ver como jogador", () => {
    it("é a mesma resposta do próprio jogador, e só o dono pode pedir", async () => {
        const { places, entries } = await buildRegion({ visibility: { mode: "members", memberIds: [world.a] } })
        await addMark(places.region, { label: "Só do mestre" })
        expect(await overview(U.gm, world.a)).toEqual(await overview(U.A))
        expect(await mapOf(places.region, U.gm, world.a)).toEqual(await mapOf(places.region, U.A))
        expect(await read(atlas(`places/${entries.city.id}?as=${world.a}`))).toEqual(await card(entries.city.id, U.A))
        expect((await overview(U.gm, world.b)).places).toEqual([])
        await read(atlas(`?as=${world.b}`, "GET", undefined, { as: U.A }), 403)
        await read(atlas(`?as=${"f".repeat(24)}`), 404)
    })
})

describe("aviso em tempo real", () => {
    const events = () => publish.mock.calls.filter(([, event]) => event === "campaigns.atlas.changed")
    it("o que está oculto não dá sinal ao jogador, e o evento leva só a campanha", async () => {
        const { places } = await buildRegion()
        const secret = await addLocation("Cripta")
        publish.mockClear()
        await addMark(places.region, { entryId: secret.id, visibility: party })
        await addMark(places.region, { label: "Armadilha" })
        for (const [channels] of events()) expect(channels).toHaveLength(1)
        publish.mockClear()
        await addMark(places.region, { label: "Ponte", visibility: { mode: "members", memberIds: [world.a] } })
        expect(events()).toHaveLength(1)
        expect(events()[0]![0]).toHaveLength(2)
        expect(events()[0]![2]).toEqual({ campaignId: world.id })
    })
    /** Quantos jogadores o último pedido avisou: o mestre sempre recebe. */
    const players = async (write: () => Promise<unknown>) => {
        publish.mockClear()
        await write()
        expect(events()).toHaveLength(1)
        return (events()[0]![0] as string[]).length - 1
    }
    it("uma viagem compartilhada só com paradas secretas não dá sinal ao ser criada, editada ou apagada", async () => {
        const { entries } = await buildRegion()
        const lair = await addLocation("Covil oculto")
        let id = ""
        expect(await players(async () => ({ id } = await addJourney({ visibility: party, stops: [stop(lair.id)] })))).toBe(0)
        const edit = (rev: number, body: object) => players(() => read(atlas(`journeys/${id}`, "PATCH", body, { rev })))
        expect(await edit(1, { name: "Outro rastro" })).toBe(0)
        expect(await edit(2, { stops: [stop(lair.id), stop(entries.city.id)] })).toBe(2)
        // Quem a via é avisado de que ela sumiu.
        expect(await edit(3, { visibility: { mode: "members", memberIds: [world.a] } })).toBe(1)
        expect(await edit(4, { stops: [stop(lair.id)] })).toBe(1)
        expect(await players(() => read(atlas(`journeys/${id}`, "DELETE", undefined, { rev: 5 })))).toBe(0)
    })
    it("uma edição oculta não dá sinal por causa de outra escrita feita no mesmo momento", async () => {
        const { places } = await buildRegion()
        const lair = await addLocation("Covil oculto")
        const { id } = await addJourney({ visibility: party, stops: [stop(lair.id)] })
        publish.mockClear()
        // A outra aba grava uma marca pública quando esta edição já começou e ainda não disputou o atlas.
        const updateOne = Atlases.updateOne.bind(Atlases)
        vi.spyOn(Atlases, "updateOne").mockImplementationOnce((async (...args: Parameters<typeof updateOne>) => {
            await addMark(places.region, { label: "Ponte", visibility: party })
            return updateOne(...args)
        }) as never)
        await read(atlas(`journeys/${id}`, "PATCH", { name: "Outro rastro" }))
        expect(events().map(([channels]) => (channels as string[]).length)).toEqual([3, 1])
    })
    it("liberar ou recolher a imagem avisa só quem a vê", async () => {
        const { places, maps } = await buildRegion()
        await patchPlace(places.city, { visibility: { mode: "members", memberIds: [world.a] } })
        const mark = (exposure: "master" | "players", map: { mapId: string; versionId: string }) => players(() => setExposure({ campaignId: world.id, userId: U.gm } as never, { target: "map", id: map.mapId, versionId: map.versionId, exposure }))
        expect(await mark("master", maps.city)).toBe(1)
        expect((await mapOf(places.city, U.A)).image).toBeNull()
        expect(await mark("players", maps.city)).toBe(1)
        expect(await mark("players", await addMap())).toBe(0)
    })
    describe("a imagem é liberada enquanto outra aba cria o primeiro lugar", () => {
        const start = async () => {
            const entry = await addLocation("Vallaki", { visibility: party })
            const map = await addMap()
            const first = async () => {
                const { id } = await addPlace({ entryId: entry.id, map: imageOf(map) })
                await patchPlace(id, { visibility: party, playerVersionId: map.versionId })
                return id
            }
            const release = () => setExposure({ campaignId: world.id, userId: U.gm } as never, { target: "map", id: map.mapId, versionId: map.versionId, exposure: "players" })
            expect(await Atlases.countDocuments({ campaignId: world.id })).toBe(0)
            publish.mockClear()
            return { first, release }
        }

        it("o lugar surge no meio da liberação: o jogador é avisado da imagem", async () => {
            const { first, release } = await start()
            const updateOne = Atlases.updateOne.bind(Atlases)
            let id = ""
            // A liberação não encontra atlas; antes de ela gravar, a outra aba cria e libera o lugar, ainda sem imagem.
            vi.spyOn(Atlases, "updateOne").mockImplementationOnce((async (...args: Parameters<typeof updateOne>) => {
                const found = await updateOne(...args)
                expect(found.matchedCount).toBe(0)
                id = await first()
                expect((await mapOf(id, U.A)).image).toBeNull()
                publish.mockClear()
                return found
            }) as never)
            await release()
            expect(events().map(([channels]) => (channels as string[]).length)).toEqual([3])
            expect((await mapOf(id, U.A)).image).not.toBeNull()
            expect(await Atlases.countDocuments({ campaignId: world.id })).toBe(1)
        })

        it("a liberação vem antes: o lugar espera por ela e já surge com a imagem", async () => {
            const { first, release } = await start()
            const write = MapAssets.updateOne.bind(MapAssets)
            const locks = vi.spyOn(Atlases, "updateOne")
            let created: Promise<string> | undefined
            vi.spyOn(MapAssets, "updateOne").mockImplementationOnce((async (...args: Parameters<typeof write>) => {
                created = first()
                // A própria liberação disputou uma vez; a outra aba tentou e teve de tentar de novo.
                await vi.waitFor(() => expect(locks.mock.calls.length).toBeGreaterThan(2))
                return write(...args)
            }) as never)
            await release()
            expect((await mapOf(await created!, U.A)).image).not.toBeNull()
            expect(await Atlases.countDocuments({ campaignId: world.id })).toBe(1)
        })
    })
    it("uma marca compartilhada num mapa que o jogador não recebe não dá sinal", async () => {
        const { places } = await buildRegion()
        const secret = await addLocation("Cripta")
        const crypt = await addPlace({ entryId: secret.id, parentId: places.region, map: imageOf(await addMap()) })
        await patchPlace(crypt.id, { visibility: party })
        const mark = await addMark(crypt.id, { label: "Altar", visibility: party })
        expect(await players(() => read(atlas(`marks/${mark.id}`, "PATCH", { points: [{ x: 9, y: 9 }] })))).toBe(0)
        // O lugar é visível, mas a imagem dele não foi liberada.
        await patchPlace(places.tavern, { playerVersionId: null })
        let shown = ""
        expect(await players(async () => ({ id: shown } = await addMark(places.tavern, { label: "Balcão", visibility: party })))).toBe(0)
        expect(await players(() => read(atlas(`marks/${shown}`, "DELETE")))).toBe(0)
        // Perder um item que se via é um aviso.
        const seen = (await mapOf(places.region)).marks[0]!
        expect(await players(() => read(atlas(`marks/${seen.id}`, "DELETE", undefined, { rev: seen.master!.revision })))).toBe(2)
    })
    it("revelar a entrada depois faz o lugar surgir", async () => {
        const { places } = await buildRegion()
        const secret = await addLocation("Cripta")
        await addPlace({ entryId: secret.id, parentId: places.region, map: imageOf(await addMap()) }).then(({ id }) => patchPlace(id, { visibility: party }))
        expect((await overview(U.A)).places).toHaveLength(4)
        await editEntry(secret.id, secret.revision, { kind: "location", title: "Cripta", body: "", visibility: party })
        expect((await overview(U.A)).places.map((place) => place.title)).toContain("Cripta")
    })
})
