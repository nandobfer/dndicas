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
            /** No ar e com a coleta ligada. */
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
        this.timer ??= setTimeout(() => {
            // `settle` pode sair sem conferir: um agendamento vencido não pode impedir o próximo.
            this.timer = undefined
            void this.settle()
        }, UNSETTLED_DELAY)
    }
    /** A sala caiu: a próxima volta confere. */
    pause() {
        clearTimeout(this.timer)
        this.timer = undefined
    }
    /** A coleta foi desligada: não há mais o que conferir nem o que avisar. */
    clear() {
        this.pause()
        this.items = []
        this.lost = 0
    }
    async settle() {
        if (this.running || !this.room.ready()) return
        this.pause()
        this.running = true
        const items = this.items
        for (let left = items.length; left > 0 && items.length && this.room.ready(); left--) {
            const item = items.shift()!
            if (Date.now() - item.at > UNSETTLED_KEEP) {
                this.lost++
                continue
            }
            const known = await this.room.ask(item.operation)
            // `clear` durante a consulta: este também foi descartado.
            if (this.items !== items) break
            if (known) continue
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
