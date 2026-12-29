import { MAP_BLOCK, type MapRegion } from "@/features/vtt-engine/contracts"

export type Block = Pick<ImageBitmap, "width" | "height" | "close">
export type Budget = { bytes: number; concurrency: number }
type Entry<T> = { level: number; region: MapRegion; image: T; bytes: number; used: number }
type Options<T> = Budget & {
    load: (level: number, region: MapRegion) => Promise<T>
    /** Um trabalho terminou, aproveitado ou não: há vaga para o próximo. */
    done: () => void
    /** O navegador não prepara regiões deste mapa. Chamado uma vez, de dentro de `want`; a fila já está encerrada. */
    failed: () => void
    /** Bytes guardados mais os reservados, a cada nova reserva. */
    held?: (bytes: number) => void
}

/** Pixels guardados de uma região. */
export const blockSize = (level: number, { width, height }: MapRegion) => ({ width: Math.ceil(width / 2 ** level), height: Math.ceil(height / 2 ** level) })
const keyOf = (level: number, { col, row }: MapRegion) => `${level}:${col}:${row}`

/** Aparelho modesto guarda menos e prepara menos de cada vez. */
export function deviceBudget(): Budget {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8,
        coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches
    const blocks = coarse || memory <= 4 ? 24 : 64
    return { bytes: blocks * MAP_BLOCK * MAP_BLOCK * 4, concurrency: blocks > 24 ? 4 : 2 }
}

/**
 * Regiões prontas de um mapa aberto, com teto em bytes. O espaço é reservado antes de decodificar. A fila só anda quando `want` é
 * chamado, isto é, quando o Canvas desenha: janela minimizada ou aba oculta param o trabalho sozinhas.
 */
export class RegionCache<T extends Block> {
    private readonly entries = new Map<string, Entry<T>>()
    private readonly pending = new Map<string, number>()
    private wanted = new Map<string, number>()
    private readonly over = new Set<string>()
    /** Falharam desde o último `want`. Só ele, já com a câmera atual, sabe se ainda fazem falta. */
    private readonly refused = new Set<string>()
    private visible = 0
    private clock = 0
    private bytes = 0
    private closed = false

    constructor(private readonly options: Options<T>) {}

    /** Guardados e reservados. */
    get used() {
        return this.bytes
    }
    get(level: number, region: MapRegion) {
        return this.entries.get(keyOf(level, region))?.image
    }
    /** A região visível não cabe no orçamento agora. Não é falha: quem desenha usa o original. */
    full(level: number, region: MapRegion) {
        return this.over.has(keyOf(level, region))
    }
    /** O que restou de outros níveis, do mais grosso ao mais fino. */
    others(level: number) {
        return [...this.entries.values()].filter((e) => e.level !== level).sort((a, b) => b.level - a.level)
    }
    /** Pede as regiões na ordem dada. As `visible` primeiras nunca saem para dar lugar a outra. */
    want(level: number, regions: readonly MapRegion[], visible: number) {
        if (this.closed) return
        const { concurrency, held } = this.options
        this.wanted = new Map(regions.map((region, i) => [keyOf(level, region), i]))
        const broken = [...this.refused].some((key) => this.wanted.has(key))
        this.refused.clear()
        if (broken) {
            this.close()
            return this.options.failed()
        }
        this.visible = visible
        this.over.clear()
        this.clock++
        for (const key of this.wanted.keys()) {
            const entry = this.entries.get(key)
            if (entry) entry.used = this.clock
        }
        for (const [i, region] of regions.entries()) {
            const key = keyOf(level, region)
            if (this.entries.has(key) || this.pending.has(key)) continue
            if (this.pending.size >= concurrency) break
            const { width, height } = blockSize(level, region),
                bytes = width * height * 4
            if (!this.room(bytes, i < visible)) {
                for (const rest of regions.slice(i, visible)) {
                    const missing = keyOf(level, rest)
                    if (!this.entries.has(missing) && !this.pending.has(missing)) this.over.add(missing)
                }
                break
            }
            this.pending.set(key, bytes)
            this.bytes += bytes
            held?.(this.bytes)
            void this.start(key, level, region, bytes)
        }
    }
    /** Abre espaço tirando primeiro o que ninguém pede, do uso mais antigo; depois, só para o que está na tela, a volta mais distante. */
    private room(bytes: number, urgent: boolean) {
        while (this.bytes + bytes > this.options.bytes) {
            let victim: string | undefined,
                age = Infinity,
                far = this.visible - 1
            for (const [key, { used }] of this.entries) if (!this.wanted.has(key) && used < age) [victim, age] = [key, used]
            if (!victim && urgent)
                for (const key of this.entries.keys()) {
                    const rank = this.wanted.get(key)!
                    if (rank > far) [victim, far] = [key, rank]
                }
            if (!victim) return false
            this.drop(victim)
        }
        return true
    }
    private drop(key: string) {
        const entry = this.entries.get(key)!
        this.entries.delete(key)
        this.bytes -= entry.bytes
        entry.image.close()
    }
    private async start(key: string, level: number, region: MapRegion, bytes: number) {
        const { load, done } = this.options
        let image: T | undefined
        try {
            image = await load(level, region)
        } catch {
            // Tratado abaixo, junto com o navegador que ignora o tamanho pedido.
        }
        const size = blockSize(level, region),
            fits = image?.width === size.width && image.height === size.height
        this.pending.delete(key)
        this.bytes -= bytes
        if (this.closed) return image?.close()
        // Ninguém pede mais esta região: nem o resultado nem o erro dela dizem algo sobre as que estão na tela.
        if (!this.wanted.has(key)) {
            image?.close()
            return done()
        }
        if (!image || !fits) {
            image?.close()
            this.refused.add(key)
            return done()
        }
        this.entries.set(key, { level, region, image, bytes, used: this.clock })
        this.bytes += bytes
        done()
    }
    /** Solta tudo. O que ainda estiver sendo decodificado é fechado ao chegar. */
    close() {
        this.closed = true
        for (const key of [...this.entries.keys()]) this.drop(key)
        this.wanted.clear()
        this.over.clear()
    }
}
