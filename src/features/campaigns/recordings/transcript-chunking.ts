/**
 * Segmentação das faixas para a transcrição (DND-101). Função pura: o worker detecta os silêncios com o ffmpeg e esta
 * função decide os trechos. Os cortes caem no silêncio; uma fala contínua longa demais é cortada à força com
 * sobreposição, e cada linha pertence a um só trecho pelo ponto médio (sem fala duplicada nas bordas).
 * Todos os tempos em ms, relativos ao início da faixa.
 */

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
 * sem eles, o trecho inteiro vira uma linha. Nas bordas forçadas, só fica a linha com o ponto médio na faixa própria.
 */
export function chunkLines(chunk: PlannedChunk, text: string, segments: readonly { text: string; start: number; end: number }[] | null): ChunkLine[] {
    const rows = segments?.length
        ? segments.map((s) => ({ start: chunk.start + Math.max(0, s.start), end: chunk.start + Math.max(s.start, s.end), text: s.text.trim() }))
        : [{ start: chunk.start, end: chunk.end, text: text.trim() }]
    const out: ChunkLine[] = []
    for (const row of rows) {
        if (!row.text) continue
        const middle = (row.start + Math.min(row.end, chunk.end)) / 2
        if (chunk.forced.start && middle < chunk.own.start) continue
        if (chunk.forced.end && middle >= chunk.own.end) continue
        const start = Math.max(chunk.start, Math.min(row.start, chunk.end)),
            end = Math.max(start, Math.min(row.end, chunk.end))
        const corte = (chunk.forced.start && start < chunk.own.start + CHUNKING.overlap) || (chunk.forced.end && end > chunk.own.end - CHUNKING.overlap)
        out.push({ start, end, text: row.text, corte })
    }
    return out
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
