import type { MapMode } from "./map-telemetry"
import { MemoryUsage, type DropReason, type Holdings, type SceneSize } from "./memory-telemetry"
import { ResourceBudget, type Budget, type Strain } from "./resource-budget"

/** `regions` e `exploration` disputam o orçamento. Os demais são estimativas, pelos pixels: a mesa não funciona sem eles. */
export type Kind = "regions" | "exploration" | "image" | "canvas" | "light" | "token" | "video"
/** Menor vale mais. Um pedido só tira do lugar quem vale menos que ele: entre iguais, quem chegou fica. */
export const Rank = { scene: 0, seen: 1, preparation: 2, ahead: 3, idle: 4 } as const
export type Rank = (typeof Rank)[keyof typeof Rank]

type State = "active" | "reserved" | "kept"
export type Item = {
    scope: Scope
    readonly kind: Kind
    bytes: number
    state: State
    rank: Rank
    /** Distância da tela, para o que foi pedido antes da hora. */
    order: number
    used: number
    /** Faixa da cena de onde ele veio, para a contagem. Segue com ele ao mudar de dono. */
    readonly size?: SceneSize
    /** Solta o recurso. Sem ela, ele não pode ser tirado de quem o usa. */
    drop?: () => void
}
/** Um recurso acompanhado. Depois de solto, por quem for, nada aqui tem efeito. */
export type Handle = {
    /** `false`: já foi solto, ou o aumento não cabe no orçamento e tudo ficou como estava. */
    resize: (bytes: number) => boolean
    /** Fora da tela, cede o lugar antes. */
    shown: (visible: boolean) => void
    release: () => void
}
/** Sem retorno, o recurso não coube no orçamento e não pode ser guardado. Só acontece com os que disputam por ele. */
export type Track = ((kind: Kind, bytes: number, drop?: () => void) => Handle | undefined) & {
    /** Orçamento da mesa agora, em bytes. */
    limit?: () => number
}

const governed = (kind: Kind) => kind === "regions" || kind === "exploration"

/**
 * Dono dos recursos de uma abertura de mapa. Cada montagem tem o seu, mesmo na volta à mesma cena: fechado, não aceita mais nada, e
 * fechar de novo não alcança o dono seguinte.
 */
export class Scope {
    private live = true
    private readonly epoch: number
    /** Chamado quando falta memória: solte o que não está na tela. */
    readonly relief = new Set<() => void>()
    constructor(
        readonly resources: TableResources,
        /** Quanto vale o que este dono tem na tela. */
        readonly rank: Rank,
        epoch: number,
        readonly size?: SceneSize,
    ) {
        this.epoch = epoch
    }
    get open() {
        return this.live
    }
    /** Ainda valem a pessoa, o papel e o acesso de quando ele nasceu. */
    get current() {
        return this.epoch === this.resources.epoch
    }
    readonly track: Track = Object.assign((kind: Kind, bytes: number, drop?: () => void) => this.resources.track(this, kind, bytes, drop), {
        limit: () => this.resources.budget.bytes,
    })
    close() {
        if (!this.live) return
        this.live = false
        this.relief.clear()
        this.resources.closed(this)
    }
}

/**
 * Memória da mesa e da Preparação aberta sobre ela (DND-200): quem possui cada recurso, quanto cabe e o que sai primeiro. Admissão,
 * reserva, expulsão e liberação passam todas por aqui.
 */
export class TableResources {
    readonly budget: ResourceBudget
    readonly usage: MemoryUsage
    private readonly items = new Set<Item>()
    private readonly scopes = new Set<Scope>()
    /** Quem parou por falta de lugar, à espera de uma vaga. */
    private readonly waiting = new Map<Scope, () => void>()
    private readonly totals: Holdings = { active: 0, reserved: 0, kept: 0, estimated: 0 }
    private working = 0
    private clock = 0
    private leaving = false
    private identity?: string
    /** Muda com a pessoa, o papel ou o acesso: o que nasceu antes não pode ser guardado para depois. */
    epoch = 0
    /** O que a retenção faz quando o acesso muda. */
    private readonly forgetful = new Set<() => void>()
    /** O que existe fora de um mapa e também pode ceder memória. */
    private readonly strained = new Set<() => void>()

    constructor(measure?: () => Budget, mode?: () => MapMode) {
        this.budget = new ResourceBudget(measure, (from, to) => {
            // Sair da mesa volta ao normal, mas não é recuperação.
            if (!this.leaving) this.usage.moved(from, to)
            if (to > from) this.trim()
            this.wake()
        })
        this.usage = new MemoryUsage(() => ({ ...this.totals, level: this.budget.level(), budget: this.budget.bytes }), mode)
    }
    /** Bytes no orçamento: em uso, reservados e guardados. */
    get used() {
        return this.totals.active + this.totals.reserved + this.totals.kept
    }
    scope(rank: Rank, size?: SceneSize) {
        const scope = new Scope(this, rank, this.epoch, size)
        this.scopes.add(scope)
        return scope
    }
    onForget(run: () => void) {
        this.forgetful.add(run)
    }
    onStrain(run: () => void) {
        this.strained.add(run)
        return () => void this.strained.delete(run)
    }

    private tally({ kind, state }: Item, bytes: number) {
        this.totals[governed(kind) ? state : "estimated"] += bytes
    }
    private put(item: Item) {
        this.items.add(item)
        this.tally(item, item.bytes)
        this.usage.held()
        return item
    }
    private take(item: Item) {
        if (!this.items.delete(item)) return false
        this.tally(item, -item.bytes)
        if (item.state === "reserved") this.working--
        return true
    }
    private evict(item: Item, reason: DropReason) {
        if (!this.take(item)) return
        this.usage.dropped(reason, item.bytes, item.size)
        try {
            item.drop?.()
        } catch {
            // Um recurso que não se deixa fechar não impede soltar os outros.
        }
    }
    private *below(rank: number) {
        for (const item of this.items) if (item.drop && item.rank > rank && governed(item.kind)) yield item
    }
    /** O que menos faz falta entre os que valem menos que `rank`: o parado há mais tempo ou o mais longe da tela. */
    private victim(rank: number) {
        let worst: Item | undefined
        for (const item of this.below(rank)) {
            const apart = worst ? item.rank - worst.rank || (item.rank === Rank.ahead ? item.order - worst.order : worst.used - item.used) : 1
            if (apart > 0) worst = item
        }
        return worst
    }
    private room(bytes: number, rank: Rank) {
        // Se nem tirando todos couber, ninguém sai: o expulso voltaria, e o pedido recusado o tiraria de novo.
        let over = this.used + bytes - this.budget.bytes
        if (over > 0) for (const item of this.below(rank)) over -= item.bytes
        if (over > 0) return false
        while (this.used + bytes > this.budget.bytes) {
            const item = this.victim(rank)
            if (!item) return false
            this.evict(item, "space")
        }
        return true
    }
    /**
     * Lugar e vez para um trabalho, antes de começá-lo. `busy`: há trabalhos demais correndo. `full`: não cabe, e quem está lá vale o mesmo
     * ou mais. Nos dois casos, `wake` é chamado uma vez quando algo de outro dono sair.
     */
    reserve(scope: Scope, bytes: number, rank: Rank, order: number, wake: () => void): Item | "busy" | "full" {
        if (!scope.open) return "full"
        const refusal = this.working >= this.budget.concurrency ? "busy" : this.room(bytes, rank) ? undefined : "full"
        if (refusal) {
            this.waiting.set(scope, wake)
            return refusal
        }
        this.working++
        return this.put({ scope, kind: "regions", bytes, state: "reserved", rank, order, used: ++this.clock, size: scope.size })
    }
    /** O trabalho terminou. `false`: o resultado não tem mais lugar, e quem o trouxe deve soltá-lo. */
    settle(item: Item, drop?: () => void) {
        const fits = drop && item.scope.open && this.room(0, item.rank)
        if (!this.take(item)) return false
        if (fits) this.put(Object.assign(item, { state: "active", drop } as const))
        this.wake(item.scope)
        this.drained()
        return !!fits
    }
    /** Passa um recurso pronto para outro dono. O anterior não o alcança mais. */
    transfer(item: Item, scope: Scope, state: "active" | "kept", rank: Rank, drop: () => void) {
        if (!this.take(item)) return false
        this.put(Object.assign(item, { scope, state, rank, drop, used: ++this.clock }))
        return true
    }
    mark(item: Item, rank: Rank, order = 0) {
        item.rank = rank
        item.order = order
        if (rank !== Rank.idle) item.used = ++this.clock
    }
    /** Solta sem chamar `drop`: quem libera já cuidou do recurso. */
    release(item: Item, reason: DropReason = "ended") {
        if (!this.take(item)) return
        this.usage.dropped(reason, item.bytes, item.size)
        this.wake(item.scope)
        this.drained()
    }
    track(scope: Scope, kind: Kind, bytes: number, drop?: () => void): Handle | undefined {
        // Lembrança na tela vale mais que região: sem a região, o mapa ainda sai do original.
        const rank = kind === "exploration" && scope.rank === Rank.seen ? Rank.scene : scope.rank
        if (governed(kind) && !(scope.open && this.room(bytes, rank))) return
        const item: Item = { scope, kind, bytes, state: "active", rank, order: 0, used: ++this.clock, drop, size: scope.size }
        if (scope.open) this.put(item)
        return {
            resize: (next) => {
                if (!this.items.has(item)) return false
                if (item.bytes === next) return true
                if (governed(kind) && next > item.bytes && !this.room(next - item.bytes, item.rank)) return false
                this.tally(item, next - item.bytes)
                item.bytes = next
                this.usage.held()
                return true
            },
            shown: (visible) => void (this.items.has(item) && this.mark(item, visible ? rank : Rank.idle)),
            release: () => this.release(item),
        }
    }
    private wake(except?: Scope) {
        const list = [...this.waiting].filter(([scope]) => scope !== except).sort(([a], [b]) => a.rank - b.rank)
        for (const [scope, run] of list) {
            this.waiting.delete(scope)
            if (scope.open) run()
        }
    }
    /** Depois de encolher, volta a caber. O que está na tela sai por último: a região é desenhada do original, e a lembrança volta menor. */
    private trim() {
        while (this.used > this.budget.bytes) {
            const item = this.victim(-1)
            if (!item) return
            this.evict(item, "pressure")
        }
    }
    /** Faltou memória. Primeiro sai o que ninguém está vendo; a qualidade só cai se isso não bastar. */
    strain(cause: Strain) {
        const before = this.used + this.totals.estimated
        for (const relieve of [...[...this.scopes].flatMap((scope) => [...scope.relief]), ...this.strained])
            try {
                relieve()
            } catch {
                // Cada dono solta o que conseguir.
            }
        for (let item = this.victim(Rank.preparation); item; item = this.victim(Rank.preparation)) this.evict(item, "pressure")
        this.budget.strain(cause, this.used + this.totals.estimated < before)
    }
    /** Confere o heap com a mesa em atividade. Barato: a leitura tem intervalo próprio. */
    readonly sample = () => {
        if (this.budget.tight()) this.strain("heap")
    }

    /** Pessoa, papel e acesso de quem está na mesa. Outra identidade não aproveita nada da anterior. */
    identify(identity: string) {
        if (this.identity !== undefined && this.identity !== identity) this.forget()
        this.identity = identity
    }
    private forget() {
        this.epoch++
        for (const run of this.forgetful) run()
    }
    closed(scope: Scope) {
        this.scopes.delete(scope)
        this.waiting.delete(scope)
        // Os reservados seguem ocupando até o navegador entregar: a memória deles existe.
        for (const item of [...this.items]) if (item.scope === scope && item.state !== "reserved") this.evict(item, "ended")
        this.wake()
        this.drained()
    }
    enter() {
        this.leaving = false
    }
    /** Saída da mesa. Os mapas abertos fecham por conta própria, antes ou depois. */
    leave() {
        this.leaving = true
        this.identity = undefined
        this.forget()
        this.budget.reset()
        this.drained()
    }
    private drained() {
        if (!this.leaving || this.scopes.size || this.working) return
        this.leaving = false
        this.usage.left(this.used + this.totals.estimated)
    }
}
