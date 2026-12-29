import { FRAME_30, FRAME_60 } from "@/features/vtt-engine/diagnostics"
import type { ComposedFrame } from "./compose"
import { COMPOSE_PERIOD_MS } from "./compose-telemetry"
import type { DiceUsage } from "./dice-telemetry"

/** `full`: 3D com o acabamento de sempre. `economic`: 3D sem sombras, um lançamento por vez. `numeric`: o total oficial na hora. */
export const diceLevels = ["full", "economic", "numeric"] as const
export type DiceLevel = (typeof diceLevels)[number]
const rankOf = (level: DiceLevel) => diceLevels.indexOf(level)
/** O mais econômico dos dois. */
export const lowest = (a: DiceLevel, b: DiceLevel) => (rankOf(a) > rankOf(b) ? a : b)

/** `rolling`: lançamentos em movimento ao mesmo tempo. `dice`: corpos no palco, contando os que já pararam. */
export const DICE_LIMITS = { full: { rolling: 4, dice: 40 }, economic: { rolling: 1, dice: 20 } } as const

/** Do pedido ao fim do quadro. Folga sobre 33 ms: uma tela que anda a 30 Hz não está travando. */
const SLOW_WAIT_MS = FRAME_30 * 1.2
/** Janela em que a lentidão precisa se sustentar, com um mínimo de quadros e de duração. */
export const DICE_WINDOW_MS = 2000
const MIN_FRAMES = 4
const MIN_SPAN_MS = 500
/** Tempo sem lentidão antes de subir um nível. Dobra quando ela volta logo depois. */
export const DICE_RECOVER_MS = 15_000
const RECOVER_MAX_MS = 120_000

/** `rolling`: ocupa um lugar desde a admissão, ainda que o motor não tenha chegado. `moving`: os dados estão na tela. */
type Group = { dice: number; level: DiceLevel; rolling: boolean; moving: boolean }

/**
 * Quanto a mesa aguenta de efeito nos dados (DND-205), pelo custo dos quadros da composição. Só muda a apresentação deste aparelho: o
 * resultado já veio do servidor, e a preferência de qualidade não é alterada.
 */
export class DiceEffects {
    private now: DiceLevel = "full"
    private readonly stage = new Map<string, Group>()
    private frames: { at: number; slow: boolean }[] = []
    /** Quadros lentos em sequência. Muito lentos, eles não chegam a encher a janela. */
    private run = { frames: 0, since: 0, waited: 0, last: 0 }
    private busy = false
    /** Quando a mesa passou a ter, ou deixou de ter, dados em movimento. */
    private turnedAt = -Infinity
    private wait = DICE_RECOVER_MS
    private recoveredAt = -Infinity
    private timer?: ReturnType<typeof setTimeout>
    private readonly listeners = new Set<() => void>()

    constructor(private readonly usage?: DiceUsage) {}

    readonly level = () => this.now
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    private count(only?: "rolling" | "moving") {
        let groups = 0,
            dice = 0
        for (const group of this.stage.values()) {
            if (only && !group[only]) continue
            groups++
            dice += group.dice
        }
        return { groups, dice }
    }
    private staged() {
        const { groups, dice } = this.count("moving")
        // Quadros com e sem dados no ar são julgados à parte.
        if (this.busy !== groups > 0) {
            this.forget()
            this.turnedAt = performance.now()
        }
        this.busy = groups > 0
        this.usage?.staged(groups, dice)
    }
    /**
     * Lugar para um lançamento inteiro, antes da física. `evict`: resultados já revelados cujos modelos saem para abrir espaço. Sem lugar,
     * o nível volta `numeric`: não há fila, porque o resultado já é conhecido.
     */
    admit(id: string, dice: number, ceiling: DiceLevel): { level: DiceLevel; evict: string[] } {
        const refused = { level: "numeric" as const, evict: [] },
            level = lowest(this.now, ceiling)
        if (level === "numeric") return refused
        const limit = DICE_LIMITS[level],
            { groups, dice: taken } = this.count("rolling")
        if (groups >= limit.rolling) return refused
        // Sozinho no nível completo, qualquer lançamento cabe.
        if (taken + dice > limit.dice && (groups || level !== "full")) return refused
        let over = this.count().dice + dice - limit.dice
        const evict: string[] = []
        for (const [other, group] of this.stage) {
            if (over <= 0) break
            if (group.rolling) continue
            evict.push(other)
            over -= group.dice
        }
        for (const other of evict) this.stage.delete(other)
        this.stage.set(id, { dice, level, rolling: true, moving: false })
        this.staged()
        return { level, evict }
    }
    /** Os dados apareceram. Só daqui em diante os quadros da mesa contam como deles. */
    started(id: string) {
        const group = this.stage.get(id)
        if (!group?.rolling || group.moving) return
        group.moving = true
        this.staged()
    }
    /** Os dados pararam e continuam à mostra. */
    settled(id: string) {
        const group = this.stage.get(id)
        if (!group?.rolling) return
        group.rolling = group.moving = false
        this.staged()
    }
    /** Os modelos saíram do palco. */
    removed(id: string) {
        if (this.stage.delete(id)) this.staged()
    }

    private forget() {
        this.frames = []
        this.run = { frames: 0, since: 0, waited: 0, last: 0 }
    }
    /** Lentidão que se sustenta, pela maioria dos quadros da janela ou pela soma dos que vieram em sequência. Um só nunca basta. */
    private strained(slow: boolean, waited: number) {
        const at = performance.now(),
            asked = at - waited
        this.frames = this.frames.filter((frame) => at - frame.at < DICE_WINDOW_MS)
        this.frames.push({ at, slow })
        // A mesa parada entre dois pedidos quebra a sequência.
        if (!slow || asked - this.run.last > COMPOSE_PERIOD_MS) this.run = { frames: 0, since: asked, waited: 0, last: at }
        if (slow) this.run = { ...this.run, frames: this.run.frames + 1, waited: this.run.waited + waited, last: at }
        const { frames, since, waited: total } = this.run
        if ((frames > 1 && total >= DICE_WINDOW_MS) || (frames > 2 && at - since >= DICE_WINDOW_MS)) return true
        return this.frames.length >= MIN_FRAMES && at - this.frames[0].at >= MIN_SPAN_MS && this.frames.filter((frame) => frame.slow).length * 2 >= this.frames.length
    }
    /** Outra cena: os quadros da anterior não servem de comparação. */
    scene() {
        this.forget()
        this.usage?.scene()
    }
    /** Um quadro concluído da mesa. Parada, ela não produz nenhum. */
    frame({ kind, ms, waited, moved, full }: ComposedFrame) {
        // Pedido antes da virada e concluído depois: a espera não é só de um dos lados.
        if (performance.now() - waited < this.turnedAt) return
        const moving = [...this.stage.values()].filter((group) => group.moving)
        if (moved) this.usage?.frame(kind, full, moving.length > 0, waited)
        if (!this.strained(ms > FRAME_60 || waited > SLOW_WAIT_MS, waited)) return
        if (!moving.length) {
            // A mesa está lenta sem os dados: não é hora de devolver efeito.
            if (this.now !== "full") this.arm()
            return
        }
        // O que está no ar ainda gasta o nível anterior e não diz nada sobre o atual.
        if (this.now === "numeric" || moving.some((group) => rankOf(group.level) < rankOf(this.now))) return
        this.wait = performance.now() - this.recoveredAt < this.wait * 2 ? Math.min(RECOVER_MAX_MS, this.wait * 2) : DICE_RECOVER_MS
        // Desce a partir do que estava em uso: o teto da qualidade pode já ser o econômico.
        const used = moving.map((group) => group.level).reduce(lowest)
        this.move(diceLevels[rankOf(used) + 1], "reduced")
        this.arm()
    }
    private arm() {
        clearTimeout(this.timer)
        this.timer = this.now === "full" ? undefined : setTimeout(this.recover, this.wait)
    }
    private readonly recover = () => {
        // Oculta, a página não prova que há folga.
        if (!document.hidden) {
            this.recoveredAt = performance.now()
            this.move(diceLevels[rankOf(this.now) - 1], "recovered")
        }
        this.arm()
    }
    private move(next: DiceLevel, how?: "reduced" | "recovered") {
        this.now = next
        this.forget()
        if (how) this.usage?.adapted(how)
        for (const notify of [...this.listeners]) notify()
    }
    /** Saída da mesa: a lentidão dela não vale para a próxima. */
    reset() {
        clearTimeout(this.timer)
        this.timer = undefined
        this.wait = DICE_RECOVER_MS
        this.recoveredAt = -Infinity
        this.forget()
        this.stage.clear()
        this.staged()
        if (this.now !== "full") this.move("full")
    }
}
