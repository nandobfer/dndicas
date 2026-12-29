export type HoldSource = "key" | "pointer" | "global"

/**
 * Único dono da intenção de falar. Reúne o microfone manual e as três formas de segurar para falar, e avisa só quando a intenção
 * muda. O que está mesmo no ar vem da faixa publicada, não daqui.
 */
export class Transmission {
    /** `false`: apertado sem valer, até soltar. */
    private readonly held = new Map<HoldSource, boolean>()
    private allowed = false
    private ptt = false
    private manual = false
    private muted = false
    private on = false

    constructor(private readonly send: (on: boolean) => void) {}

    get wanted() {
        return this.on
    }
    /** Mudar o modo ou perder a chamada interrompe a fala, e voltar não a retoma. */
    configure(allowed: boolean, ptt: boolean) {
        if (this.allowed === allowed && this.ptt === ptt) return
        this.interrupt()
        this.allowed = allowed
        this.ptt = ptt
    }
    press(source: HoldSource) {
        if (this.held.has(source)) return
        this.held.set(source, this.allowed && this.ptt && !this.muted)
        this.apply()
    }
    release(source: HoldSource) {
        this.held.delete(source)
        this.apply()
    }
    /** Microfone manual. Ligar é uma ação explícita e também tira o silêncio. */
    open(on: boolean) {
        if (on) this.muted = false
        this.manual = on && this.allowed && !this.ptt
        this.apply()
    }
    mute(on: boolean) {
        if (on) this.interrupt()
        this.muted = on
    }
    /** Silenciado pelo mestre, captura perdida ou queda: só uma ação nova volta a falar. */
    interrupt() {
        this.manual = false
        for (const source of this.held.keys()) this.held.set(source, false)
        this.apply()
    }
    private apply() {
        const on = this.manual || [...this.held.values()].some(Boolean)
        if (on === this.on) return
        this.on = on
        this.send(on)
    }
}
