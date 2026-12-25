/** Limites da conferência. Ela só serve à medição, então perder um desfecho vale mais do que pesar na volta da rede. */
export const UNSETTLED_ITEMS = 20
export const UNSETTLED_TRIES = 3
export const UNSETTLED_KEEP = 10 * 60_000
/** Espera entre duas passadas com a sala no ar. */
export const UNSETTLED_DELAY = 5_000

type Item = { operation: string; at: number; tries: number }

/**
 * Comandos que a sala não respondeu e cuja recuperação também não teve resposta: o servidor pode não saber deles (DND-108). Com a sala
 * no ar, confere um por vez. O que passa dos limites sai da fila e vira só uma contagem, entregue pela sala.
 */
export class Unsettled {
    private items: Item[] = []
    private lost = 0
    private running = false
    private timer?: ReturnType<typeof setTimeout>
    constructor(
        private readonly room: {
            ready: () => boolean
            /** `false` quando a consulta não teve resposta. */
            ask: (operation: string) => Promise<boolean>
            lose: (count: number) => void
        },
    ) {}
    add(operation: string) {
        if (this.items.some((item) => item.operation === operation)) return
        this.put({ operation, at: Date.now(), tries: 0 })
        // A sala pode ter voltado antes de a consulta falhar: nenhuma outra volta viria conferir.
        this.later()
    }
    private put(item: Item) {
        if (this.items.length >= UNSETTLED_ITEMS) {
            this.items.shift()
            this.lost++
        }
        this.items.push(item)
    }
    private later() {
        if (!this.room.ready() || this.running || (!this.items.length && !this.lost)) return
        this.timer ??= setTimeout(() => void this.settle(), UNSETTLED_DELAY)
    }
    /** A sala caiu: a próxima volta confere. */
    pause() {
        clearTimeout(this.timer)
        this.timer = undefined
    }
    async settle() {
        if (this.running || !this.room.ready()) return
        this.pause()
        this.running = true
        for (let left = this.items.length; left > 0 && this.items.length && this.room.ready(); left--) {
            const item = this.items.shift()!
            if (Date.now() - item.at > UNSETTLED_KEEP) {
                this.lost++
                continue
            }
            if (await this.room.ask(item.operation)) continue
            if (++item.tries >= UNSETTLED_TRIES) this.lost++
            else this.put(item)
            // Sem rede para este, sem rede para os outros.
            break
        }
        this.running = false
        if (this.lost && this.room.ready()) {
            this.room.lose(this.lost)
            this.lost = 0
        }
        this.later()
    }
}
