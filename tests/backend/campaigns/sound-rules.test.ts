import { createHash } from "node:crypto"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { applyCommand, clock, drift, initialChannels, latestSound, positionAt, settle, type SyncedSound } from "@/features/campaigns/sound/playback"
import { noFilter, searchTracks } from "@/features/campaigns/sound/search"
import { factoryTracks, libraryKey, soundCommand, soundLibrary, type ChannelState, type LibraryTrack } from "@/features/campaigns/sound/schema"
import { importLibrary } from "../../../scripts/import-sound-library"

const playing = (over: Partial<ChannelState> = {}): ChannelState => ({
    trackId: "a",
    durationMs: 10_000,
    status: "tocando",
    positionMs: 0,
    startedAt: 1000,
    loop: true,
    volume: 40,
    revision: 3,
    ...over,
})

describe("acervo de fábrica", () => {
    it("traz as sete coleções, três dificuldades e os 12 ambientes, com arquivos e identificadores únicos", () => {
        const music = soundLibrary.filter((t) => t.canal === "musica")
        const groups = Map.groupBy(music, (t) => t.categoria)
        expect([...groups.values()].map((tracks) => tracks.length)).toEqual([8, 6, 4, 6, 6, 5, 5])
        expect(music.every((t) => t.situacao && t.emocao && ["Baixa", "Média", "Alta"].includes(t.intensidade!))).toBe(true)
        expect(groups.get("Masmorras e dragões")?.filter((t) => t.situacao === "Combate").map((t) => t.cenario))
            .toEqual(["Batalha normal", "Batalha difícil / épica", "Chefe / mortal"])
        expect(new Set(soundLibrary.filter((t) => t.canal === "ambiente").map((t) => t.cenario)).size).toBe(12)
        for (const field of ["id", "sha256", "arquivo"] as const) expect(new Set(soundLibrary.map((t) => t[field])).size).toBe(52)
        expect(soundLibrary.every((t) => /^[a-f\d]{64}$/.test(t.sha256) && t.duracaoMs > 0 && t.bytes > 0)).toBe(true)
        expect(soundLibrary.every((t) => soundCommand.safeParse({ action: "play", channel: t.canal, trackId: t.id }).success)).toBe(true)
    })
    it.each(["taverna", "ruinas", "RUÍNAS", "boss"])("encontra %s sem depender de acento ou caixa", (query) => {
        const found = searchTracks(factoryTracks, { ...noFilter, query })
        expect(found.length).toBeGreaterThan(0)
        expect(found.length).toBeLessThan(soundLibrary.length)
    })
    it("combina busca, tipo e categoria e limpa os filtros", () => {
        const all = searchTracks(factoryTracks, noFilter)
        expect(all).toHaveLength(52)
        expect(searchTracks(factoryTracks, { ...noFilter, kind: "ambiente" })).toHaveLength(12)
        expect(searchTracks(factoryTracks, { ...noFilter, category: "Alta fantasia", kind: "ambiente" })).toEqual([])
        expect(searchTracks(factoryTracks, { ...noFilter, query: "  " })).toHaveLength(52)
        expect(searchTracks(factoryTracks, { ...noFilter, query: "xyz inexistente" })).toEqual([])
    })
    it("encontra situações entre coleções e cruza os filtros com as palavras da busca", () => {
        const combat = { ...noFilter, situation: "Combate" }
        expect(searchTracks(factoryTracks, combat)).toHaveLength(7)
        expect(searchTracks(factoryTracks, { ...noFilter, query: "combate gotico" }).map((t) => t.title)).toEqual(["O Senhor da Noite"])
        expect(searchTracks(factoryTracks, { ...noFilter, query: "exploracao natal" }).length).toBeGreaterThan(0)
        const sea = { ...combat, query: "kraken", category: "Os horrores das profundezas", emotion: "Medo", intensity: "Alta" }
        expect(searchTracks(factoryTracks, sea).map((t) => t.title)).toEqual(["Aquilo que Desperta"])
        expect(searchTracks(factoryTracks, { ...sea, intensity: "Baixa" })).toEqual([])
    })
})

describe("posição e comandos", () => {
    it("calcula a posição tocando, em repetição, pausada e no fim", () => {
        expect(positionAt(playing(), 5000)).toBe(4000)
        expect(positionAt(playing(), 25_000)).toBe(4000)
        expect(positionAt(playing({ status: "pausado", positionMs: 700, startedAt: null }), 99_000)).toBe(700)
        expect(positionAt(playing({ loop: false }), 99_000)).toBe(10_000)
        expect(settle(playing({ loop: false }), 10_999).status).toBe("tocando")
        expect(settle(playing({ loop: false }), 11_000)).toMatchObject({ status: "parado", positionMs: 0, trackId: "a" })
        expect(settle(playing(), 99_000).status).toBe("tocando")
    })
    it("pausa e retoma do mesmo ponto; parar volta ao início e mantém a faixa", () => {
        const paused = applyCommand(playing(), { action: "pause", channel: "musica" }, 4000)
        expect(paused).toMatchObject({ status: "pausado", positionMs: 3000, startedAt: null, revision: 4 })
        const resumed = applyCommand(paused, { action: "resume", channel: "musica" }, 60_000)
        expect(positionAt(resumed, 61_000)).toBe(4000)
        expect(applyCommand(resumed, { action: "stop", channel: "musica" }, 61_000)).toMatchObject({ status: "parado", positionMs: 0, trackId: "a", volume: 40 })
    })
    it("trocar a faixa começa do zero e preserva volume e repetição", () => {
        const next = applyCommand(playing({ loop: false }), { action: "play", channel: "musica", trackId: "b" }, 5000, 7000)
        expect(next).toMatchObject({ trackId: "b", durationMs: 7000, positionMs: 0, startedAt: 5000, volume: 40, loop: false, revision: 4 })
    })
    it("mudar a repetição ou o volume não move a posição", () => {
        const once = applyCommand(playing(), { action: "loop", channel: "musica", loop: false }, 25_000)
        expect(positionAt(once, 25_000)).toBe(4000)
        expect(settle(once, 25_000).status).toBe("tocando")
        const quiet = applyCommand(playing(), { action: "volume", channel: "musica", volume: 0 }, 25_000)
        expect(quiet).toMatchObject({ volume: 0, status: "tocando" })
        expect(positionAt(quiet, 25_000)).toBe(4000)
    })
    it("faixa terminada recomeça do início e canal vazio não retoma", () => {
        expect(applyCommand(playing({ loop: false }), { action: "resume", channel: "musica" }, 50_000)).toMatchObject({ status: "tocando", positionMs: 0, startedAt: 50_000 })
        expect(applyCommand(initialChannels().musica, { action: "resume", channel: "musica" }, 5).status).toBe("parado")
    })
    it("recusa volume fora de 0 a 100, canal e ação desconhecidos", () => {
        for (const volume of [-1, 101, 5.5]) expect(soundCommand.safeParse({ action: "volume", channel: "musica", volume }).success).toBe(false)
        expect(soundCommand.safeParse({ action: "volume", channel: "efeito", volume: 5 }).success).toBe(false)
        expect(soundCommand.safeParse({ action: "play", channel: "musica", trackId: "../x" }).success).toBe(false)
    })
    it("guarda a maior revisão de cada canal separadamente", () => {
        const at = (musica: number, ambiente: number): SyncedSound => ({
            now: 0,
            offset: 0,
            channels: { musica: playing({ revision: musica }), ambiente: playing({ revision: ambiente }) },
        })
        const merged = latestSound(at(5, 1), at(4, 2))
        expect([merged.channels.musica.revision, merged.channels.ambiente.revision]).toEqual([5, 2])
    })
    it("mede o desvio pela volta mais curta e formata o relógio", () => {
        expect(drift(9900, 100, 10_000, true)).toBe(200)
        expect(drift(9900, 100, 10_000, false)).toBe(9800)
        expect(clock(125_400)).toBe("2:05")
    })
})

describe("importação do acervo", () => {
    let dir: string
    const track = (name: string, body: string) =>
        ({ id: name, arquivo: `${name}.mp3`, sha256: createHash("sha256").update(body).digest("hex") }) as LibraryTrack
    const tracks = [track("um", "1"), track("dois", "2")]
    const stored = new Map<string, Buffer>()
    let writes: string[]
    const storage = {
        read: async (key: string) => stored.get(key) ?? null,
        write: async (key: string, body: Buffer) => {
            writes.push(key)
            stored.set(key, body)
        },
    }
    const run = (apply: boolean) => importLibrary({ source: dir, storage, apply, tracks, log: () => {} })
    beforeEach(async () => {
        dir = await mkdtemp(path.join(tmpdir(), "acervo-"))
        await mkdir(path.join(dir, "zip"))
        await writeFile(path.join(dir, "um.mp3"), "1")
        await writeFile(path.join(dir, "zip", "dois.mp3"), "2")
        stored.clear()
        writes = []
    })
    afterEach(() => rm(dir, { recursive: true, force: true }))
    it("simula sem gravar, envia uma vez e não reenvia", async () => {
        expect(await run(false)).toEqual({ kept: 0, missing: 2, different: 0, sent: 0 })
        expect(writes).toEqual([])
        expect(await run(true)).toMatchObject({ missing: 2, sent: 2 })
        expect(writes).toEqual(tracks.map(libraryKey))
        expect(await run(true)).toEqual({ kept: 2, missing: 0, different: 0, sent: 0 })
        expect(writes).toHaveLength(2)
    })
    it("corrige objeto divergente no storage", async () => {
        stored.set(libraryKey(tracks[0]!), Buffer.from("truncado")).set(libraryKey(tracks[1]!), Buffer.from("2"))
        expect(await run(true)).toEqual({ kept: 1, missing: 0, different: 1, sent: 1 })
        expect(writes).toEqual([libraryKey(tracks[0]!)])
    })
    it("arquivo corrompido ou ausente impede qualquer envio", async () => {
        await writeFile(path.join(dir, "um.mp3"), "outro")
        await rm(path.join(dir, "zip", "dois.mp3"))
        await expect(run(true)).rejects.toThrow(/um\.mp3: SHA-256 diferente[\s\S]*dois\.mp3: arquivo não encontrado/)
        expect(writes).toEqual([])
    })
    it("falha do storage na leitura interrompe em vez de virar ausência", async () => {
        await expect(
            importLibrary({ source: dir, tracks, apply: true, log: () => {}, storage: { ...storage, read: () => Promise.reject(new Error("403")) } }),
        ).rejects.toThrow("403")
        expect(writes).toEqual([])
    })
})
