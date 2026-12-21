/**
 * Segmentação das faixas para a transcrição (DND-101). Função pura: o worker detecta os silêncios com o ffmpeg e esta
 * função decide os trechos. Os cortes caem no silêncio; uma fala contínua longa demais é cortada à força com
 * sobreposição: o que fica inteiro na sobreposição pertence ao vizinho, e o texto repetido na borda é reconciliado
 * com a resposta do vizinho (`trimHead`/`trimTail`) antes de gravar, com ou sem marcação de tempo do provedor.
 * Todos os tempos em ms, relativos ao início da faixa.
 */
import { normalizeSearch } from "./transcript-types"

export type Range = { start: number; end: number }
export type PlannedChunk = {
    start: number
    end: number
    /** Faixa própria: uma linha com o ponto médio fora dela pertence ao trecho vizinho. */
    own: Range
    /** Borda cortada à força (no meio da fala). */
    forced: { start: boolean; end: boolean }
}

export const CHUNKING = {
    /** Limiar de silêncio do `silencedetect`. */
    noise: "-35dB",
    /** Silêncio mínimo para separar falas. */
    silence: 600,
    /** Silêncio mínimo na segunda passada, dentro de uma fala longa. */
    refineSilence: 250,
    /** Fala mais curta que isso é ruído. */
    minSpeech: 400,
    /** Falas separadas por menos que isso ficam no mesmo trecho. */
    mergeGap: 1200,
    /** Duração alvo do trecho. */
    target: 30000,
    /** Acima disso, a fala contínua é redividida e, sem silêncio, cortada à força. */
    max: 60000,
    /** Margem estendida dentro do silêncio. */
    pad: 250,
    /** Sobreposição nos cortes forçados. */
    overlap: 1500,
} as const

/** Regiões de fala: o complemento dos silêncios, sem o ruído curto. */
export function speechRegions(silences: readonly Range[], length: number, minSpeech: number = CHUNKING.minSpeech): Range[] {
    const sorted = [...silences].map((s) => ({ start: Math.max(0, s.start), end: Math.min(length, s.end) })).sort((a, b) => a.start - b.start)
    const out: Range[] = []
    let cursor = 0
    for (const s of sorted) {
        if (s.start > cursor) out.push({ start: cursor, end: s.start })
        cursor = Math.max(cursor, s.end)
    }
    if (cursor < length) out.push({ start: cursor, end: length })
    return out.filter((r) => r.end - r.start >= minSpeech)
}

/** Divide uma região de fala pelos silêncios curtos encontrados dentro dela (segunda passada). */
export function splitRegion(region: Range, inner: readonly Range[]): Range[] {
    const local = inner.filter((s) => s.end > region.start && s.start < region.end)
    if (!local.length) return [region]
    return speechRegions(local, region.end, 1).filter((r) => r.end > region.start).map((r) => ({ start: Math.max(r.start, region.start), end: r.end }))
}

/** Agrupa as regiões em trechos, com margem no silêncio e corte forçado nas falas contínuas acima do máximo. */
export function planChunks(regions: readonly Range[], length: number, options: Partial<typeof CHUNKING> = {}): PlannedChunk[] {
    const o = { ...CHUNKING, ...options }
    const sorted = [...regions].filter((r) => r.end > r.start).sort((a, b) => a.start - b.start)
    const groups: Range[] = []
    for (const r of sorted) {
        const last = groups.at(-1)
        if (last && r.start - last.end < o.mergeGap && r.end - last.start <= o.target) last.end = Math.max(last.end, r.end)
        else groups.push({ ...r })
    }
    const chunks: PlannedChunk[] = []
    groups.forEach((g, index) => {
        const previous = groups[index - 1],
            next = groups[index + 1]
        // A margem nunca entra na fala vizinha: no máximo metade do silêncio entre os dois.
        const before = Math.min(o.pad, previous ? (g.start - previous.end) / 2 : g.start),
            after = Math.min(o.pad, next ? (next.start - g.end) / 2 : length - g.end)
        const start = Math.max(0, Math.floor(g.start - before)),
            end = Math.min(length, Math.ceil(g.end + after))
        if (g.end - g.start <= o.max) {
            chunks.push({ start, end, own: { start, end }, forced: { start: false, end: false } })
            return
        }
        const pieces = Math.ceil((g.end - g.start) / o.target),
            step = (g.end - g.start) / pieces
        for (let k = 0; k < pieces; k++) {
            const ownStart = k ? Math.round(g.start + k * step) : start,
                ownEnd = k < pieces - 1 ? Math.round(g.start + (k + 1) * step) : end
            chunks.push({
                start: k ? Math.max(start, ownStart - o.overlap) : start,
                end: k < pieces - 1 ? Math.min(end, ownEnd + o.overlap) : end,
                own: { start: ownStart, end: ownEnd },
                forced: { start: k > 0, end: k < pieces - 1 },
            })
        }
    })
    return chunks
}

/** Linha do trecho (tempos relativos ao início da faixa). */
export type ChunkLine = { start: number; end: number; text: string; corte: boolean }

/**
 * Converte o resultado de um trecho em linhas. Com segmentos, cada um vira uma linha deslocada do início do trecho;
 * sem eles, o trecho inteiro vira uma linha. Nas bordas forçadas, a linha inteira dentro da sobreposição (fora da
 * faixa própria) é do vizinho, que a cobre na faixa dele; a que cruza a borda fica e o texto repetido é cortado
 * depois, contra a resposta do vizinho. Decidir só pelo ponto médio duplicaria a fala sem marcação de tempo e
 * perderia ou duplicaria a frase quando cada janela a divide de um jeito.
 */
export function chunkLines(chunk: PlannedChunk, text: string, segments: readonly { text: string; start: number; end: number }[] | null): ChunkLine[] {
    const rows = segments?.length
        ? segments.map((s) => ({ start: chunk.start + Math.max(0, s.start), end: chunk.start + Math.max(s.start, s.end), text: s.text.trim() }))
        : [{ start: chunk.start, end: chunk.end, text: text.trim() }]
    const out: ChunkLine[] = []
    for (const row of rows) {
        if (!row.text) continue
        if (chunk.forced.start && Math.min(row.end, chunk.end) <= chunk.own.start) continue
        if (chunk.forced.end && row.start >= chunk.own.end) continue
        const start = Math.max(chunk.start, Math.min(row.start, chunk.end)),
            end = Math.max(start, Math.min(row.end, chunk.end))
        const corte = (chunk.forced.start && start < chunk.own.start + CHUNKING.overlap) || (chunk.forced.end && end > chunk.own.end - CHUNKING.overlap)
        out.push({ start, end, text: row.text, corte })
    }
    return out
}

type Word = { raw: string; key: string }
const wordsOf = (text: string): Word[] =>
    text
        .split(/\s+/)
        .filter(Boolean)
        .map((raw) => ({ raw, key: normalizeSearch(raw).replace(/[^\p{L}\p{N}]+/gu, "") }))

/**
 * Quantas palavras do fim de `before` se repetem no começo de `after` (a fala da sobreposição transcrita pelos dois
 * trechos). Sem acento, caixa e pontuação; a primeira palavra de `after` e a última de `before` podem vir truncadas
 * pelo corte. Exige ao menos duas palavras idênticas, para não cortar fala por coincidência.
 */
export function overlapWords(before: string, after: string, max = 24) {
    const x = wordsOf(before).filter((w) => w.key),
        y = wordsOf(after).filter((w) => w.key)
    for (let k = Math.min(max, x.length, y.length); k >= 2; k--) {
        let exact = 0,
            ok = true
        for (let j = 0; j < k && ok; j++) {
            const a = x[x.length - k + j]!.key,
                b = y[j]!.key
            if (a === b) exact++
            else if (!((j === 0 && a.endsWith(b)) || (j === k - 1 && b.startsWith(a)))) ok = false
        }
        if (ok && exact >= 2) return k
    }
    return 0
}

/** Remove `count` palavras (com a pontuação solta entre elas) do começo ou do fim das linhas. */
function dropWords(rows: readonly ChunkLine[], count: number, from: "head" | "tail"): ChunkLine[] {
    const out = rows.map((r) => ({ ...r }))
    const order = from === "head" ? out : [...out].reverse()
    let left = count
    for (const row of order) {
        if (!left) break
        const words = wordsOf(row.text)
        const list = from === "head" ? words : [...words].reverse()
        let cut = 0
        while (cut < list.length && (left > 0 || !list[cut]!.key)) {
            if (list[cut]!.key) left--
            cut++
        }
        const kept = from === "head" ? words.slice(cut) : words.slice(0, words.length - cut)
        row.text = kept.map((w) => w.raw).join(" ")
    }
    return out.filter((r) => r.text.trim())
}

/** Corta do começo do trecho a fala que o trecho anterior (`previous`, já gravado) transcreveu na sobreposição. */
export function trimHead(rows: readonly ChunkLine[], previous: string): ChunkLine[] {
    const k = overlapWords(previous, rows.map((r) => r.text).join(" "))
    return k ? dropWords(rows, k, "head") : [...rows]
}

/** Corta do fim do trecho a fala que o trecho seguinte (`next`, já gravado) transcreveu na sobreposição. */
export function trimTail(rows: readonly ChunkLine[], next: string): ChunkLine[] {
    const k = overlapWords(rows.map((r) => r.text).join(" "), next)
    return k ? dropWords(rows, k, "tail") : [...rows]
}

/** Interpreta a saída do `silencedetect` do ffmpeg (stderr) em silêncios, em ms. */
export function parseSilences(stderr: string, length: number): Range[] {
    const out: Range[] = []
    let open: number | null = null
    for (const line of stderr.split(/\r?\n/)) {
        const start = /silence_start:\s*(-?[\d.]+)/.exec(line),
            end = /silence_end:\s*(-?[\d.]+)/.exec(line)
        if (start) open = Math.max(0, Math.round(Number(start[1]) * 1000))
        if (end && open !== null) {
            out.push({ start: open, end: Math.min(length, Math.round(Number(end[1]) * 1000)) })
            open = null
        }
    }
    if (open !== null && open < length) out.push({ start: open, end: length })
    return out
}

/** Volume médio (dB) da saída do `volumedetect`; sem leitura, `null`. */
export function parseMeanVolume(stderr: string): number | null {
    const m = /mean_volume:\s*(-?[\d.]+|-inf)\s*dB/.exec(stderr)
    if (!m) return null
    return m[1] === "-inf" ? -120 : Number(m[1])
}
