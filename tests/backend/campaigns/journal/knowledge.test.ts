import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import type { EntryKnowledgeDto, JournalKnowledgeDto } from "@/features/campaigns/journal/knowledge"
import type { ChronologyDto, JournalEntryDto, JournalMentionOption, JournalMomentsDto, JournalPreviewDto, JournalSearchDto } from "@/features/campaigns/journal/types"
import { MemberModel } from "@/features/campaigns/models"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { JournalMoments } from "@/features/campaigns/models/journal-moments"
import { JournalKnowledge } from "@/features/campaigns/models/knowledge"
import { Assets } from "@/features/campaigns/models/media"
import { plays } from "@/features/campaigns/models/plays"
import { sessions } from "@/features/campaigns/models/recordings"
import { removeMember } from "@/features/campaigns/server/members"
import { deployment } from "@/lib/integrations/deployment"
import { changeAccount } from "../accounts"
import { addEntry, editEntry, happen, journal, op, party, read, setupWorld, world } from "../world/fixture"
import { audit, publish, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)

setupWorld()

const T = 1_700_000_000_000
const DAY = 86_400_000
const at = (kind: string, id: string, label: string) => `[${label}](#diario:${kind}:${id})`
const get = <R,>(path: string, as = U.A, status = 200) => read(journal(path, "GET", undefined, { as }), status) as Promise<R>
const only = (...ids: string[]) => ({ mode: "members", memberIds: ids })
const grant = (to: string, over: Record<string, unknown> = {}) => ({ to, how: "", session: null, by: [], ...over })
const fact = (text: string, grants: unknown[], over: Record<string, unknown> = {}) => ({ kind: "fact", text, grants, ...over })
const base = (entryId: string) => `entries/${entryId}/knowledge`
const tell = (entryId: string, knowledge: object, over: { release?: number; status?: number; operation?: string } = {}) =>
    read(journal(base(entryId), "POST", { knowledge, release: over.release ?? null }, { operation: over.operation }), over.status ?? 201) as Promise<EntryKnowledgeDto>
const correct = (entryId: string, id: string, rev: number, knowledge: object, status = 200) => read(journal(`${base(entryId)}/${id}`, "PATCH", { knowledge }, { rev }), status)
const revoke = (entryId: string, id: string, rev: number, from: "all" | string[] = "all", status = 200) => read(journal(`${base(entryId)}/${id}/revoke`, "POST", { from }, { rev }), status)
const erase = (entryId: string, id: string, rev: number, status = 200) => read(journal(`${base(entryId)}/${id}`, "DELETE", undefined, { rev }), status)
const known = async (entryId: string, as = U.A) => (await get<JournalEntryDto>(`entries/${entryId}`, as)).knowledge ?? []

async function play(day: number, title = `Sessão ${day}`) {
    const _id = randomUUID()
    await plays().insertOne({ _id, campaignId: world.id, sessionId: null, title, chapter: "", status: "closed", versions: [], current: null, scenes: {}, clues: {}, recordings: [], operations: [], revision: 1, startedAt: T + day * DAY, endedAt: T + day * DAY + 1000, createdBy: U.gm } as never)
    return _id
}
const source = (playId: string) => ({ kind: "play", playId, at: null })

/** Todas as leituras de um jogador, cruas. */
async function everything(as: string, entryIds: string[], terms: string[]) {
    const paths = ["summary", "entries", "chronology", "gallery", "mentions?q=", "state", "notes", ...terms.flatMap((term) => [`search?q=${encodeURIComponent(term)}`, `mentions?q=${encodeURIComponent(term)}`]), ...entryIds.flatMap((id) => ["", "/preview", "/moments", "/knowledge"].map((tail) => `entries/${id}${tail}`))]
    const texts = await Promise.all(paths.map(async (path) => (await journal(path, "GET", undefined, { as })).text()))
    // A busca devolve o próprio termo pedido.
    return texts.join("\n").replace(/"query":"[^"]*"/g, "")
}

describe("conhecimento por pessoa", () => {
    it("dois jogadores veem o mesmo NPC, só um sabe da traição, e revogar tira a informação de todas as leituras", async () => {
        const session = await play(2)
        const cult = await addEntry({ kind: "faction", title: "Culto do Corvo", visibility: only(world.a) })
        const npc = await addEntry({ title: "Mirella", body: "Guia do grupo.", visibility: party, sources: [source(session)] })
        const created = await tell(npc.id, fact(`Ela trai o grupo pelo ${at("faction", cult.id, "Culto do Corvo")}.`, [grant(world.a, { how: "Leu a carta escondida", session, by: [world.a] })], { truth: "true" }))
        const ids = [npc.id, cult.id]
        const terms = ["trai", "carta", "Corvo", "Mirella"]

        const mine = await get<JournalEntryDto>(`entries/${npc.id}`)
        expect(mine.knowledge).toEqual([expect.objectContaining({ kind: "fact", shown: "confirmed", mentions: [expect.objectContaining({ id: cult.id })], discovery: expect.objectContaining({ how: "Leu a carta escondida", who: "you", names: [], session: { id: session, startedAt: T + 2 * DAY } }) })])
        expect((await get<JournalPreviewDto>(`entries/${npc.id}/preview`)).entry.knowledge).toHaveLength(1)
        expect((await get<JournalSearchDto>("search?q=trai")).entries.items).toMatchObject([{ id: npc.id, excerpt: expect.stringContaining("trai o grupo") }])
        expect((await get<ChronologyDto>("chronology")).sessions[0]!.discoveries).toMatchObject([{ entry: { id: npc.id }, knowledge: { text: expect.stringContaining("trai") } }])

        const trace = new RegExp(`trai o|carta|Corvo|${cult.id}|${created.items[0]!.id}|"knowledge"|"truth"|"master"`)
        expect(await everything(U.B, ids, terms)).not.toMatch(trace)
        expect((await get<JournalSearchDto>("search?q=trai", U.B)).entries).toEqual({ hasMore: false, items: [] })
        expect((await get<JournalEntryDto>(`entries/${npc.id}`, U.B)).title).toBe("Mirella")

        await revoke(npc.id, created.items[0]!.id, 1)
        expect(await everything(U.A, [npc.id], ["trai", "carta"])).not.toMatch(/trai o|carta|"knowledge"/)
        // O registro continua com o mestre, com quem a perdeu no histórico.
        expect((await get<EntryKnowledgeDto>(base(npc.id), U.gm)).items[0]).toMatchObject({ grants: [], history: [{ action: "revoke", removed: [world.a] }, { action: "create", added: [world.a] }] })
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/trai|carta|Mirella/)
    })

    it("uma informação falsa chega com o mesmo formato de uma verdadeira, sem nada que a denuncie", async () => {
        const [entry, npc] = [await addEntry({ title: "Barão", visibility: party }), await addEntry({ title: "Estalajadeira" })]
        const grants = [grant(world.a)]
        await tell(entry.id, fact("O barão é um vampiro.", grants, { truth: "true" }))
        const lie = await tell(entry.id, fact("O barão é um lobisomem.", grants, { truth: "false", npcs: [{ entryId: npc.id, stance: "denies", note: "Conhece o segredo" }] }))
        const [real, fake] = await known(entry.id)
        const same = { id: "", text: "", discovery: null }
        expect({ ...fake, ...same }).toEqual({ ...real, ...same })
        expect(await everything(U.A, [entry.id], ["barao"])).not.toMatch(/truth|false,"npcs|Conhece o segredo|Estalajadeira|denies/)
        expect(lie.items.map((item) => item.truth)).toEqual(["true", "false"])
        expect((await get<EntryKnowledgeDto>(base(npc.id), U.gm)).known).toMatchObject([{ entry: { id: entry.id }, stance: "denies", note: "Conhece o segredo" }])
    })

    it("a crença só diz de quem é a quem vê essa pessoa", async () => {
        const [entry, gossip] = [await addEntry({ title: "Moinho", visibility: party }), await addEntry({ title: "Velha Ismark", visibility: only(world.a) })]
        await tell(entry.id, fact("Bruxas moram ali.", [grant("party")], { shown: "belief", believerId: gossip.id }))
        expect((await known(entry.id))[0]!.believer).toMatchObject({ title: "Velha Ismark" })
        expect((await known(entry.id, U.B))[0]).toMatchObject({ shown: "belief", believer: null })
        expect(await everything(U.B, [entry.id], ["bruxas"])).not.toMatch(new RegExp(`Ismark|${gossip.id}`))
    })

    it("a identidade revelada traz o nome só a quem a recebeu, na entrada, na busca e no `@`", async () => {
        const secret = [{ name: "Conde Strahd", secret: true }]
        const entry = await addEntry({ title: "O Viajante", body: "Capa preta.", aliases: secret, visibility: party })
        const created = await tell(entry.id, { kind: "identity", identity: { alias: "conde strahd" }, grants: [grant(world.a)] })
        const found = async (as: string) => [(await get<JournalMentionOption[]>("mentions?q=strahd", as)).map((item) => [item.id, item.alias]), (await get<JournalSearchDto>("search?q=strahd", as)).entries.items.map((item) => item.id)]
        expect(await get<JournalEntryDto>(`entries/${entry.id}`)).toMatchObject({ aliases: ["Conde Strahd"], knowledge: [{ identity: { name: "Conde Strahd", entry: null } }] })
        expect(await found(U.A)).toEqual([[[entry.id, "Conde Strahd"]], [entry.id]])
        expect(await found(U.B)).toEqual([[], []])
        expect(await everything(U.B, [entry.id], ["strahd"])).not.toMatch(/Strahd/)
        await revoke(entry.id, created.items[0]!.id, 1)
        expect(await found(U.A)).toEqual([[], []])
        expect(await everything(U.A, [entry.id], ["strahd"])).not.toMatch(/Strahd/)
    })

    it("renomear a entrada privada por trás da identidade não chega a quem recebeu o nome antigo; só confirmar de novo troca", async () => {
        const secret = await addEntry({ title: "Duque Varn" })
        const entry = await addEntry({ title: "O Viajante", visibility: party })
        const identity = (name?: string) => ({ kind: "identity", identity: { entryId: secret.id, ...(name ? { name } : {}) }, grants: [grant(world.a)] })
        const { items } = await tell(entry.id, identity("Duque Varn"))
        const { revision } = (await editEntry(secret.id, secret.revision, { title: "Duque, líder da conspiração" })) as { revision: number }

        expect((await known(entry.id))[0]!.identity).toEqual({ name: "Duque Varn", entry: null })
        expect((await get<JournalSearchDto>("search?q=conspira")).entries).toEqual({ hasMore: false, items: [] })
        expect((await get<JournalSearchDto>("search?q=varn")).entries.items.map((item) => item.id)).toEqual([entry.id])
        expect(await everything(U.A, [entry.id, secret.id], ["duque", "conspira"])).not.toMatch(/conspiração/)
        expect((await get<EntryKnowledgeDto>(base(entry.id), U.gm)).items[0]).toMatchObject({ identityName: "Duque Varn", identityNow: "Duque, líder da conspiração" })

        // Corrigir outra parte mantém o nome; um nome que o mestre não viu é recusado.
        await correct(entry.id, items[0]!.id, 1, { ...identity("Duque Varn"), text: "Ele mesmo." })
        expect((await known(entry.id))[0]).toMatchObject({ text: "Ele mesmo.", identity: { name: "Duque Varn" } })
        await correct(entry.id, items[0]!.id, 2, identity("Outro nome"), 400)
        // Liberar a entrada com outro nome não troca o que foi revelado, só passa a abrir a entrada.
        await editEntry(secret.id, revision, { title: "Duque, líder da conspiração", visibility: only(world.a) })
        expect((await known(entry.id))[0]!.identity).toMatchObject({ name: "Duque Varn", entry: { id: secret.id } })
        await correct(entry.id, items[0]!.id, 2, identity("Duque, líder da conspiração"))
        expect((await known(entry.id))[0]!.identity).toMatchObject({ name: "Duque, líder da conspiração" })
    })

    it("um apelido secreto escrito no texto sai oculto para quem não o recebeu, e o mestre é avisado antes", async () => {
        const entry = await addEntry({ title: "O Viajante", aliases: [{ name: "Strahd", secret: true }], visibility: party })
        const input = fact("Strahd matou o prefeito.", [grant("party", { how: "Strahd confessou" })])
        const preview = (await read(journal(`${base(entry.id)}/preview`, "POST", { knowledge: input, memberId: world.a }))) as { visible: boolean; item: JournalKnowledgeDto; warnings: string[] }
        expect(preview).toMatchObject({ visible: true, item: { text: "[oculto] matou o prefeito.", discovery: { how: "[oculto] confessou" } }, warnings: [expect.stringContaining("Strahd")] })
        expect(await JournalKnowledge.countDocuments({ campaignId: world.id })).toBe(0)
        await tell(entry.id, input)
        const { id: _shown, ...shown } = (await known(entry.id))[0]!
        const { id: _previewed, ...previewed } = preview.item
        expect({ ...shown, discovery: { ...shown.discovery, at: "" } }).toEqual({ ...previewed, discovery: { ...previewed.discovery, at: "" } })
        expect(await everything(U.A, [entry.id], ["prefeito"])).not.toContain("Strahd")
    })

    it("quem descobriu só tem nome numa informação do grupo todo", async () => {
        const entry = await addEntry({ title: "Cripta", visibility: party })
        await tell(entry.id, fact("Há um alçapão.", [grant("party", { by: [world.a] })]))
        await tell(entry.id, fact("O alçapão tem veneno.", [grant(world.b, { by: [world.a] })]))
        const [group, single] = await known(entry.id, U.B)
        expect(group!.discovery).toMatchObject({ who: "group", names: ["Jogador"] })
        expect(single!.discovery).toMatchObject({ who: null, names: [] })
        expect((await known(entry.id)).map((item) => item.discovery.who)).toEqual(["you"])
    })
})

describe("quem recebe", () => {
    it("a informação sobre uma entrada oculta não chega nem avisa; liberar junto só soma leitores", async () => {
        const entry = await addEntry({ title: "Espião", visibility: only(world.b) })
        publish.mockClear()
        const waiting = await tell(entry.id, fact("Carrega um punhal.", [grant(world.a)]))
        expect(waiting.items[0]!.waiting).toEqual([world.a])
        await get(`entries/${entry.id}`, U.A, 404)
        expect(await everything(U.A, [], ["punhal"])).not.toMatch(/punhal|Espião/)
        expect(publish.mock.calls).toEqual([[[`private-campaigns-u-${U.gm}`], "campaigns.journal.changed", { campaignId: world.id }]])

        const { id } = waiting.items[0]!
        await tell(entry.id, fact("É canhoto.", [grant(world.a)]), { release: entry.revision + 5, status: 409 })
        await tell(entry.id, fact("É canhoto.", [grant(world.a)]), { release: waiting.revision })
        expect((await JournalEntries.findById(entry.id).lean())!.visibility).toMatchObject({ mode: "members", memberIds: [world.b, world.a] })
        expect((await known(entry.id)).map((item) => item.text)).toEqual(["Carrega um punhal.", "É canhoto."])
        expect(id).toBeTruthy()
    })

    it("avisa só quem é afetado: quem ganhou recebe a novidade, quem perdeu descarta o que tinha, sem dizer o quê", async () => {
        const entry = await addEntry({ title: "Ponte", visibility: party })
        publish.mockClear()
        const { items } = await tell(entry.id, fact("Vai cair.", [grant(world.a)]))
        const sent = () => publish.mock.calls.map(([channels, , payload]) => [channels, payload])
        const [gm, ana, bia] = [U.gm, U.A, U.B].map((user) => `private-campaigns-u-${user}`)
        expect(sent()).toEqual([[[gm], { campaignId: world.id }], [[ana], { campaignId: world.id, news: true }]])
        publish.mockClear()
        await correct(entry.id, items[0]!.id, 1, fact("Vai cair.", [grant(world.b)]))
        expect(sent()).toEqual(expect.arrayContaining([[[ana], { campaignId: world.id, revoked: true }], [[bia], { campaignId: world.id, news: true }]]))
        publish.mockClear()
        await correct(entry.id, items[0]!.id, 2, fact("Já caiu.", [grant(world.b)]))
        expect(sent()).toEqual([[[gm], { campaignId: world.id }], [[bia], { campaignId: world.id, revoked: true }]])
    })

    it("quem perdeu a permissão ou a conta não recebe novidade, só a ordem de descartar o que tem aberto", async () => {
        const entry = await addEntry({ title: "Ponte", visibility: party })
        for (const change of [{ roles: [] }, { status: "inactive" }]) {
            await changeAccount(U.A, change)
            publish.mockClear()
            const { items } = await tell(entry.id, fact("Vai cair.", [grant(world.a)]))
            const sent = () => publish.mock.calls.filter(([channels]) => channels.includes(`private-campaigns-u-${U.A}`)).map(([, , payload]) => payload)
            expect(sent()).toEqual([])
            await revoke(entry.id, items.at(-1)!.id, 1)
            expect(sent()).toEqual([{ campaignId: world.id, revoked: true }])
        }
    })

    it("tirar uma pessoa do que é do grupo deixa os outros jogadores", async () => {
        const entry = await addEntry({ title: "Ponte", visibility: party })
        const { items } = await tell(entry.id, fact("Vai cair.", [grant("party", { how: "Ouviram o estalo" })]))
        await revoke(entry.id, items[0]!.id, 1, [world.a])
        expect(await known(entry.id)).toEqual([])
        expect((await known(entry.id, U.B))[0]!.discovery).toMatchObject({ how: "Ouviram o estalo", who: null })
    })

    it("ao tirar uma pessoa do grupo, quem tinha também uma entrega própria mantém a que já lia", async () => {
        const [second, fifth] = [await play(2), await play(5)]
        const entry = await addEntry({ title: "Ponte", visibility: party })
        const group = (session: string) => grant("party", { session, how: "O grupo ouviu", by: [world.a] })
        const own = (session: string) => grant(world.b, { session, how: "Bruno viu", by: [world.b] })
        for (const [grants, how, other] of [[[group(second), own(fifth)], "O grupo ouviu", own(fifth)], [[group(fifth), own(second)], "Bruno viu", group(fifth)]] as const) {
            const { items } = await tell(entry.id, fact("Vai cair.", [...grants]))
            const id = items.at(-1)!.id
            const mine = async () => (await known(entry.id, U.B)).find((item) => item.id === id)!.discovery
            const before = await mine()
            expect(before).toMatchObject({ how, session: { startedAt: T + 2 * DAY } })
            await revoke(entry.id, id, 1, [world.a])
            expect(await mine()).toMatchObject({ how: before.how, session: before.session, at: before.at })
            expect((await JournalKnowledge.findById(id).lean())!.grants.map(({ to }) => to)).toEqual([world.b])
            expect((await known(entry.id)).some((item) => item.id === id)).toBe(false)

            // O mestre não perde a outra descoberta, nem ao corrigir o texto; Bruno não fica sabendo dela.
            const row = async () => (await get<EntryKnowledgeDto>(base(entry.id), U.gm)).items.find((item) => item.id === id)!
            const kept = [{ to: world.b, how, session: { id: second }, also: [{ how: other.how, by: other.by, session: { id: other.session, startedAt: T + 5 * DAY } }] }]
            expect((await row()).grants).toMatchObject(kept)
            await correct(entry.id, id, 2, fact("Já caiu.", [{ to: world.b, how, session: second, by: (await row()).grants[0]!.by }]))
            expect((await row()).grants).toMatchObject(kept)
            expect(JSON.stringify(await get(`entries/${entry.id}`, U.B))).not.toMatch(new RegExp(`${other.how}|${fifth}|"also"`))

            // De volta ao grupo e retirada outra vez: o registro continua um só de cada.
            await correct(entry.id, id, 3, fact("Já caiu.", [group(second), { to: world.b, how, session: second, by: (await row()).grants[0]!.by }]))
            await revoke(entry.id, id, 4, [world.a])
            expect((await row()).grants).toMatchObject([{ to: world.b, session: { id: second } }])
            const all = (await row()).grants.flatMap((item) => [item, ...(item.also ?? [])]).map((item) => `${item.how}/${item.session!.id}`)
            expect(all).toContain(`${other.how}/${other.session}`)
            expect(new Set(all).size).toBe(all.length)
            await erase(entry.id, id, 5)
        }
    })

    it("sem sessão, a data separa as duas descobertas", async () => {
        const entry = await addEntry({ title: "Ponte", visibility: party })
        const { items } = await tell(entry.id, fact("Vai cair.", [grant("party"), grant(world.b)]))
        const [first, later] = [new Date(T), new Date(T + DAY)]
        await JournalKnowledge.updateOne({ _id: items[0]!.id }, { $set: { "grants.0.at": first, "grants.1.at": later } })
        await revoke(entry.id, items[0]!.id, 1, [world.a])
        expect((await JournalKnowledge.findById(items[0]!.id).lean())!.grants).toMatchObject([{ to: world.b, at: first, also: [{ at: later }] }])
    })

    it("quem sai também some de quem descobriu nos registros guardados", async () => {
        const [second, fifth] = [await play(2), await play(5)]
        const entry = await addEntry({ title: "Ponte", visibility: party })
        const { items } = await tell(entry.id, fact("Vai cair.", [grant("party", { session: second }), grant(world.b, { session: fifth, by: [world.a, world.b] })]))
        await tell(entry.id, fact("Sem outro registro.", [grant(world.b, { by: [world.a] })]))
        await revoke(entry.id, items[0]!.id, 1, [world.a])
        await removeMember(world.id, U.A)
        const rows = await JournalKnowledge.find({ campaignId: world.id }).sort({ createdAt: 1 }).lean()
        expect(rows.map((row) => row.grants)).toMatchObject([[{ to: world.b, also: [{ session: fifth, by: [world.b] }] }], [{ to: world.b, by: [] }]])
    })

    it("o mestre recebe quem vê a entrada, para saber quem de fato perde algo", async () => {
        const readers = async (visibility: object) => (await get<EntryKnowledgeDto>(base((await addEntry({ title: "Ponte", visibility })).id), U.gm)).readers
        expect([await readers(party), await readers(only(world.a)), await readers({ mode: "master", memberIds: [] })]).toEqual([null, [world.a], []])
    })

    it("quem sai perde o que sabia, e um novo convite não devolve", async () => {
        const entry = await addEntry({ title: "Ponte", visibility: party })
        await tell(entry.id, fact("Vai cair.", [grant(world.a), grant(world.b, { by: [world.a, world.b] })]))
        await removeMember(world.id, U.A)
        const [row] = await JournalKnowledge.find({ campaignId: world.id }).lean()
        expect(row!.grants).toMatchObject([{ to: world.b, by: [world.b] }])
        expect(row!.history.at(-1)).toMatchObject({ action: "leave", removed: [world.a] })
        await MemberModel.updateOne({ _id: world.a }, { $set: { status: "joined" } })
        expect(await known(entry.id)).toEqual([])
    })

    it("jogador não lê o registro nem escreve; revisão antiga e referências de fora são recusadas; repetir não duplica", async () => {
        const [entry, foreign] = [await addEntry({ title: "Ponte", visibility: party }), await addEntry({ title: "De outra mesa" }, { campaign: world.other })]
        const operation = op()
        const input = fact("Vai cair.", [grant(world.a)])
        const { items } = await tell(entry.id, input, { operation })
        expect((await tell(entry.id, input, { operation })).items).toHaveLength(1)
        const { id } = items[0]!
        await get(base(entry.id), U.A, 404)
        for (const [path, method, body] of [["", "POST", { knowledge: input }], [`/${id}`, "PATCH", { knowledge: input }], [`/${id}`, "DELETE", undefined], [`/${id}/revoke`, "POST", { from: "all" }], ["/preview", "POST", { knowledge: input, memberId: world.b }]] as const)
            expect((await journal(`${base(entry.id)}${path}`, method, body, { as: U.A })).status, `${method} ${path}`).toBe(403)
        await correct(entry.id, id, 1, fact("Já caiu.", [grant(world.a)]))
        await correct(entry.id, id, 1, input, 409)
        await revoke(entry.id, id, 1, "all", 409)
        await tell(entry.id, fact("x", [], { believerId: foreign.id, shown: "belief" }), { status: 400 })
        await tell(entry.id, fact(`Ver ${at("npc", foreign.id, "alguém")}`, []), { status: 400 })
        await tell(entry.id, fact("x", [grant("c".repeat(24))]), { status: 400 })
        await tell(entry.id, fact("x", [grant(world.a, { session: "nada" })]), { status: 400 })
        await tell(entry.id, fact("> [!segredo] x", [grant(world.a)]), { status: 400 })
        await tell(entry.id, { kind: "identity", identity: { alias: "Ninguém" }, grants: [] }, { status: 400 })
        await erase(entry.id, id, 2)
        expect(await known(entry.id)).toEqual([])
        await erase(entry.id, id, 3, 404)
    })
})

describe("na época", () => {
    it("o que se soube depois não aparece na sessão anterior, e revogar tira também do passado", async () => {
        const [second, fifth] = [await play(2), await play(5)]
        const entry = await addEntry({ title: "Mirella", body: "Guia.", visibility: party })
        const doc = (await JournalEntries.findById(entry.id).lean())!
        const layer = { kind: "npc" as const, happened: false, draft: doc.draft, made: {} }
        for (const [session, day] of [[second, 2], [fifth, 5]] as const) await JournalMoments.create({ campaignId: world.id, entryId: entry.id, session, startedAt: T + day * DAY, now: layer, before: null, publication: doc.publication, readers: [world.a, world.b], closed: false, dirty: false })
        const { items } = await tell(entry.id, fact("Trai o grupo.", [grant(world.a, { session: fifth })]))
        const texts = async (as = U.A) => Object.fromEntries((await get<JournalMomentsDto>(`entries/${entry.id}/moments`, as)).moments.map((row) => [Math.round((row.startedAt - T) / DAY), (row.entry.knowledge ?? []).map((item) => item.text)]))
        expect(await texts()).toEqual({ 2: [], 5: ["Trai o grupo."] })
        expect(await texts(U.B)).toEqual({ 2: [], 5: [] })
        await revoke(entry.id, items[0]!.id, 1)
        expect(await texts()).toEqual({ 2: [], 5: [] })
    })
})

async function epoch(entryId: string, session: string, day: number, over: Record<string, unknown> = {}) {
    const doc = (await JournalEntries.findById(entryId).lean())!
    const layer = { kind: doc.kind, happened: true, draft: doc.draft, made: {} }
    await JournalMoments.create({ campaignId: world.id, entryId, session, startedAt: T + day * DAY, now: layer, before: null, publication: doc.publication, readers: [world.a, world.b], closed: false, dirty: false, ...over })
}

describe("na época, os nomes", () => {
    it("um apelido descoberto depois continua oculto no texto daquele dia, no como descobriu e na linha do tempo", async () => {
        const [second, fifth] = [await play(2), await play(5)]
        const entry = await addEntry({ title: "O Viajante", aliases: [{ name: "Strahd", secret: true }], visibility: party })
        for (const [session, day] of [[second, 2], [fifth, 5]] as const) await epoch(entry.id, session, day)
        await tell(entry.id, fact("Strahd matou o prefeito.", [grant(world.a, { session: second, how: "Strahd confessou" })]))
        await tell(entry.id, { kind: "identity", identity: { alias: "Strahd" }, grants: [grant(world.a, { session: fifth })] })

        const { moments } = await get<JournalMomentsDto>(`entries/${entry.id}/moments`)
        const then = Object.fromEntries(moments.map((row) => [Math.round((row.startedAt - T) / DAY), row.entry]))
        expect(then[2]!.knowledge).toMatchObject([{ text: "[oculto] matou o prefeito.", discovery: { how: "[oculto] confessou" } }])
        expect(JSON.stringify(then[2])).not.toContain("Strahd")
        expect(then[5]!.knowledge!.map((item) => item.text)).toEqual(["Strahd matou o prefeito.", ""])
        expect((await known(entry.id))[0]!.text).toBe("Strahd matou o prefeito.")

        const { sessions: line } = await get<ChronologyDto>("chronology")
        expect(line.map((row) => row.discoveries.map(({ knowledge }) => knowledge.text || knowledge.identity?.name))).toEqual([["Strahd"], ["[oculto] matou o prefeito."]])
    })
})

/** A linha do tempo de Ana, com uma mudança do mestre entre a primeira leitura das descobertas e a releitura. */
async function between(change: () => PromiseLike<unknown>) {
    const find = JournalKnowledge.find.bind(JournalKnowledge)
    const late = (filter: object) => ({ select: (fields: object) => ({ sort: (order: Record<string, 1>) => ({ lean: async () => (await change(), find(filter).select(fields as never).sort(order).lean()) }) }) })
    const spy = vi.spyOn(JournalKnowledge, "find").mockImplementationOnce(find as never).mockImplementationOnce(late as never)
    const page = await get<ChronologyDto>("chronology")
    spy.mockRestore()
    return page
}

describe("linha do tempo", () => {
    it("a descoberta ligada ao que ainda não aconteceu não entrega o título nem abre a sessão", async () => {
        const session = await play(3)
        const chapter = await addEntry({ kind: "chapter", title: "A traição do duque", happened: false, visibility: party })
        await tell(chapter.id, fact("Haverá um baile.", [grant(world.a, { session })]))
        const page = await get<ChronologyDto>("chronology")
        expect(page).toEqual({ sessions: [], others: null, next: null })
        expect((await get<ChronologyDto>("chronology", U.gm)).sessions[0]!.discoveries).toHaveLength(1)
        await happen(chapter.id, chapter.revision)
        expect((await get<ChronologyDto>("chronology")).sessions[0]!.discoveries).toMatchObject([{ entry: { title: "A traição do duque" } }])
    })

    it("o que é retirado entre as duas leituras não sai, nem a sessão que só aparecia por causa dele", async () => {
        const [second, third] = [await play(2), await play(3)]
        const npc = await addEntry({ title: "Mirella", visibility: party })
        await addEntry({ kind: "event", title: "O baile", happened: true, visibility: party, sources: [source(second)] })
        await tell(npc.id, fact("Trai o grupo.", [grant(world.a, { session: second })]))
        await tell(npc.id, fact("É canhota.", [grant(world.a, { session: third })]))
        await tell(npc.id, fact("Trai também o duque.", [grant(world.a)]))
        expect((await get<ChronologyDto>("chronology")).sessions).toHaveLength(2)

        const page = await between(() => JournalKnowledge.updateMany({ campaignId: world.id, text: /^Trai/ }, { $set: { grants: [] } }))
        expect(page.sessions.map((row) => [row.session.startedAt, row.discoveries.map(({ knowledge }) => knowledge.text)])).toEqual([[T + 3 * DAY, ["É canhota."]]])
        // O acontecimento continua, sem dizer em que sessão foi.
        expect(page.others).toMatchObject({ events: [{ title: "O baile" }], discoveries: [] })
        expect(JSON.stringify(page)).not.toMatch(new RegExp(`Trai|${second}`))
    })

    it.each([
        ["retirada", []],
        ["corrigida para outra sessão", null],
    ] as const)("a descoberta %s fora da página não deixa a sessão dela, o cursor nem o lugar do acontecimento", async (_name, grants) => {
        const old = await play(1)
        const recent: string[] = []
        for (let day = 2; day <= 9; day++) recent.push(await play(day))
        const npc = await addEntry({ title: "Mirella", visibility: party })
        await addEntry({ kind: "event", title: "O baile", happened: true, visibility: party, sources: [source(old)] })
        for (const session of recent) await tell(npc.id, fact("Mente.", [grant(world.a, { session })]))
        await tell(npc.id, fact("Trai o grupo.", [grant(world.a, { session: old })]))
        const before = await get<ChronologyDto>("chronology")
        expect([before.sessions.length, before.next, before.others]).toEqual([8, "8", null])

        const page = await between(() => JournalKnowledge.updateOne({ campaignId: world.id, text: /^Trai/ }, { $set: grants ? { grants: [] } : { "grants.0.session": recent[7] } }))
        expect([page.sessions.length, page.next]).toEqual([8, null])
        expect(page.others!.events.map((item) => item.title)).toEqual(["O baile"])
        expect(page.sessions[0]!.discoveries).toHaveLength(grants ? 1 : 2)
        expect(JSON.stringify(page)).not.toContain(old)
    })

    it("traz o que aconteceu por sessão, sem futuro, número, contagem ou lacuna do que está oculto", async () => {
        const [first, second] = [await play(1, "Plano: a emboscada"), await play(2, "Plano: o baile")]
        const event = async (title: string, order: number, over: Record<string, unknown> = {}) => addEntry({ kind: "event", title, body: `${title}.`, visibility: party, happened: true, timeline: { order, label: "" }, ...over })
        const fall = await event("A queda", 2, { sources: [source(first)], timeline: { order: 2, label: "Dia 1" } })
        await event("Segredo do duque", 3, { visibility: { mode: "master", memberIds: [] }, sources: [source(second)] })
        await event("Chegada", 5, { sources: [source(first)] })
        await event("O que virá", 9, { happened: false })
        const lost = await event("Baile", 7, { sources: [source(second)] })

        const page = await get<ChronologyDto>("chronology")
        const raw = JSON.stringify(page)
        // Sem nada publicado nem visto naquelas sessões, o jogador não fica sabendo delas.
        expect(page).toMatchObject({ sessions: [], next: null, others: { events: [{ title: "A queda" }, { title: "Chegada" }, { title: "Baile" }] } })
        expect(raw).not.toMatch(/duque|virá|order|master|Plano/)
        await tell(fall.id, { kind: "presence", grants: [grant("party", { session: first })] })
        const now = await get<ChronologyDto>("chronology", U.B)
        expect(now.sessions.map((row) => [row.session.startedAt, row.title, row.events.map((item) => item.title), row.discoveries.length])).toEqual([[T + DAY, "", ["A queda", "Chegada"], 1]])
        expect(now.others!.events.map((item) => item.id)).toEqual([lost.id])
        expect(JSON.stringify(now)).not.toContain(second)

        const master = await get<ChronologyDto>("chronology", U.gm)
        expect(master.sessions.map((row) => row.title)).toEqual(["Plano: o baile", "Plano: a emboscada"])
        expect(master.sessions[0]!.events.map((item) => [item.title, item.master!.left])).toEqual([["Segredo do duque", "private"], ["Baile", null]])
        expect(master.others!.events).toMatchObject([{ title: "O que virá", master: { left: "future" } }])
        await happen(master.others!.events[0]!.id, master.others!.events[0]!.master!.revision)
        expect((await get<ChronologyDto>("chronology")).others!.events.map((item) => item.title)).toContain("O que virá")
        expect((await get<JournalEntryDto>(`entries/${fall.id}`)).timeline).toEqual({ label: "Dia 1" })
    })

    it("pagina por sessão, com o que não tem sessão só na primeira página", async () => {
        for (let day = 1; day <= 10; day++) await addEntry({ kind: "event", title: `Fato ${day}`, happened: true, visibility: party, sources: [source(await play(day))] })
        await addEntry({ kind: "event", title: "Solto", happened: true, visibility: party })
        const first = await get<ChronologyDto>("chronology", U.gm)
        expect([first.sessions.length, first.sessions[0]!.events[0]!.title, first.others!.events.length]).toEqual([8, "Fato 10", 1])
        const last = await get<ChronologyDto>(`chronology?cursor=${first.next}`, U.gm)
        expect([last.sessions.map((row) => row.events[0]!.title), last.others, last.next]).toEqual([["Fato 2", "Fato 1"], null, null])
    })
})

describe("ver como jogador", () => {
    it("o mestre recebe exatamente o que o jogador recebe, exceto as notas particulares, e não escreve nada", async () => {
        const image = String((await Assets.collection.insertOne({ campaignId: world.id, name: "Retrato de Strahd", mime: "image/png", size: 1, status: "ready", key: op(), revision: 1, createdBy: U.gm, operation: op(), hash: op() } as never)).insertedId)
        const entry = await addEntry({ title: "O Viajante", aliases: [{ name: "Strahd", secret: true }], attachments: [image], visibility: only(world.a) })
        await tell(entry.id, fact("Teme espelhos.", [grant(world.a)]))
        await read(journal("notes", "POST", { title: "Só minha", body: "Desconfio de todos" }, { as: U.A }), 201)
        await read(journal("notes", "POST", { title: "Ao mestre", body: "Posso ajudar", sharedWithMaster: true }, { as: U.A }), 201)
        const strip = (value: unknown) => JSON.stringify(value).replaceAll(`as=${world.a}&`, "").replaceAll(`?as=${world.a}`, "").replaceAll(`&as=${world.a}`, "")
        for (const path of [`entries/${entry.id}`, "entries", "chronology", "gallery", "search?q=espelhos", "mentions?q=viajante", `entries/${entry.id}/preview`]) {
            const own = await get(path)
            expect(strip(await get(`${path}${path.includes("?") ? "&" : "?"}as=${world.a}`, U.gm)), path).toBe(JSON.stringify(own))
            // O nome do arquivo também não conta o apelido secreto.
            expect(JSON.stringify(own)).not.toContain("Strahd")
        }
        const [file] = await get<{ url: string }[]>(`gallery?as=${world.a}`, U.gm)
        expect(file!.url).toContain(`as=${world.a}`)
        const notes = await (await journal(`notes?as=${world.a}`, "GET")).text()
        expect(notes).toContain("Ao mestre")
        expect(`${notes}${await (await journal(`search?q=desconfio&as=${world.a}`, "GET")).text()}`).not.toMatch(/Só minha|de todos/)

        await get(`entries/${entry.id}?as=${world.b}`, U.gm, 404)
        await get(`entries?as=${world.b}`, U.A, 403)
        expect((await journal(`entries/${entry.id}?as=${world.a}`, "PATCH", {}, {})).status).toBe(400)
        expect((await journal(`notes?as=${world.a}`, "POST", { title: "x", body: "y" })).status).toBe(400)
    })
})

describe("ver como quem perdeu o acesso", () => {
    it.each([["sem a permissão", { roles: [] }], ["com a conta desativada", { status: "inactive" }]])("%s, o jogador não é oferecido e a visão dele não abre", async (_name, change) => {
        const members = async () => (await get<{ members: { memberId: string; blocked?: true }[] }>("summary", U.gm)).members
        expect((await members()).every((member) => !member.blocked)).toBe(true)
        await get(`entries?as=${world.a}`, U.gm)
        await changeAccount(U.A, change)
        for (const path of ["summary", "entries", "chronology"]) await get(`${path}?as=${world.a}`, U.gm, 404)
        await get(`entries?as=${world.b}`, U.gm)
        // Continua na lista de quem recebe: o vínculo existe, e o mestre precisa poder retirar o que ele tem.
        expect((await members()).filter((member) => member.blocked).map((member) => member.memberId)).toEqual([world.a])
    })
})

describe("vazamentos corrigidos", () => {
    it("um termo que só casa com o que virou secreto não conta nem em “há mais”", async () => {
        const late = await addEntry({ title: "Velho", aliases: [{ name: "Azalin", secret: false }], visibility: party })
        for (let index = 0; index < 12; index++) await addEntry({ kind: "event", title: `Conversa ${index}`, body: `Falaram com ${at("npc", late.id, "Azalin")}.`, visibility: party })
        await editEntry(late.id, late.revision, { title: "Velho", visibility: party, aliases: [{ name: "Azalin", secret: true }] })
        expect((await get<JournalSearchDto>("search?q=azalin")).entries).toEqual({ hasMore: false, items: [] })
    })

    it("a sessão que o jogador pode ouvir aparece com o link dela; a privada, não", async () => {
        const instance = deployment("livekit").instance
        const [shared, hidden] = [randomUUID(), randomUUID()]
        await sessions().insertMany([{ _id: shared, instance, campaignId: world.id, open: false, visibility: "campaign", startedAt: T }, { _id: hidden, instance, campaignId: world.id, open: false, visibility: "owner", startedAt: T + DAY }] as never)
        for (const id of [shared, hidden]) await addEntry({ kind: "event", title: `Fato ${id === shared}`, happened: true, visibility: party, sources: [{ kind: "recording", recordingId: id, at: null }] })
        const page = await get<ChronologyDto>("chronology")
        expect(page.sessions.map((row) => row.link)).toEqual([expect.stringContaining(shared)])
        expect(JSON.stringify(page)).not.toContain(hidden)
        expect(page.others!.events.map((item) => item.title)).toEqual(["Fato false"])
    })
})
