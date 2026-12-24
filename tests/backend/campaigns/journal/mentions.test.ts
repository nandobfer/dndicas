import mongoose from "mongoose"
import { describe, expect, it, vi } from "vitest"
import { MemberModel } from "@/features/campaigns/models"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { Maps } from "@/features/campaigns/models/maps"
import { Assets } from "@/features/campaigns/models/media"
import { Npcs } from "@/features/campaigns/models/preparation"
import { CharacterClass } from "@/features/classes/models/character-class"
import { Spell } from "@/features/spells/models/spell"
import type { JournalEntryDraftDto, JournalEntryDto, JournalMentionOption, JournalPreviewDto } from "@/features/campaigns/journal/types"
import { journalEntryRefs } from "@/lib/db/migrations/journal-entry-refs"
import { addEntry, addNpc, editEntry, journal, op, party, read, setupWorld, world } from "../world/fixture"
import { audit, state, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)

setupWorld()

const at = (kind: string, id: string, label: string) => `[${label}](#diario:${kind}:${id})`
/** Entrada que o grupo vê. */
const published = (over: Record<string, unknown>) => addEntry({ visibility: party, ...over })
const seen = (id: string, as = U.A) => read(journal(`entries/${id}`, "GET", undefined, { as })) as Promise<JournalEntryDto>
const preview = (id: string, as = U.A) => read(journal(`entries/${id}/preview`, "GET", undefined, { as })) as Promise<JournalPreviewDto>
const options = (q: string, as = U.gm) => read(journal(`mentions?q=${encodeURIComponent(q)}`, "GET", undefined, { as })) as Promise<JournalMentionOption[]>
const block = (id: string, revision: number, body: unknown, status = 200) => read(journal(`entries/${id}/blocks`, "POST", body, { rev: revision }), status)
const image = async (name: string) => {
    const asset = { campaignId: world.id, name, mime: "image/png", size: 1, status: "ready", key: `k/${op()}`, revision: 1, createdBy: U.gm, operation: op(), hash: op() }
    return String((await Assets.collection.insertOne(asset)).insertedId)
}
const PLAYER_READS = ["summary", "entries", "chronology", "gallery", "search?q=duque", "search?q=cofre", "mentions?q=", "mentions?q=duque"]
const everything = async (id: string, as = U.A) => (await Promise.all([...PLAYER_READS, `entries/${id}`, `entries/${id}/preview`].map(async (path) => (await journal(path, "GET", undefined, { as })).text()))).join("\n").replace(/"query":"[^"]*"/g, "")

describe("blocos privados e reveláveis", () => {
    it("não deixam rastro em nenhuma leitura do jogador, nem nas imagens", async () => {
        const [open, hidden] = [await image("Fachada"), await image("Mapa do cofre")]
        const body = `A cripta.\n\n![Fachada](#diario-imagem:${open})\n\n> [!segredo] O duque\n> O duque é o traidor. ![x](#diario-imagem:${hidden})\n\n> [!revelar:ab12cd34] Cofre\n> Há um cofre atrás do altar.`
        const entry = await published({ kind: "location", title: "Cripta", body, attachments: [hidden], timeline: { order: 1, label: "Dia 1" } })
        const all = await everything(entry.id)
        expect(all).toContain("A cripta.")
        expect(all).not.toMatch(/duque|traidor|cofre|segredo|revelar|ab12cd34|sealed/i)
        expect(all).toContain(open)
        expect(all).not.toContain(hidden)
        expect((await journal(`entries/${entry.id}/attachments/${open}`, "GET", undefined, { as: U.A })).status).toBe(200)
        expect((await journal(`entries/${entry.id}/attachments/${hidden}`, "GET", undefined, { as: U.A })).status).toBe(404)
        // O mestre continua vendo tudo.
        expect((await seen(entry.id, U.gm)).body).toContain("traidor")
    })

    it.each([
        ["solta no fim do texto", (id: string) => `[mapa]: #diario-imagem:${id} "Mapa do cofre"`],
        ["dentro de uma nota de rodapé que só o bloco cita", (id: string) => `[^n]: Atrás do cofre. ![x](#diario-imagem:${id})\n\n[mapa]: #diario-imagem:${id}`],
        ["com o destino em entidade", (id: string) => `[mapa]: #diario-imagem&#58;${id} "Mapa do cofre"`],
        ["com o prefixo e o código em entidades", (id: string) => `[mapa]: &#35;diario&#45;imagem&colon;&#x${id.charCodeAt(0).toString(16)};${id.slice(1)}`],
        ["com o destino escapado", (id: string) => `[mapa]: #diario\\-imagem\\:${id}`],
    ])("imagem de bloco oculto com a definição %s não chega ao jogador", async (_form, tail) => {
        const hidden = await image("Mapa do cofre")
        const entry = await published({ kind: "location", title: "Cripta", body: `A cripta.\n\n> [!segredo] O duque\n> ![Cofre][mapa] Veja.[^n]\n\n${tail(hidden)}`, attachments: [hidden] })
        const all = await everything(entry.id)
        expect(all).toContain("A cripta.")
        expect(all).not.toContain(hidden)
        expect(all).not.toMatch(/cofre|duque/i)
        expect((await seen(entry.id)).images.map((file) => file.id)).not.toContain(hidden)
        expect((await preview(entry.id)).entry.images.map((file) => file.id)).not.toContain(hidden)
        expect((await journal(`entries/${entry.id}/attachments/${hidden}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await seen(entry.id, U.gm)).images.map((file) => file.id)).toContain(hidden)
    })

    it.each([
        ["em texto comum", (id: string) => `Arquivo ${id}.`, "![Cofre](#diario-imagem:ID)"],
        ["em código", (id: string) => `\`![x](#diario-imagem:${id})\``, "![Cofre](#diario-imagem:ID)"],
        ["num link", (id: string) => `[planta](#diario-imagem:${id})`, "![Cofre](#diario-imagem:ID)"],
        ["num link com a mesma definição da imagem", (id: string) => `[planta][p]\n\n[p]: #diario-imagem:${id}`, "![Cofre][p]"],
    ])("imagem de bloco oculto com o código %s no texto público não chega ao jogador", async (_form, text, hiddenImage) => {
        const hidden = await image("Planta")
        const entry = await published({ kind: "location", title: "Cripta", body: `> [!segredo] O duque\n> ${hiddenImage.replace("ID", hidden)}\n\n${text(hidden)}`, attachments: [hidden] })
        expect(await seen(entry.id)).toMatchObject({ images: [], attachments: [] })
        expect((await preview(entry.id)).entry.images).toEqual([])
        expect(await read(journal("gallery", "GET", undefined, { as: U.A }))).toEqual([])
        expect((await journal(`entries/${entry.id}/attachments/${hidden}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await seen(entry.id, U.gm)).images.map((file) => file.id)).toEqual([hidden])
    })

    it.each([
        // O código solto no bloco iguala o número de citações de antes e depois da remoção.
        ["num link", "[Planta][p]", "ID ID"],
        ["numa imagem", "![Planta][p]", ""],
    ])("definição repetida não passa a valer %s quando a primeira sai com o bloco oculto", async (_form, text, extra) => {
        const hidden = await image("Planta")
        const body = `> [!segredo] O duque\n> ![Cofre](#diario-imagem:ID) ${extra}\n>\n> [p]: https://exemplo.com/planta.png\n\n${text}\n\n[p]: #diario-imagem:ID`.replaceAll("ID", hidden)
        const entry = await published({ kind: "location", title: "Cripta", body, attachments: [hidden] })
        expect(await seen(entry.id)).toMatchObject({ images: [], attachments: [] })
        expect(await everything(entry.id)).not.toContain(hidden)
        expect(await read(journal("gallery", "GET", undefined, { as: U.A }))).toEqual([])
        expect((await journal(`entries/${entry.id}/attachments/${hidden}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await seen(entry.id, U.gm)).images.map((file) => file.id)).toEqual([hidden])
    })

    it.each([
        ["em código na nota", "O mapa[^m].", "[^m]: Arquivo `ID`."],
        ["em texto com entidade na nota", "O mapa[^m].", "[^m]: Arquivo ENTIDADE."],
        ["numa nota citada por outra nota", "O mapa[^m].", "[^m]: Veja[^n].\n\n[^n]: Arquivo `ID`."],
        ["no título de uma definição", "O [mapa][m].", '[m]: https://exemplo.com "Arquivo ID"'],
        ["com entidade no título de um link na nota", "O mapa[^m].", '[^m]: Veja [aqui](https://exemplo.com "Arquivo ENTIDADE").'],
        ["com entidade no texto alternativo de uma imagem na nota", "O mapa[^m].", "[^m]: ![Arquivo ENTIDADE](https://exemplo.com/x.png)"],
        ["com entidade no título de uma definição citada pela nota", "O mapa[^m].", '[^m]: Veja [aqui][d].\n\n[d]: https://exemplo.com "Arquivo ENTIDADE"'],
        ["com entidade no título de um link do bloco", 'O [mapa](https://exemplo.com "Arquivo ENTIDADE").', ""],
    ])("anexo citado %s que só o bloco oculto usa não chega ao jogador", async (_form, secret, notes) => {
        const hidden = await image("Planta")
        const fill = (text: string) => text.replace("ENTIDADE", `&#${hidden.charCodeAt(0)};${hidden.slice(1)}`).replace("ID", hidden)
        const entry = await published({ kind: "location", title: "Cripta", body: `A cripta.\n\n> [!segredo] O duque\n> ${fill(secret)}\n\n${fill(notes)}`, attachments: [hidden] })
        expect(await seen(entry.id)).toMatchObject({ body: "A cripta.", images: [], attachments: [] })
        expect(await everything(entry.id)).not.toContain(hidden)
        expect(await read(journal("gallery", "GET", undefined, { as: U.A }))).toEqual([])
        expect((await journal(`entries/${entry.id}/attachments/${hidden}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect((await seen(entry.id, U.gm)).attachments.map((file) => file.id)).toEqual([hidden])
    })

    it("anexo citado numa nota que o texto público também usa continua aberto", async () => {
        const open = await image("Fachada")
        const entry = await published({ kind: "location", title: "Cripta", body: `A cripta[^m].\n\n> [!segredo] O duque\n> Veja[^m].\n\n[^m]: Arquivo \`${open}\`.`, attachments: [open] })
        expect((await seen(entry.id)).attachments.map((file) => file.id)).toEqual([open])
        expect((await journal(`entries/${entry.id}/attachments/${open}`, "GET", undefined, { as: U.A })).status).toBe(200)
    })

    it("anexo aberto continua público: o bloco oculto não o cita, ou a imagem também aparece por definição", async () => {
        const [linked, shown] = [await image("Planta"), await image("Fachada")]
        const body = `[planta](#diario-imagem:${linked}) ![Fachada][f]\n\n> [!segredo] O duque\n> ![x](#diario-imagem:${shown})\n\n[f]: #diario-imagem:${shown}`
        const entry = await published({ kind: "location", title: "Cripta", body, attachments: [linked, shown] })
        const player = await seen(entry.id)
        expect(player.attachments.map((file) => file.id)).toEqual([linked, shown])
        expect(player.images.map((file) => file.id)).toEqual([shown])
        for (const id of [linked, shown]) expect((await journal(`entries/${entry.id}/attachments/${id}`, "GET", undefined, { as: U.A })).status).toBe(200)
    })

    it("entradas mais recentes sem imagem da campanha não tiram as outras da galeria", async () => {
        const [first, second] = [await image("Fachada"), await image("Porão")]
        const oldest = await published({ kind: "location", title: "Cripta", body: `![Fachada](#diario-imagem:${first})` })
        const newest = await published({ kind: "location", title: "Torre", body: `![Porão](#diario-imagem:${second})` })
        const pdf = String((await Assets.collection.insertOne({ campaignId: world.id, name: "Regras", mime: "application/pdf", size: 1, status: "ready", key: `k/${op()}`, revision: 1, createdBy: U.gm, operation: op(), hash: op() })).insertedId)
        const base = (await JournalEntries.findById(newest.id).lean())!
        const later = new Date(Date.now() + 60_000)
        const copy = (index: number) => {
            const body = index % 2 ? "![x](https://exemplo.com/x.png)" : "`![x](#diario-imagem:y)`"
            const content = { body, attachments: index % 3 ? [] : [pdf], images: undefined }
            return { ...base, _id: new mongoose.Types.ObjectId(), operation: op(), updatedAt: later, draft: { ...base.draft, ...content }, publication: { ...base.publication!, ...content, publishedAt: later } }
        }
        await JournalEntries.collection.insertMany(Array.from({ length: 410 }, (_, index) => copy(index)) as never, { ignoreUndefined: true })
        // Gravadas antes do campo `images`: a migração preenche em lotes.
        expect((await journalEntryRefs()).updated).toBe(410)
        for (const as of [U.A, U.gm]) {
            const find = vi.spyOn(JournalEntries, "find")
            const items = (await read(journal("gallery", "GET", undefined, { as }))) as { id: string }[]
            expect(items.map((item) => item.id)).toEqual([`${newest.id}-${second}`, `${oldest.id}-${first}`])
            // Uma leitura só, e apenas das entradas com imagem da campanha.
            expect(find).toHaveBeenCalledTimes(1)
            expect(await find.mock.results[0]!.value.clone()).toHaveLength(2)
            find.mockRestore()
            expect(await read(journal("summary", "GET", undefined, { as }))).toMatchObject({ counts: { images: 2 } })
        }

        // Com mais de 200 entradas ilustradas, o limite vale para elas.
        const body = `![x](#diario-imagem:${first})`
        await JournalEntries.updateMany({ campaignId: base.campaignId, updatedAt: later }, { $set: { "publication.body": body, "publication.attachments": [] }, $unset: { "publication.images": 1 } }, { timestamps: false })
        expect((await journalEntryRefs()).updated).toBe(410)
        expect(await read(journal("gallery", "GET", undefined, { as: U.A }))).toHaveLength(200)
    })

    it("definição repetida que nada usa também não sai", async () => {
        const [open, hidden] = [await image("Fachada"), await image("Mapa do cofre")]
        const entry = await published({ kind: "location", title: "Cripta", body: `![Fachada][mapa]\n\n[mapa]: #diario-imagem:${open}\n\n[mapa]: #diario-imagem:${hidden} "Mapa do cofre"` })
        const all = await everything(entry.id)
        expect(all).toContain(open)
        expect(all).not.toContain(hidden)
        expect(all).not.toMatch(/cofre/i)
        expect((await journal(`entries/${entry.id}/attachments/${hidden}`, "GET", undefined, { as: U.A })).status).toBe(404)
    })

    it("imagem por referência continua funcionando no texto visível", async () => {
        const open = await image("Fachada")
        const entry = await published({ kind: "location", title: "Cripta", body: `![Fachada][f]\n\n[f]: #diario-imagem:${open}` })
        expect((await seen(entry.id)).images.map((file) => file.id)).toEqual([open])
        expect((await journal(`entries/${entry.id}/attachments/${open}`, "GET", undefined, { as: U.A })).status).toBe(200)
    })

    it("imagem com o destino em entidade no texto visível aparece na leitura, na galeria e no arquivo", async () => {
        const open = await image("Fachada")
        const entry = await published({ kind: "location", title: "Cripta", body: `![Fachada](#diario-imagem&#58;${open})` })
        expect((await seen(entry.id)).images.map((file) => file.id)).toEqual([open])
        expect(((await read(journal("gallery", "GET", undefined, { as: U.A }))) as { id: string }[]).map((item) => item.id)).toEqual([`${entry.id}-${open}`])
        expect((await journal(`entries/${entry.id}/attachments/${open}`, "GET", undefined, { as: U.A })).status).toBe(200)
    })

    it("numa entrada pendente, revelar leva só o bloco: o resto espera o mestre salvar", async () => {
        const hidden = await image("Mapa do cofre")
        const body = `A cripta.\n\n> [!revelar:ab12cd34] Cofre\n> Há um cofre. ![Mapa](#diario-imagem:${hidden})\n\n> [!revelar:ef56ab78] Porão\n> Há um porão.`
        const entry = await published({ kind: "location", title: "Cripta", body })
        await JournalEntries.updateOne({ _id: entry.id }, { $set: { "draft.body": `${body}\n\nTexto que ainda não saiu.`, dirty: true } })
        const result = await block(entry.id, entry.revision, { action: "reveal", blockId: "ab12cd34" })
        expect(result).toMatchObject({ shown: true, pending: true })
        expect(result.body).toContain("[!revelado:ab12cd34]")
        expect(result.body).toContain("Texto que ainda não saiu.")
        const player = await seen(entry.id)
        expect(player.body).toContain("> [!revelado:ab12cd34] Cofre")
        expect(player.images.map((file) => file.id)).toEqual([hidden])
        expect(await read(journal("gallery", "GET", undefined, { as: U.A }))).toHaveLength(1)
        expect(player.body).not.toMatch(/porão|ainda não saiu/i)
        expect(player.master).toBeUndefined()

        await block(entry.id, result.revision, { action: "hide", blockId: "ab12cd34" })
        expect((await seen(entry.id)).body).toBe("A cripta.")
        expect(await read(journal("gallery", "GET", undefined, { as: U.A }))).toEqual([])
        expect((await journal(`entries/${entry.id}/attachments/${hidden}`, "GET", undefined, { as: U.A })).status).toBe(404)
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/cofre/i)
    })

    it("revelar e ocultar valem na hora, e o bloco revelado fica no texto do mestre", async () => {
        const entry = await published({ title: "Cripta", body: "A cripta.\n\n> [!revelar:ab12cd34] Cofre\n> Há um cofre." })
        const shown = await block(entry.id, entry.revision, { action: "reveal", blockId: "ab12cd34" })
        expect(shown).toMatchObject({ shown: true, pending: false })
        expect((await seen(entry.id)).body).toContain("Há um cofre.")
        await block(entry.id, shown.revision, { action: "hide", blockId: "ab12cd34" })
        expect((await seen(entry.id)).body).toBe("A cripta.")
        // Sem ninguém para ver, revelar muda só o texto do mestre.
        const own = await addEntry({ body: "> [!revelar:ab12cd34] Cofre\n> Há um cofre." })
        expect(await block(own.id, own.revision, { action: "reveal", blockId: "ab12cd34" })).toMatchObject({ shown: false, pending: false })
        expect((await JournalEntries.findById(own.id).lean())!.publication).toBeNull()
    })

    it("duas revelações na mesma versão: uma vale e a outra recebe 409", async () => {
        const entry = await published({ body: "> [!revelar:aaaa1111] A\n> um\n\n> [!revelar:bbbb2222] B\n> dois" })
        const results = await Promise.all(["aaaa1111", "bbbb2222"].map((blockId) => journal(`entries/${entry.id}/blocks`, "POST", { action: "reveal", blockId }, { rev: entry.revision })))
        expect(results.map((res) => res.status).sort()).toEqual([200, 409])
        expect(((await seen(entry.id)).body.match(/revelado/g) ?? []).length).toBe(1)
    })

    it("só o dono da campanha mexe nos blocos, e um bloco que não existe é recusado", async () => {
        const entry = await published({ body: "> [!revelar:aaaa1111] A\n> um" })
        const action = { action: "reveal", blockId: "aaaa1111" }
        expect((await journal(`entries/${entry.id}/blocks`, "POST", action, { as: U.A, rev: entry.revision })).status).toBe(403)
        state.permissions = ["*"]
        expect((await journal(`entries/${entry.id}/blocks`, "POST", action, { as: U.admin, rev: entry.revision })).status).toBe(404)
        state.permissions = ["campaigns.play"]
        await block(entry.id, entry.revision, { action: "reveal", blockId: "ffff9999" }, 404)
        await block(entry.id, entry.revision, { action: "apagar" }, 400)
    })

    it("tarefa marcada vale na hora; numa entrada pendente, espera o mestre salvar", async () => {
        const entry = await published({ kind: "quest", title: "Resgate", status: "active", body: "- [ ] Achar a chave\n- [ ] Abrir o portão" })
        const result = await block(entry.id, entry.revision, { action: "task", index: 1, checked: true })
        expect(result).toMatchObject({ body: "- [ ] Achar a chave\n- [x] Abrir o portão", shown: true })
        expect((await seen(entry.id)).body).toContain("[x] Abrir")
        await JournalEntries.updateOne({ _id: entry.id }, { $set: { dirty: true } })
        const waiting = await block(entry.id, result.revision, { action: "task", index: 0, checked: true })
        expect(waiting).toMatchObject({ shown: false, pending: true })
        expect((await seen(entry.id)).body).toContain("[ ] Achar")
        expect((await seen(entry.id, U.gm)).master?.pending).toBe(true)
    })

    it("marcador que não dá para retirar com segurança só salva como “Só mestre”", async () => {
        const entry = await addEntry({ body: "```\n[!segredo] O duque é o traidor\n```" })
        const failed = await editEntry(entry.id, entry.revision, { body: "```\n[!segredo] O duque é o traidor\n```", visibility: party }, 400)
        expect(failed.error).toMatch(/bloco privado/i)
        expect((await JournalEntries.findById(entry.id).lean())!.publication).toBeNull()
    })

    it("notas e situação atual recusam blocos do mestre", async () => {
        await read(journal("notes", "POST", { title: "Nota", body: "> [!segredo] x" }), 400)
        await read(journal("state", "PUT", { scene: "> [!revelar] x" }, { rev: 1 }), 400)
    })
})

describe("menções", () => {
    it("badges chegam com a entrada e só para quem vê o alvo", async () => {
        const [seenNpc, secretNpc] = [await published({ title: "Ireena" }), await addEntry({ title: "Strahd" })]
        const chapter = await published({ kind: "chapter", title: "Capítulo 1", body: `${at("npc", seenNpc.id, "Ireena")} encontrou ${at("npc", secretNpc.id, "Strahd")}.` })
        const player = await seen(chapter.id)
        expect(player.mentions).toEqual([{ id: seenNpc.id, kind: "npc", title: "Ireena", status: null, portraitUrl: null }])
        expect(player.body).toBe(`${at("npc", seenNpc.id, "Ireena")} encontrou Strahd.`)
        const master = await seen(chapter.id, U.gm)
        expect(master.mentions.map((mention) => mention.title).sort()).toEqual(["Ireena", "Strahd"])
        // O editor avisa quem os jogadores lerão sem poder abrir.
        expect(master.master?.unseen).toEqual(["Strahd"])
    })

    it("rótulo com apelido secreto do alvo vira o título que os jogadores veem, inclusive quando o apelido vira secreto depois", async () => {
        const secret = [{ name: "Conde Strahd", secret: true }]
        const npc = await published({ title: "O Viajante", aliases: secret })
        const chapter = await published({ kind: "chapter", title: "Capítulo 1", body: `O grupo viu ${at("npc", npc.id, "Conde Strahd")} partir.`, timeline: { order: 1, label: "" } })
        expect((await seen(chapter.id)).body).toBe(`O grupo viu ${at("npc", npc.id, "O Viajante")} partir.`)
        expect(await everything(chapter.id)).not.toContain("Strahd")

        const late = await published({ title: "Velho", aliases: [{ name: "Azalin", secret: false }] })
        const second = await published({ kind: "chapter", title: "Capítulo 2", body: `Falaram com ${at("npc", late.id, "Azalin")}.`, timeline: { order: 2, label: "" } })
        await editEntry(late.id, late.revision, { title: "Velho", visibility: party, aliases: [{ name: "Azalin", secret: true }] })
        expect((await seen(second.id)).body).toContain("Velho")
        for (const path of ["entries?kind=chapter", "chronology", "search?q=falaram"]) expect(await (await journal(path, "GET", undefined, { as: U.A })).text()).not.toContain("Azalin")
        expect((await read(journal("search?q=azalin", "GET", undefined, { as: U.A }))).entries.items.map((item: { id: string }) => item.id)).not.toContain(second.id)
    })

    it("apelido secreto da própria entrada não deixa o link apontar quem é", async () => {
        const lair = await published({ kind: "location", title: "Castelo" })
        const npc = await published({ title: "O Viajante", aliases: [{ name: "Strahd", secret: true }], body: `Dono do ${at("location", lair.id, "castelo de Strahd")}.` })
        const body = (await seen(npc.id)).body
        expect(body).toBe("Dono do castelo de [oculto].")
    })

    it("busca por nome e apelido; o secreto só o mestre encontra", async () => {
        const npc = await published({ title: "O Encapuzado", aliases: [{ name: "Capuz", secret: false }, { name: "Duque Varn", secret: true }] })
        await addEntry({ title: "Duquesa" })
        expect(await options("duque")).toMatchObject([{ title: "Duquesa", alias: null }, { id: npc.id, title: "O Encapuzado", alias: "Duque Varn" }])
        expect(await options("duque", U.A)).toEqual([])
        expect(await options("CAPUZ", U.A)).toMatchObject([{ id: npc.id, alias: "Capuz" }])
        expect((await options("")).map((item) => item.title)).toEqual(["Duquesa", "O Encapuzado"])
        expect((await options("", U.A)).map((item) => item.title)).toEqual(["O Encapuzado"])
        expect(await options("(.*")).toEqual([])
        state.permissions = ["*"]
        expect((await journal("mentions?q=duque", "GET", undefined, { as: U.admin })).status).toBe(404)
        state.permissions = ["campaigns.play"]
        await MemberModel.updateOne({ campaignId: world.id, userId: U.B }, { $set: { status: "left" } })
        expect((await journal("mentions?q=capuz", "GET", undefined, { as: U.B })).status).toBe(404)
    })

    it("referência nova que não existe na campanha vira texto com aviso; a antiga a algo apagado fica", async () => {
        const foreign = await addEntry({ title: "De outra mesa" }, { campaign: world.other })
        const target = await addEntry({ title: "Ireena" })
        const created = (await addEntry({ kind: "chapter", title: "Um", body: `${at("npc", foreign.id, "Intruso")} e ${at("npc", target.id, "Ireena")}.` })) as unknown as JournalEntryDraftDto
        expect(created.removedLinks).toEqual(["Intruso"])
        expect(created.body).toBe(`Intruso e ${at("npc", target.id, "Ireena")}.`)
        await read(journal(`entries/${target.id}`, "DELETE", undefined, { rev: target.revision }))
        const kept = (await editEntry(created.id, created.revision, { kind: "chapter", title: "Um", body: `${created.body} Fim.` })) as JournalEntryDraftDto
        expect(kept.removedLinks).toBeUndefined()
        expect(kept.body).toContain(`#diario:npc:${target.id}`)
        expect(kept.mentions).toEqual([])
    })

    it("o filtro por tipo usa o tipo que cada um vê", async () => {
        const entry = await published({ kind: "npc", title: "Ireena" })
        await JournalEntries.updateOne({ _id: entry.id }, { $set: { kind: "character", dirty: true } })
        const ids = async (kind: string, as: string) => ((await read(journal(`mentions?q=ireena&kind=${kind}`, "GET", undefined, { as }))) as JournalMentionOption[]).map((item) => item.id)
        expect([await ids("npc", U.A), await ids("character", U.A)]).toEqual([[entry.id], []])
        expect([await ids("npc", U.gm), await ids("character", U.gm)]).toEqual([[], [entry.id]])
    })

    it("menção nova ao catálogo confere tipo, identidade e rótulo; a antiga fica", async () => {
        const spell = async (name: string, over = {}) => String((await Spell.collection.insertOne({ name, status: "active", ...over } as never)).insertedId)
        const [light, off] = [await spell("Luz", { originalName: "Light", image: "https://img.test/luz.png" }), await spell("Rascunho", { status: "inactive" })]
        const subclass = new mongoose.Types.ObjectId()
        const owner = String((await CharacterClass.collection.insertOne({ name: "Mago", status: "active", subclasses: [{ _id: subclass, name: "Evocador" }] } as never)).insertedId)
        const cite = (type: string, id: string, label: string) => `[${label}](#mention:${encodeURIComponent(type)}:${encodeURIComponent(id)})`
        const missing = "0123456789abcdef01234567"
        const valid = [cite("Magia", light, "Luz"), cite("Magia", light, "Light"), cite("Subclasse", `subclass:${owner}:${subclass}`, "Evocador")]
        const body = [...valid, cite("Magia", light, "Bola de Fogo"), cite("Item", light, "Tipo errado"), cite("Magia", missing, "Fantasma"), cite("Magia", off, "Inativa"), cite("Nada", light, "Tipo inventado")].join(" / ")
        const created = (await addEntry({ kind: "chapter", title: "Um", body })) as unknown as JournalEntryDraftDto
        expect(created.body).toBe([...valid, cite("Magia", light, "Luz"), "Tipo errado", "Fantasma", "Inativa", "Tipo inventado"].join(" / "))
        expect(created.removedLinks).toEqual(["Tipo errado", "Fantasma", "Inativa", "Tipo inventado"])
        expect(created.catalogImages).toEqual({ [`Magia:${light}`]: "https://img.test/luz.png" })

        await Spell.collection.deleteOne({ _id: new mongoose.Types.ObjectId(light) } as never)
        const kept = (await editEntry(created.id, created.revision, { kind: "chapter", title: "Um", body: `${created.body} Fim.` })) as JournalEntryDraftDto
        expect(kept.removedLinks).toBeUndefined()
        expect(kept.body).toBe(`${created.body} Fim.`)
    })

    it.each([
        ["entidade", "#mention&#58;Magia&#58;"],
        ["entidade no começo", "&num;mention:Magia:"],
        ["escape", "#mention\\:Magia\\:"],
    ])("menção colada com o destino em %s também é conferida", async (_form, prefix) => {
        await Spell.collection.deleteMany({ name: "Luz" })
        const light = String((await Spell.collection.insertOne({ name: "Luz", status: "active" } as never)).insertedId)
        const gone = "0123456789abcdef01234567"
        const body = `[Bola de Fogo](${prefix}${light}) / [Fantasma](${prefix}${gone}) / [Outra][m]\n\n[m]: ${prefix}${gone}`
        const created = (await addEntry({ kind: "chapter", title: "Um", body })) as unknown as JournalEntryDraftDto
        expect(created.body).toMatch(/^\[Luz\]\(#mention:Magia:[a-f0-9]{24}\) \/ Fantasma \/ Outra/)
        expect(created.removedLinks).toEqual(["Fantasma", "Outra"])
    })

    it("imagem do texto tem de estar na biblioteca desta campanha", async () => {
        const failed = await read(journal("entries", "POST", { kind: "npc", title: "A", body: "![x](#diario-imagem:0123456789abcdef01234567)" }), 400)
        expect(failed.error).toMatch(/biblioteca/)
    })

    it("o número de consultas não cresce com as menções", async () => {
        const count = async (id: string) => {
            let queries = 0
            mongoose.set("debug", () => void queries++)
            await seen(id)
            mongoose.set("debug", false)
            return queries
        }
        const people = await Promise.all(Array.from({ length: 12 }, (_, index) => published({ title: `Pessoa ${index}` })))
        const [one, many] = [people.slice(0, 1), people].map((list) => list.map((person, index) => at("npc", person.id, `Pessoa ${index}`)).join(", "))
        const [small, big] = [await published({ kind: "chapter", title: "Um", body: one }), await published({ kind: "chapter", title: "Dois", body: many })]
        expect(await count(big.id)).toBe(await count(small.id))
    })
})

describe("detalhes e tooltip", () => {
    const details = (over: Record<string, unknown> = {}) => ({ location: null, bond: "", motivation: "", roleplay: "", steps: [], reward: "", rarity: "", holder: null, map: null, participants: [], shared: [], ...over })

    it("o jogador recebe só o campo compartilhado, sem saber que há outros", async () => {
        const town = await published({ kind: "location", title: "Vallaki" })
        const npc = await published({ title: "Ireena", details: details({ location: town.id, bond: "Aliada", motivation: "Fugir do conde", roleplay: "Voz firme", shared: ["location", "bond"] }) })
        const player = await preview(npc.id)
        expect(player.entry.details).toMatchObject({ location: { id: town.id, title: "Vallaki" }, bond: "Aliada", motivation: "", roleplay: "" })
        expect(player.entry.details).not.toHaveProperty("shared")
        expect(await everything(npc.id)).not.toMatch(/Fugir do conde|Voz firme/)
        expect((await preview(npc.id, U.gm)).entry.details).toMatchObject({ motivation: "Fugir do conde", shared: ["location", "bond"] })
    })

    it("guarda só os campos do tipo e recusa referência que não existe", async () => {
        const quest = await published({ kind: "quest", title: "Resgate", status: "active", details: details({ bond: "não é de missão", steps: [{ text: "Achar a chave", done: true }], reward: "200 po", shared: ["steps", "bond"] }) })
        expect((await preview(quest.id)).entry.details).toMatchObject({ steps: [{ text: "Achar a chave", done: true }], reward: "", bond: "" })
        for (const over of [{ location: "0123456789abcdef01234567" }]) await read(journal("entries", "POST", { kind: "npc", title: "A", body: "", details: details(over) }), 400)
        await read(journal("entries", "POST", { kind: "encounter", title: "A", body: "", details: details({ participants: [{ kind: "monster", id: "0123456789abcdef01234567", count: 2 }] }) }), 400)
        await read(journal("entries", "POST", { kind: "location", title: "A", body: "", details: details({ map: "0123456789abcdef01234567" }) }), 400)
    })

    it("o mapa nunca sai da preparação e o encontro mostra os participantes", async () => {
        const map = String((await Maps.create({ campaignId: world.id, name: "Cripta secreta", currentVersionId: "v", revision: 1, updatedBy: U.gm, status: "active", createdBy: U.gm, operation: op() }))._id)
        const place = await published({ kind: "location", title: "Cripta", details: details({ map, shared: ["map"] }) })
        expect((await preview(place.id, U.gm)).entry.details?.map).toEqual({ id: map, name: "Cripta secreta" })
        expect(await everything(place.id)).not.toMatch(/Cripta secreta/)

        const monster = String((await mongoose.connection.collection("monsters").insertOne({ name: "Lobo atroz", status: "active" })).insertedId)
        const [known, hidden] = [await published({ title: "Izek" }), await addEntry({ title: "Strahd" })]
        const participants = [{ kind: "entry", id: known.id, count: 1 }, { kind: "entry", id: hidden.id, count: 1 }, { kind: "monster", id: monster, count: 3 }]
        const encounter = await published({ kind: "encounter", title: "Emboscada", details: details({ participants, shared: ["participants"] }) })
        expect((await preview(encounter.id)).entry.details?.participants).toEqual([{ count: 1, entry: expect.objectContaining({ title: "Izek" }) }, { count: 3, monster: { id: monster, name: "Lobo atroz" } }])
        expect((await preview(encounter.id, U.gm)).entry.details?.participants).toHaveLength(3)
    })

    it("última aparição respeita o que cada um vê", async () => {
        const npc = await published({ title: "Ireena" })
        await published({ kind: "chapter", title: "Capítulo público", body: at("npc", npc.id, "Ireena") })
        await addEntry({ kind: "event", title: "Plano do conde", body: at("npc", npc.id, "Ireena") })
        expect((await preview(npc.id)).lastSeen).toMatchObject({ kind: "chapter", title: "Capítulo público" })
        expect((await preview(npc.id, U.gm)).lastSeen).toMatchObject({ kind: "event", title: "Plano do conde" })
    })

    it("a ficha só aparece para quem já pode lê-la e a conhece por esse nome", async () => {
        const sheet = await addNpc("Duque Varn")
        const subject = { kind: "npc", id: sheet.id }
        const npc = await published({ title: "O Encapuzado", subject })
        expect((await preview(npc.id, U.gm)).sheet).toMatchObject({ name: "Duque Varn", detail: "ND 1/4" })
        expect((await preview(npc.id)).sheet).toBeNull()
        // Pode ler a ficha, mas o registro não diz que é ele.
        await Npcs.updateOne({ _id: sheet.id }, { $set: { controllerMemberId: world.a, "permissions.read": true } })
        expect(JSON.stringify(await preview(npc.id))).not.toContain("Varn")
        await editEntry(npc.id, npc.revision, { title: "Duque Varn", visibility: party, subject })
        expect((await preview(npc.id)).sheet).toMatchObject({ id: sheet.id, name: "Duque Varn" })
        expect((await preview(npc.id, U.B)).sheet).toBeNull()
    })

    it("prévia encurta o texto sem cortar link nem bloco", async () => {
        const target = await published({ title: "Ireena" })
        const long = `${"palavra ".repeat(72)}${at("npc", target.id, "Ireena")} continua ${"texto ".repeat(80)}`
        const npc = await published({ title: "Longo", body: `${long}\n\nSegundo.` })
        const { entry } = await preview(npc.id)
        expect(entry.body.length).toBeLessThan(700)
        expect(entry.body).not.toMatch(/\[[^\]]*$|\([^)]*$/)
        expect(entry.body.endsWith("…")).toBe(true)
        expect((await journal(`entries/${npc.id}/preview`, "GET", undefined, { as: U.admin })).status).toBe(404)
        const hidden = await addEntry({ title: "Rascunho" })
        expect((await journal(`entries/${hidden.id}/preview`, "GET", undefined, { as: U.A })).status).toBe(404)
    })
})

describe("migração journal-entry-refs", () => {
    it("preenche só o que falta e repetir não muda nada", async () => {
        const target = await addEntry({ title: "Ireena" })
        const old = await published({ kind: "chapter", title: "Antigo", body: at("npc", target.id, "Ireena") })
        await JournalEntries.collection.updateOne({ _id: new mongoose.Types.ObjectId(old.id) }, { $unset: { "draft.refs": 1, "publication.refs": 1 } })
        const before = (await JournalEntries.findById(old.id).lean())!
        expect((await journalEntryRefs()).updated).toBe(1)
        const after = (await JournalEntries.findById(old.id).lean())!
        expect([after.draft.refs, after.publication!.refs]).toEqual([[target.id], [target.id]])
        expect([after.revision, after.updatedAt]).toEqual([before.revision, before.updatedAt])
        expect((await journalEntryRefs()).updated).toBe(0)
    })
})
