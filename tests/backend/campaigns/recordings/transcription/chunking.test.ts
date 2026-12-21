import { describe, expect, it } from "vitest"
import { CHUNKING, MAX_LINE, chunkLines, needsBridge, overlapWords, parseMeanVolume, parseSilences, planChunks, sharedAudio, speechRegions, splitRegion, trimHead, trimTail } from "@/features/campaigns/recordings/transcript-chunking"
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
        const second = trimHead(chunkLines(chunks[1]!, "", [rel(chunks[1]!, phrase)]), true, { rows: first, timed: true }, sharedAudio(chunks[1]!, "head"))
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
        const merged = [...first, ...trimHead(second, true, { rows: first, timed: true }, sharedAudio(chunks[1]!, "head"))].map((l) => l.text).join(" ")
        expect(merged).toBe("Vamos abrir a porta agora E entrar devagar.")
        // Pelo outro lado (o trecho anterior repetido depois do seguinte): corta o fim.
        expect(trimTail(first, true, { rows: second, timed: true }, sharedAudio(chunks[0]!, "tail")).map((l) => l.text)).toEqual(["Vamos abrir a"])
    })

    it("com marcação de tempo, uma só palavra repetida no áudio compartilhado sai e a repetição em outro horário fica", () => {
        const chunks = planChunks([{ start: 0, end: 90000 }], 90000)
        const border = chunks[0]!.own.end
        const rel = (chunk: (typeof chunks)[number], s: { text: string; start: number; end: number }) => ({ ...s, start: s.start - chunk.start, end: s.end - chunk.start })
        const head = sharedAudio(chunks[1]!, "head")
        expect(head).toEqual({ start: border - CHUNKING.overlap, end: border + CHUNKING.overlap })
        // "agora" foi dito uma vez, na sobreposição, e as duas janelas o transcreveram.
        const first = chunkLines(chunks[0]!, "", [rel(chunks[0]!, { text: "Vamos agora", start: border - 1000, end: border + 300 })])
        const second = chunkLines(chunks[1]!, "", [rel(chunks[1]!, { text: "agora e depois", start: border - 200, end: border + 2000 })])
        expect([...first, ...trimHead(second, true, { rows: first, timed: true }, head)].map((l) => l.text)).toEqual(["Vamos agora", "e depois"])
        // "vamos voltar" dito duas vezes: antes e depois da sobreposição. Os horários mostram duas falas: nada sai.
        const before = chunkLines(chunks[0]!, "", [rel(chunks[0]!, { text: "Precisamos sair, vamos voltar", start: border - 6000, end: border - 2000 })])
        const after = chunkLines(chunks[1]!, "", [rel(chunks[1]!, { text: "vamos voltar pela ponte", start: border + 2000, end: border + 5000 })])
        expect(trimHead(after, true, { rows: before, timed: true }, head).map((l) => l.text)).toEqual(["vamos voltar pela ponte"])
        expect(trimTail(before, true, { rows: after, timed: true }, sharedAudio(chunks[0]!, "tail")).map((l) => l.text)).toEqual(["Precisamos sair, vamos voltar"])
    })

    it("com marcação de tempo, só sai a palavra cujo segmento se alinha no áudio ao da palavra repetida", () => {
        const chunks = planChunks([{ start: 0, end: 90000 }], 90000)
        const border = chunks[0]!.own.end
        const rel = (chunk: (typeof chunks)[number], s: { text: string; start: number; end: number }) => ({ ...s, start: s.start - chunk.start, end: s.end - chunk.start })
        const head = sharedAudio(chunks[1]!, "head")
        // "vamos" 28,6–29,4 s e "voltar" 29,4–29,9 s na primeira janela; uma fala nova "vamos voltar pela ponte" 29,8–30,7 s
        // na segunda. Os 100 ms comuns com "voltar" não provam nada: o segmento de "vamos" não coincide, e nada sai.
        const first = chunkLines(chunks[0]!, "", [rel(chunks[0]!, { text: "vamos", start: border - 1400, end: border - 600 }), rel(chunks[0]!, { text: "voltar", start: border - 600, end: border - 100 })])
        const second = chunkLines(chunks[1]!, "", [rel(chunks[1]!, { text: "vamos voltar pela ponte", start: border - 200, end: border + 700 })])
        expect(first.map((l) => l.text)).toEqual(["vamos", "voltar"])
        expect(trimHead(second, true, { rows: first, timed: true }, head).map((l) => l.text)).toEqual(["vamos voltar pela ponte"])
        expect(trimTail(first, true, { rows: second, timed: true }, sharedAudio(chunks[0]!, "tail")).map((l) => l.text)).toEqual(["vamos", "voltar"])
        // A frase inteira num único segmento ("vamos voltar" 28,6–29,9 s) e a fala nova 29,8–30,7 s: os 100 ms comuns entre
        // os segmentos não fazem das palavras a mesma ocorrência, e as duas falas ficam inteiras.
        const whole = chunkLines(chunks[0]!, "", [rel(chunks[0]!, { text: "vamos voltar", start: border - 1400, end: border - 100 })])
        expect(trimHead(second, true, { rows: whole, timed: true }, head).map((l) => l.text)).toEqual(["vamos voltar pela ponte"])
        expect(trimTail(whole, true, { rows: second, timed: true }, sharedAudio(chunks[0]!, "tail")).map((l) => l.text)).toEqual(["vamos voltar"])
        // Os dois segmentos coincidem com o da outra janela: a repetição sai.
        const aligned = chunkLines(chunks[0]!, "", [rel(chunks[0]!, { text: "vamos", start: border - 400, end: border - 100 }), rel(chunks[0]!, { text: "voltar", start: border - 100, end: border + 300 })])
        expect(trimHead(second, true, { rows: aligned, timed: true }, head).map((l) => l.text)).toEqual(["pela ponte"])
    })

    it("sem marcação de tempo, não duplica a fala da sobreposição nem corta por coincidência", () => {
        const chunks = planChunks([{ start: 0, end: 90000 }], 90000)
        const first = chunkLines(chunks[0]!, "O dragão desperta e olha para a mesa", null)
        const second = chunkLines(chunks[1]!, "olha para a mesa, furioso.", null)
        expect(first).toHaveLength(1)
        expect(second).toHaveLength(1)
        const head = sharedAudio(chunks[1]!, "head")
        expect(needsBridge({ rows: first, timed: false }, { rows: second, timed: false })).toBe(true)
        // A prova é o recorte compartilhado transcrito à parte: o que também está nele foi dito uma vez só.
        expect(trimHead(second, false, { rows: first, timed: false }, head, "olha para a mesa").map((l) => l.text)).toEqual(["furioso."])
        // Sem o recorte (falhou), nada sai.
        expect(trimHead(second, false, { rows: first, timed: false }, head, null).map((l) => l.text)).toEqual(["olha para a mesa, furioso."])
        // Primeira palavra truncada pelo corte ("esperta" de "desperta") ainda casa.
        expect(overlapWords("O dragão desperta agora e ruge", "esperta agora e ruge alto")).toBe(4)
        // Uma só palavra repetida ("agora") que o recorte confirma sai; o recorte com as pontas truncadas ainda vale.
        const lone = chunkLines(chunks[1]!, "agora vamos", null)
        const previous = { rows: chunkLines(chunks[0]!, "Então, agora", null), timed: false }
        expect(trimHead(lone, false, previous, head, "o agora").map((l) => l.text)).toEqual(["vamos"])
        expect(trimHead(lone, false, previous, head, "gora").map((l) => l.text)).toEqual(["vamos"])
        // Recorte que confirma duas ocorrências ("agora agora"): cada janela pode ter ouvido uma delas, e nada sai.
        expect(trimHead(lone, false, previous, head, "agora agora").map((l) => l.text)).toEqual(["agora vamos"])
        expect(trimHead(chunkLines(chunks[1]!, "olha para a mesa, furioso.", null), false, { rows: first, timed: false }, head, "olha para a mesa e olha para a mesa").map((l) => l.text)).toEqual(["olha para a mesa, furioso."])
        // Três "não" no recorte e duas palavras candidatas: "não não" se alinha em duas posições que se sobrepõem, as janelas
        // podem dividir só o do meio, e nada sai. Com dois "não" no recorte, o alinhamento é único e a repetição sai.
        const no = chunkLines(chunks[1]!, "não não, espera", null)
        const before = { rows: chunkLines(chunks[0]!, "Eu disse não não", null), timed: false }
        expect(trimHead(no, false, before, head, "não não não").map((l) => l.text)).toEqual(["não não, espera"])
        expect(trimHead(no, false, before, head, "não não").map((l) => l.text)).toEqual(["espera"])
        // Recorte que não contém a repetição: são duas falas, e a borda fica (marcada `corte`, incerta).
        expect(trimHead(lone, false, previous, head, "silêncio").map((l) => l.text)).toEqual(["agora vamos"])
        expect(lone[0]!.corte).toBe(true)
        const long = "um dois três quatro cinco seis sete oito nove dez onze doze treze catorze"
        expect(trimHead(chunkLines(chunks[1]!, long, null), false, { rows: chunkLines(chunks[0]!, long, null), timed: false }, head, "treze catorze").map((l) => l.text)).toEqual([long])
        // Sem palavra em comum na borda, o recorte nem é pedido; com marcação dos dois lados, também não.
        expect(needsBridge(previous, { rows: chunkLines(chunks[1]!, "vamos embora", null), timed: false })).toBe(false)
        expect(needsBridge({ rows: first, timed: true }, { rows: second, timed: true })).toBe(false)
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
    it("só afirma silêncio depois do alcance de uma fala que pode ter começado na página anterior", () => {
        const wide = { ...r, intervals: [{ start: 0, end: 400000 }], segments: [] }
        const window = [line("b1", "b", 100000, 101000), line("a2", "a", 136000, 138000), line("a3", "a", 260000, 261000)]
        const items = buildTimeline(window, wide, { coverage: { start: 100000, end: 261000 }, silenceFrom: 100000 + MAX_LINE })
        const silences = items.filter((i) => i.type === "silence")
        expect(silences).toHaveLength(1)
        expect(silences[0]).toMatchObject({ at: 160500 })
    })
    it("não agrupa falas sobrepostas do mesmo falante", () => {
        expect(simultaneous([line("1", "a", 0, 5000), line("2", "a", 1000, 2000)])).toHaveLength(2)
    })
})
