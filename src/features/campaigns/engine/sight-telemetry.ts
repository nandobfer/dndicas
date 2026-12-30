import type { EngineKind } from "@/features/vtt-engine/contracts"
import { Feed, IDLE_MS, Sample } from "@/features/vtt-engine/diagnostics"
import { LIGHT_LIMIT } from "../vision/light-surface"

export const sightModes = ["own", "shared"] as const
/** O modo da cena, resolvido pelo servidor. `own`: só quem enxerga pela pessoa, inclusive NPC delegado. `shared`: também os de outras. */
export type SightMode = (typeof sightModes)[number]

class Bucket {
    readonly areas = new Sample()
    readonly frames = new Sample()
    readonly delays = new Sample()
    slow = 0
    reduced = 0
    refined = 0
    report() {
        const { slow, reduced, refined } = this
        return {
            /** Cada recorte calculado. */
            areas: this.areas.stats(),
            /** A visão inteira, por quadro que a calculou, sem a conferência com o clássico. */
            frames: this.frames.stats(),
            /** Da chegada de uma mudança da sala ao quadro que a mostra. A do próprio ponteiro é medida na movimentação. */
            delays: this.delays.stats(),
            /** Quadros acima do orçamento adaptativo. */
            slow,
            reduced,
            refined,
        }
    }
}
export type SightReport = {
    engines: Record<EngineKind, ReturnType<Bucket["report"]>>
    /** Períodos seguidos de cálculo, pelo tipo de visão com que começaram. */
    windows: Record<SightMode, number>
    /** Os que usaram visão no escuro. */
    dark: number
    /** Medidas substituídas, interrompidas ou que não puderam ser fechadas. */
    dropped: number
}
export type SightFrame = { ms: number; reduced: number; refined: number; pending: boolean; /** Algum bloco mudou na tela, calculado ou só coberto. */ painted: boolean; shared: boolean; dark: boolean }
/** Uma perspectiva aberta. Falha aqui nunca chega ao desenho. */
export type SightWatch = {
    /** Chegou uma mudança de paredes, luzes ou observadores. */
    changed: () => void
    area: (kind: EngineKind, ms: number) => void
    /** Tempo gasto em conferir com o clássico, que não é custo do motor. */
    checked: (ms: number) => void
    /** A visão deste quadro terminou. Sem nenhum recorte calculado, ele não conta como cálculo: repouso, vídeo e outros redesenhos. */
    seen: (frame: SightFrame) => void
    /** O quadro completo do Canvas saiu. */
    drawn: () => void
    stop: () => void
}

/**
 * Contagem do `engine.sight` (DND-199), só neste aparelho: a cota de séries está cheia (`tests/backend/telemetry/budget.test.ts`). Guarda
 * só números agregados: nem posições, nem quem enxerga.
 */
export class SightUsage {
    private data = { classic: new Bucket(), rust: new Bucket() }
    private windows = { own: 0, shared: 0 }
    private dark = 0
    private dropped = 0
    /** Muda ao zerar: o que estava em curso sai da conta. */
    private round = 0
    private readonly feed = new Feed(
        (): SightReport => ({
            windows: { ...this.windows },
            dark: this.dark,
            dropped: this.dropped,
            engines: { classic: this.data.classic.report(), rust: this.data.rust.report() },
        }),
    )
    readonly snapshot = this.feed.snapshot
    readonly subscribe = this.feed.subscribe

    readonly clear = () => {
        this.data = { classic: new Bucket(), rust: new Bucket() }
        this.windows = { own: 0, shared: 0 }
        this.dark = this.dropped = 0
        this.round++
        this.feed.changed(true)
    }
    watch(): SightWatch {
        let kind: EngineKind | undefined,
            checking = 0,
            waiting: { since: number; round: number } | undefined,
            open: (SightFrame & { kind?: EngineKind; round: number }) | undefined,
            /** Motor do último recorte: é o que está na tela. */
            latest: { kind: EngineKind; round: number } | undefined,
            /** Período em curso. */
            last: { at: number; mode: SightMode; dark: boolean; pending: boolean; round: number } | undefined
        const lose = (round: number) => {
            if (round !== this.round) return
            this.dropped++
            this.feed.changed()
        }
        const safe =
            <A extends unknown[]>(run: (...args: A) => void) =>
            (...args: A) => {
                try {
                    run(...args)
                } catch {
                    // Medir não pode interromper a mesa.
                }
            }
        const hide = () => {
            if (!document.hidden) return
            if (waiting) lose(waiting.round)
            waiting = open = last = undefined
        }
        document.addEventListener("visibilitychange", hide)
        return {
            changed: safe(() => {
                if (document.hidden) return
                // Duas mudanças antes do quadro: vale a espera da primeira, e a segunda não tem medida própria.
                if (waiting?.round === this.round) lose(waiting.round)
                else waiting = { since: performance.now(), round: this.round }
            }),
            area: safe((by, ms) => {
                kind = by
                if (document.hidden) return
                latest = { kind: by, round: this.round }
                this.data[by].areas.add(ms)
                this.feed.changed()
            }),
            checked: safe((ms) => void (checking += ms)),
            seen: safe((frame) => {
                const by = kind,
                    ms = Math.max(0, frame.ms - checking)
                kind = undefined
                checking = 0
                if (open) lose(open.round)
                open = (by || frame.painted) && !document.hidden ? { ...frame, ms, kind: by, round: this.round } : undefined
                // A mudança não alterou nada do que está na tela: não há atraso a medir.
                if (!open) waiting = undefined
            }),
            drawn: safe(() => {
                const frame = open
                open = undefined
                if (!frame || frame.round !== this.round) return
                if (!frame.kind) {
                    // Só cobriu o que estava à vista: nada foi calculado, mas a mudança apareceu.
                    if (waiting?.round !== this.round) return
                    if (latest?.round === this.round) this.data[latest.kind].delays.add(performance.now() - waiting.since)
                    else lose(waiting.round)
                    waiting = undefined
                    this.feed.changed()
                    return
                }
                const now = performance.now(),
                    own = this.data[frame.kind],
                    mode: SightMode = frame.shared ? "shared" : "own"
                own.frames.add(frame.ms)
                if (frame.ms > LIGHT_LIMIT) own.slow++
                own.reduced += frame.reduced
                own.refined += frame.refined
                if (waiting?.round === this.round) own.delays.add(now - waiting.since)
                waiting = undefined
                const same = last && last.round === this.round && last.mode === mode && (last.pending || now - last.at <= IDLE_MS)
                if (!same) this.windows[mode]++
                if (frame.dark && !(same && last!.dark)) this.dark++
                last = { at: now, mode, dark: frame.dark || (!!same && last!.dark), pending: frame.pending, round: this.round }
                this.feed.changed()
            }),
            stop: safe(() => {
                document.removeEventListener("visibilitychange", hide)
                if (open) lose(open.round)
                if (waiting) lose(waiting.round)
                waiting = open = last = undefined
            }),
        }
    }
}
