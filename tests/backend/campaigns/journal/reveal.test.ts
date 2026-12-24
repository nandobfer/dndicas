import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RevealDto } from "@/features/campaigns/journal/reveal"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { Assets } from "@/features/campaigns/models/media"
import { presentations } from "@/features/campaigns/server/media/realtime"
import { addEntry, editEntry, journal, op, read, setupWorld, world } from "../world/fixture"
import { publish, state, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => ({ ...(await import("../world/mocks")).storage, storageErrorInfo: () => ({ kind: "unknown" }) }))
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U).filter((id) => !barred.has(id)) }))

/** Contas que perderam a permissão de jogar, com o vínculo ainda ativo. */
const barred = vi.hoisted(() => new Set<string>())
setupWorld()
const sent = vi.fn()
beforeEach(() => {
    presentations.add(sent)
})
afterEach(() => {
    presentations.delete(sent)
    barred.clear()
    sent.mockReset()
})

const SECRET = "O duque mente"
const image = async (exposure?: string) => String((await Assets.create({ campaignId: world.id, memberId: "m", createdBy: U.gm, name: "Carta", mime: "image/png", size: 1, key: `media/${op()}`, origin: "upload", status: "ready", ...(exposure ? { exposure } : {}) }))._id)
const addLetter = (over: Record<string, unknown> = {}) => addEntry({ kind: "document", title: "Carta do duque", body: "Venha à cripta ao anoitecer.", ...over })
const act = (id: string, action: string, body: object, rev: number, status = 200, as?: string) => read(journal(`entries/${id}/${action}`, "POST", body, { rev, ...(as ? { as } : {}) }), status) as Promise<RevealDto & { error: string }>
const sees = async (id: string, as: string) => (await journal(`entries/${id}`, "GET", undefined, { as })).status === 200
const text = async (path: string, as: string) => JSON.stringify(await (await journal(path, "GET", undefined, { as })).json())

describe("revelar e recolher documento", () => {
    it("Ana lê, e Bruno não acha a carta em lugar nenhum", async () => {
        const asset = await image("players")
        const doc = await addLetter({ attachments: [asset] })
        expect(await sees(doc.id, U.A)).toBe(false)
        const shown = await act(doc.id, "reveal", { to: [world.a] }, doc.revision)
        expect(shown.visibility).toEqual({ mode: "members", memberIds: [world.a] })
        expect([await sees(doc.id, U.A), await sees(doc.id, U.B)]).toEqual([true, false])
        for (const path of ["entries", "search?q=anoitecer", "mentions?q=Carta", "chronology", "gallery"]) expect(await text(path, U.B), path).not.toMatch(/duque|cripta/i)
        const url = `entries/${doc.id}/attachments/${asset}`
        expect((await journal(url, "GET", undefined, { as: U.A })).status).toBe(200)
        expect((await journal(url, "GET", undefined, { as: U.B })).status).toBe(404)
        // O aviso não diz o quê.
        expect(JSON.stringify(publish.mock.calls)).not.toMatch(/Carta|duque|cripta/)
    })

    it("revelar soma leitores, e repetir não muda nem avisa de novo", async () => {
        const doc = await addLetter()
        const one = await act(doc.id, "reveal", { to: [world.a] }, doc.revision)
        const both = await act(doc.id, "reveal", { to: [world.b] }, one.revision)
        expect(both.visibility.memberIds.sort()).toEqual([world.a, world.b].sort())
        publish.mockClear()
        const again = await act(doc.id, "reveal", { to: [world.b] }, one.revision)
        expect(again.revision).toBe(both.revision)
        expect(publish).not.toHaveBeenCalled()
        // Outra janela mudou os leitores antes: a versão antiga não passa por cima.
        await act(doc.id, "reveal", { to: "all" }, one.revision, 409)
        expect((await act(doc.id, "reveal", { to: "all" }, both.revision)).visibility.mode).toBe("party")
    })

    it("recolher de um só mantém o resto, e de todos volta a ser do mestre", async () => {
        const doc = await addLetter()
        const all = await act(doc.id, "reveal", { to: "all" }, doc.revision)
        const left = await act(doc.id, "withdraw", { from: [world.a] }, all.revision)
        expect([await sees(doc.id, U.A), await sees(doc.id, U.B)]).toEqual([false, true])
        await act(doc.id, "withdraw", { from: "all" }, left.revision)
        expect([await sees(doc.id, U.A), await sees(doc.id, U.B)]).toEqual([false, false])
        expect((await JournalEntries.findById(doc.id).lean())!.publication ?? null).toBeNull()
    })

    it("diz quem consegue ler de fato: quem perdeu a permissão ou não tem nada publicado não conta", async () => {
        const doc = await addLetter()
        expect(((await read(journal(`entries/${doc.id}/reveal`))) as RevealDto).readers).toEqual([])
        const all = await act(doc.id, "reveal", { to: "all" }, doc.revision)
        expect([...all.readers].sort()).toEqual([world.a, world.b].sort())
        barred.add(U.B)
        const now = (await read(journal(`entries/${doc.id}/reveal`))) as RevealDto
        expect(now.readers).toEqual([world.a])
        const none = await act(doc.id, "withdraw", { from: [world.a] }, now.revision)
        expect(none.visibility.memberIds).toEqual([world.b])
        expect(none.readers).toEqual([])
    })

    it("trecho só do mestre não sai na prévia, na resposta nem no evento", async () => {
        const doc = await addLetter({ body: `Venha à cripta.\n\n> [!segredo] Verdade\n> ${SECRET}.` })
        const before = (await read(journal(`entries/${doc.id}/reveal`))) as RevealDto
        const shown = await act(doc.id, "reveal", { to: [world.a], present: true }, doc.revision)
        expect(before.copy!.body).toContain("Venha à cripta")
        expect(JSON.stringify([before.copy, shown.copy])).not.toContain(SECRET)
        expect(await text(`entries/${doc.id}`, U.A)).not.toContain(SECRET)
        expect(JSON.stringify([publish.mock.calls, sent.mock.calls])).not.toMatch(/duque|cripta|Carta/)
    })

    it("a imagem só do mestre impede a revelação e diz o motivo", async () => {
        const doc = await addLetter({ attachments: [await image("master")] })
        const preview = (await read(journal(`entries/${doc.id}/reveal`))) as RevealDto
        expect(preview.copy).toBeNull()
        expect(preview.blocked).toBeTruthy()
        await act(doc.id, "reveal", { to: [world.a] }, doc.revision, 400)
        expect(await sees(doc.id, U.A)).toBe(false)
    })

    it("abre na tela só de quem o mestre escolheu, e não antes de revelar", async () => {
        const doc = await addLetter()
        await act(doc.id, "present", { to: "all" }, doc.revision, 409)
        const shown = await act(doc.id, "reveal", { to: [world.a], present: true }, doc.revision)
        expect(sent).toHaveBeenCalledWith(world.id, { type: "document-present", entryId: doc.id, presentationId: expect.any(String) }, [world.a])
        await act(doc.id, "present", { to: [world.a] }, shown.revision)
        expect(sent).toHaveBeenCalledTimes(2)
    })

    it("jogador, simulação, outra campanha e outro tipo de registro são recusados", async () => {
        const doc = await addLetter()
        await act(doc.id, "reveal", { to: "all" }, doc.revision)
        for (const action of ["reveal", "withdraw", "present"]) expect((await journal(`entries/${doc.id}/${action}`, "POST", { to: "all" }, { as: U.A, rev: 2 })).status, action).toBeGreaterThanOrEqual(400)
        expect((await journal(`entries/${doc.id}/reveal`, "GET", undefined, { as: U.A })).status).toBeGreaterThanOrEqual(403)
        state.realUserId = U.admin
        expect((await journal(`entries/${doc.id}/reveal`, "POST", { to: "all" }, { rev: 2 })).status).toBeGreaterThanOrEqual(400)
        state.realUserId = undefined
        expect((await journal(`entries/${doc.id}/reveal`, "GET", undefined, { campaign: world.other })).status).toBe(404)
        const npc = await addEntry()
        await act(npc.id, "reveal", { to: "all" }, npc.revision, 404)
        await act(doc.id, "reveal", { to: ["f".repeat(24)] }, 2, 200)
    })

    it("a edição salva depois continua escondida até ser liberada, e recolher não a libera", async () => {
        const doc = await addLetter()
        const shown = await act(doc.id, "reveal", { to: "all" }, doc.revision)
        const saved = await editEntry(doc.id, shown.revision, { kind: "document", title: "Carta do duque", body: "Versão nova da carta.", visibility: { mode: "party", memberIds: [] } })
        const now = (await read(journal(`entries/${doc.id}/reveal`))) as RevealDto
        const left = await act(doc.id, "withdraw", { from: [world.a] }, now.revision ?? saved.revision)
        const body = await text(`entries/${doc.id}`, U.B)
        expect(body.includes("Versão nova")).toBe(!now.pending)
        expect(left.visibility.memberIds).toEqual([world.b])
    })
})
