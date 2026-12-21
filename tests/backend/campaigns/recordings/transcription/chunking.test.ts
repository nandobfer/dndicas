import { describe, expect, it } from "vitest"
import { CHUNKING, chunkLines, overlapWords, parseMeanVolume, parseSilences, planChunks, speechRegions, splitRegion, trimHead, trimTail } from "@/features/campaigns/recordings/transcript-chunking"
import { buildTimeline, simultaneous } from "@/features/campaigns/recordings/transcript-timeline"
import type { TranscriptLine } from "@/features/campaigns/recordings/transcript-types"

describe("segmentação das faixas", () => {
    it("corta no silêncio, descarta ruído curto e não gera trecho para faixa só de silêncio", () => {
        const length = 120000
        const regions = speechRegions(
            [
                { start: 0, end: 5000 },
                { start: 12000, end: 12700 },
                { start: 20000, end: 50000 },
                { start: 50200, end: 120000 },
            ],
            length,
        )
        // 50000–50200 (200 ms) é ruído.
        expect(regions).toEqual([
            { start: 5000, end: 12000 },
            { start: 12700, end: 20000 },
        ])
        const chunks = planChunks(regions, length)
        // Silêncio interno de 700 ms < 1,2 s: as duas falas ficam no mesmo trecho.
        expect(chunks).toHaveLength(1)
        expect(chunks[0]).toMatchObject({ start: 5000 - CHUNKING.pad, end: 20000 + CHUNKING.pad, forced: { start: false, end: false } })
        expect(planChunks(speechRegions([{ start: 0, end: 60000 }], 60000), 60000)).toEqual([])
    })

    it("a margem no silêncio nunca entra na fala vizinha", () => {
        const chunks = planChunks(
            [
                { start: 1000, end: 29000 },
                { start: 29300, end: 40000 },
            ],
            50000,
        )
        expect(chunks).toHaveLength(2)
        expect(chunks[0]!.end).toBeLessThanOrEqual(29150)
        expect(chunks[1]!.start).toBeGreaterThanOrEqual(29150)
    })

    it("divide a fala longa pela segunda passada e, sem silêncio, corta à força com sobreposição e posse pelo ponto médio", () => {
        expect(splitRegion({ start: 0, end: 90000 }, [{ start: 40000, end: 40300 }])).toEqual([
            { start: 0, end: 40000 },
            { start: 40300, end: 90000 },
        ])
        const chunks = planChunks([{ start: 0, end: 90000 }], 90000)
        expect(chunks).toHaveLength(3)
        expect(chunks[0]!.forced).toEqual({ start: false, end: true })
        expect(chunks[1]!.start).toBe(chunks[1]!.own.start - CHUNKING.overlap)
        expect(chunks[1]!.end).toBe(chunks[1]!.own.end + CHUNKING.overlap)
        // A mesma frase cruza a borda e aparece nos dois trechos: a reconciliação com o vizinho a deixa uma vez só.
        const border = chunks[0]!.own.end
        const rel = (chunk: (typeof chunks)[number], s: { text: string; start: number; end: number }) => ({ ...s, start: s.start - chunk.start, end: s.end - chunk.start })
        const phrase = { text: "frase na borda", start: border - 600, end: border + 400 }
        const first = chunkLines(chunks[0]!, "", [rel(chunks[0]!, phrase)])
        const second = trimHead(chunkLines(chunks[1]!, "", [rel(chunks[1]!, phrase)]), first.map((l) => l.text).join(" "))
        expect([...first, ...second].map((l) => l.text)).toEqual(["frase na borda"])
        expect(first[0]!.corte).toBe(true)
        // Inteira dentro da sobreposição: só o trecho dono daquele tempo fica com ela, sem perda.
        const inside = { text: "dentro", start: border + 200, end: border + 900 }
        expect(chunkLines(chunks[0]!, "", [rel(chunks[0]!, inside)])).toEqual([])
        expect(chunkLines(chunks[1]!, "", [rel(chunks[1]!, inside)]).map((l) => l.text)).toEqual(["dentro"])
    })

    it("reconcilia a borda quando cada janela divide a frase de um jeito", () => {
        const chunks = planChunks([{ start: 0, end: 90000 }], 90000)
        const border = chunks[0]!.own.end
        const rel = (chunk: (typeof chunks)[number], s: { text: string; start: number; end: number }) => ({ ...s, start: s.start - chunk.start, end: s.end - chunk.start })
        // A primeira janela termina a frase dentro da sobreposição; a segunda começa no meio dela, com outra marcação.
        const first = chunkLines(chunks[0]!, "", [rel(chunks[0]!, { text: "Vamos abrir a porta agora", start: border - 2500, end: border + 1000 })])
        const second = chunkLines(chunks[1]!, "", [
            rel(chunks[1]!, { text: "porta agora.", start: border - 1400, end: border + 1000 }),
            rel(chunks[1]!, { text: "E entrar devagar.", start: border + 1100, end: border + 3000 }),
        ])
        const merged = [...first, ...trimHead(second, first.map((l) => l.text).join(" "))].map((l) => l.text).join(" ")
        expect(merged).toBe("Vamos abrir a porta agora E entrar devagar.")
        // Pelo outro lado (o trecho anterior repetido depois do seguinte): corta o fim.
        expect(trimTail(first, "porta agora. E entrar").map((l) => l.text)).toEqual(["Vamos abrir a"])
    })

    it("sem marcação de tempo, não duplica a fala da sobreposição nem corta por coincidência", () => {
        const chunks = planChunks([{ start: 0, end: 90000 }], 90000)
        const first = chunkLines(chunks[0]!, "O dragão desperta e olha para a mesa", null)
        const second = chunkLines(chunks[1]!, "olha para a mesa, furioso.", null)
        expect(first).toHaveLength(1)
        expect(second).toHaveLength(1)
        expect(trimHead(second, first[0]!.text).map((l) => l.text)).toEqual(["furioso."])
        // Primeira palavra truncada pelo corte ("esperta" de "desperta") ainda casa.
        expect(overlapWords("O dragão desperta agora e ruge", "esperta agora e ruge alto")).toBe(4)
        // Uma só palavra em comum não é sobreposição.
        expect(trimHead(chunkLines(chunks[1]!, "mesa nova", null), "olha a mesa").map((l) => l.text)).toEqual(["mesa nova"])
    })

    it("sem segmentos, o trecho inteiro vira uma linha; texto vazio não gera linha", () => {
        const [chunk] = planChunks([{ start: 1000, end: 5000 }], 10000)
        expect(chunkLines(chunk!, " Olá, mesa. ", null)).toEqual([{ start: chunk!.start, end: chunk!.end, text: "Olá, mesa.", corte: false }])
        expect(chunkLines(chunk!, "  ", null)).toEqual([])
    })

    it("lê a saída do silencedetect e do volumedetect", () => {
        const stderr = "[silencedetect @ 0x1] silence_start: 0\n[silencedetect @ 0x1] silence_end: 1.5 | silence_duration: 1.5\nmean_volume: -27.3 dB\n[silencedetect @ 0x1] silence_start: 9.25"
        expect(parseSilences(stderr, 10000)).toEqual([
            { start: 0, end: 1500 },
            { start: 9250, end: 10000 },
        ])
        expect(parseMeanVolume(stderr)).toBe(-27.3)
        expect(parseMeanVolume("nada")).toBeNull()
    })
})

describe("linha do tempo da transcrição", () => {
    const line = (id: string, member: string, at: number, end: number): TranscriptLine => ({ id, member, track: member, at, end, text: id, character: null, uncertain: [], edited: false })
    const r = {
        startedAt: 0,
        intervals: [
            { start: 0, end: 100000 },
            { start: 160000, end: 200000 },
        ],
        segments: [{ id: "g", member: "b", start: 170000, end: 175000, gap: true }],
        people: [
            { id: "a", name: "Ana", color: "#fff", role: "owner", periods: [] },
            { id: "b", name: "Bia", color: "#fff", role: "player", periods: [] },
        ],
    }
    it("agrupa falas simultâneas de falantes diferentes e preserva silêncio, pausa e lacuna", () => {
        const lines = [line("1", "a", 1000, 5000), line("2", "b", 3000, 6000), line("3", "a", 6500, 8000), line("4", "a", 40000, 42000), line("5", "b", 165000, 167000)]
        expect(simultaneous(lines).map((g) => g.map((l) => l.id))).toEqual([["1", "2"], ["3"], ["4"], ["5"]])
        const items = buildTimeline(lines, r)
        expect(items.map((i) => i.type)).toEqual(["lines", "lines", "silence", "lines", "pause", "lines", "gap"])
        expect(items.find((i) => i.type === "silence")).toMatchObject({ label: "Silêncio · 32 s" })
        expect(items.find((i) => i.type === "pause")).toMatchObject({ label: "Gravação pausada · 1 min" })
        expect(items.find((i) => i.type === "gap")).toMatchObject({ label: "Lacuna · áudio de Bia indisponível 00:02:50–00:02:55" })
    })
    it("não afirma silêncio fora da janela carregada nem onde o filtro escondeu falas", () => {
        // Janela aberta no meio de uma conversa contínua (há páginas antes e depois).
        const window = [line("7", "a", 60000, 62000), line("8", "b", 62500, 64000)]
        const paged = buildTimeline(window, r, { coverage: { start: 60000, end: 64000 } })
        expect(paged.map((i) => i.type)).toEqual(["lines", "lines"])
        // A pausa e a lacuna fora da janela também não aparecem.
        expect(paged.some((i) => i.type === "pause" || i.type === "gap")).toBe(false)
        // Filtro só com Ana: Bia falou no intervalo, então não é silêncio.
        const all = [line("1", "a", 1000, 3000), ...Array.from({ length: 6 }, (_, k) => line(`b${k}`, "b", 4000 + k * 5000, 8000 + k * 5000)), line("2", "a", 40000, 42000)]
        const filtered = buildTimeline(
            all.filter((l) => l.member === "a"),
            r,
            { evidence: all },
        )
        expect(filtered.some((i) => i.type === "silence")).toBe(false)
        expect(buildTimeline(all.filter((l) => l.member === "a"), r).some((i) => i.type === "silence")).toBe(true)
    })
    it("não agrupa falas sobrepostas do mesmo falante", () => {
        expect(simultaneous([line("1", "a", 0, 5000), line("2", "a", 1000, 2000)])).toHaveLength(2)
    })
})
