import type { MapRegion } from "@/features/vtt-engine/contracts"
import { Rank, type Item, type Scope } from "../engine/resources"

export type Block = Pick<ImageBitmap, "width" | "height" | "close">
/** Região pronta e o lugar que ela ocupa na memória da mesa. */
export type Ready<T> = { level: number; region: MapRegion; image: T; item: Item }
type Options<T> = {
    /** Dono das regiões. O orçamento e a vez de decodificar são da mesa inteira. */
    scope: Scope
    load: (level: number, region: MapRegion) => Promise<T>
    /** Um trabalho terminou, aproveitado ou não: há vaga para o próximo. `ready`: a região que passou a existir. */
    done: (ready?: MapRegion) => void
    /**
     * Uma região pedida não pôde ser preparada. Chamado uma vez, de dentro de `want`; a fila já está encerrada. `lasting`: o navegador
     * ignora o tamanho pedido, e tentar de novo daria no mesmo. Sem ele, pode ter sido falta de memória.
     */
    failed: (lasting: boolean) => void
    /** Bytes guardados mais os reservados, a cada nova reserva. */
    held?: (bytes: number) => void
}

/** Pixels guardados de uma região. */
export const blockSize = (level: number, { width, height }: MapRegion) => ({ width: Math.ceil(width / 2 ** level), height: Math.ceil(height / 2 ** level) })
const keyOf = (level: number, { col, row }: MapRegion) => `${level}:${col}:${row}`

/**
 * Regiões prontas de um mapa aberto. O espaço é reservado em `TableResources` antes de decodificar, e lá se decide quem cede. A fila só
 * anda quando `want` é chamado, isto é, quando o Canvas desenha: janela minimizada ou aba oculta param o trabalho sozinhas.
 */
export class RegionCache<T extends Block> {
    private readonly entries = new Map<string, Ready<T>>()
    private readonly pending = new Map<string, Item>()
    private wanted = new Map<string, number>()
    private readonly over = new Set<string>()
    /** Falharam desde o último `want`. Só ele, já com a câmera atual, sabe se ainda fazem falta. */
    private readonly refused = new Map<string, boolean>()
    private bytes = 0
    private closed = false

    constructor(private readonly options: Options<T>) {}

    /** Guardados e reservados por este mapa. */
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
        const { scope, held, done } = this.options,
            { resources } = scope
        const asked = resources.budget.ahead ? regions : regions.slice(0, visible)
        this.wanted = new Map(asked.map((region, i) => [keyOf(level, region), i]))
        const broken = [...this.refused].filter(([key]) => this.wanted.has(key))
        this.refused.clear()
        if (broken.length) {
            this.close()
            return this.options.failed(broken.some(([, lasting]) => lasting))
        }
        this.over.clear()
        const rankOf = (i: number) => (i < visible ? scope.rank : Rank.ahead)
        const place = (key: string, item: Item) => {
            const i = this.wanted.get(key)
            if (i === undefined) resources.mark(item, Rank.idle)
            else resources.mark(item, rankOf(i), i)
        }
        for (const [key, { item }] of this.entries) place(key, item)
        for (const [key, item] of this.pending) place(key, item)
        for (const [i, region] of asked.entries()) {
            const key = keyOf(level, region)
            if (this.entries.has(key) || this.pending.has(key)) continue
            const { width, height } = blockSize(level, region),
                bytes = width * height * 4,
                item = resources.reserve(scope, bytes, rankOf(i), i, () => done())
            if (item === "busy") break
            if (item === "full") {
                for (const rest of asked.slice(i, visible)) {
                    const missing = keyOf(level, rest)
                    if (!this.entries.has(missing) && !this.pending.has(missing)) this.over.add(missing)
                }
                break
            }
            this.pending.set(key, item)
            this.bytes += bytes
            held?.(this.bytes)
            void this.start(key, level, region, item)
        }
    }
    private readonly dropper = (key: string) => () => {
        const entry = this.entries.get(key)
        if (!entry) return
        this.entries.delete(key)
        this.bytes -= entry.item.bytes
        entry.image.close()
    }
    private async start(key: string, level: number, region: MapRegion, item: Item) {
        const { load, done, scope } = this.options,
            { resources } = scope
        let image: T | undefined
        try {
            image = await load(level, region)
        } catch {
            // Tratado abaixo, junto com o navegador que ignora o tamanho pedido.
        }
        const size = blockSize(level, region),
            fits = image?.width === size.width && image.height === size.height,
            wanted = !this.closed && this.wanted.has(key)
        this.pending.delete(key)
        // Chegou tarde, falhou ou perdeu o lugar enquanto era preparada: o resultado é fechado aqui.
        const kept = resources.settle(item, wanted && fits ? this.dropper(key) : undefined)
        if (kept && image) this.entries.set(key, { level, region, image, item })
        else {
            this.bytes -= item.bytes
            image?.close()
        }
        // Ninguém pede mais esta região: nem o resultado nem o erro dela dizem algo sobre as que estão na tela.
        if (!wanted) resources.usage.cancelled()
        else if (!fits) {
            this.refused.set(key, !!image)
            // Um tamanho ignorado é limite do navegador; a recusa em preparar pode ser falta de memória.
            if (!image) resources.strain("decode")
        }
        if (!this.closed) done(kept && image ? region : undefined)
    }
    /** Recebe regiões guardadas do mesmo arquivo. As repetidas ficam com quem as entregou, que as fecha. */
    adopt(ready: Ready<T>[]) {
        const { scope, held } = this.options
        for (const { level, region, image, item } of ready) {
            const key = keyOf(level, region)
            if (this.closed || this.entries.has(key) || this.pending.has(key)) continue
            if (!scope.resources.transfer(item, scope, "active", Rank.ahead, this.dropper(key))) continue
            this.entries.set(key, { level, region, image, item })
            this.bytes += item.bytes
            scope.resources.usage.reused(item.bytes)
        }
        held?.(this.bytes)
    }
    /** Fora da tela: tudo daqui pode ceder o lugar. O próximo desenho pede de novo. */
    rest() {
        // O que ainda está sendo preparado também: o resultado é fechado ao chegar.
        this.wanted.clear()
        for (const { item } of this.entries.values()) this.options.scope.resources.mark(item, Rank.idle)
    }
    /** Encerra e entrega as regiões prontas, sem fechá-las. */
    detach() {
        const ready = [...this.entries.values()]
        for (const { item } of ready) this.bytes -= item.bytes
        this.entries.clear()
        this.close()
        return ready
    }
    /** Solta tudo. O que ainda estiver sendo decodificado é fechado ao chegar. */
    close() {
        this.closed = true
        for (const [key, { item }] of [...this.entries]) {
            this.dropper(key)()
            this.options.scope.resources.release(item)
        }
        this.wanted.clear()
        this.over.clear()
    }
}
