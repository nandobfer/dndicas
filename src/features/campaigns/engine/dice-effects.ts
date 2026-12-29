import { FRAME_30, FRAME_60 } from "@/features/vtt-engine/diagnostics"
import type { ComposedFrame } from "./compose"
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

type Group = { dice: number; level: DiceLevel; rolling: boolean }

/**
 * Quanto a mesa aguenta de efeito nos dados (DND-205), pelo custo dos quadros da composição. Só muda a apresentação deste aparelho: o
 * resultado já veio do servidor, e a preferência de qualidade não é alterada.
 */
export class DiceEffects {
    private now: DiceLevel = "full"
    private readonly stage = new Map<string, Group>()
    private frames: { at: number; slow: boolean }[] = []
    private busy = false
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
    private count(rolling: boolean) {
        let groups = 0,
            dice = 0
        for (const group of this.stage.values()) {
            if (rolling && !group.rolling) continue
            groups++
            dice += group.dice
        }
        return { groups, dice }
    }
    private staged() {
        const { groups, dice } = this.count(true)
        // Quadros com e sem dados no ar são julgados à parte.
        if (this.busy !== groups > 0) this.frames = []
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
            { groups, dice: moving } = this.count(true)
        if (groups >= limit.rolling) return refused
        // Sozinho no nível completo, qualquer lançamento cabe.
        if (moving + dice > limit.dice && (groups || level !== "full")) return refused
        let over = this.count(false).dice + dice - limit.dice
        const evict: string[] = []
        for (const [other, group] of this.stage) {
            if (over <= 0) break
            if (group.rolling) continue
            evict.push(other)
            over -= group.dice
        }
        for (const other of evict) this.stage.delete(other)
        this.stage.set(id, { dice, level, rolling: true })
        this.staged()
        return { level, evict }
    }
    /** Os dados pararam e continuam à mostra. */
    settled(id: string) {
        const group = this.stage.get(id)
        if (!group?.rolling) return
        group.rolling = false
        this.staged()
    }
    /** Os modelos saíram do palco. */
    removed(id: string) {
        if (this.stage.delete(id)) this.staged()
    }

    /** Outra cena: os quadros da anterior não servem de comparação. */
    scene() {
        this.frames = []
        this.usage?.scene()
    }
    /** Um quadro concluído da mesa. Parada, ela não produz nenhum. */
    frame({ kind, ms, waited, moved, full }: ComposedFrame) {
        const rolling = [...this.stage.values()].filter((group) => group.rolling)
        if (moved) this.usage?.frame(kind, full, rolling.length > 0, waited)
        const at = performance.now()
        this.frames = this.frames.filter((frame) => at - frame.at < DICE_WINDOW_MS)
        this.frames.push({ at, slow: ms > FRAME_60 || waited > SLOW_WAIT_MS })
        const slow = this.frames.filter((frame) => frame.slow).length
        if (this.frames.length < MIN_FRAMES || at - this.frames[0].at < MIN_SPAN_MS || slow * 2 < this.frames.length) return
        if (!rolling.length) {
            // A mesa está lenta sem os dados: não é hora de devolver efeito.
            if (this.now !== "full") this.arm()
            return
        }
        // O que está no ar ainda gasta o nível anterior e não diz nada sobre o atual.
        if (this.now === "numeric" || rolling.some((group) => rankOf(group.level) < rankOf(this.now))) return
        this.wait = at - this.recoveredAt < this.wait * 2 ? Math.min(RECOVER_MAX_MS, this.wait * 2) : DICE_RECOVER_MS
        // Desce a partir do que estava em uso: o teto da qualidade pode já ser o econômico.
        const used = rolling.map((group) => group.level).reduce(lowest)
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
        this.frames = []
        if (how) this.usage?.adapted(how)
        for (const notify of [...this.listeners]) notify()
    }
    /** Saída da mesa: a lentidão dela não vale para a próxima. */
    reset() {
        clearTimeout(this.timer)
        this.timer = undefined
        this.wait = DICE_RECOVER_MS
        this.recoveredAt = -Infinity
        this.frames = []
        this.stage.clear()
        this.staged()
        if (this.now !== "full") this.move("full")
    }
}
