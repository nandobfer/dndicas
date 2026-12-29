import type { MapPlan, MapView } from "@/features/vtt-engine/contracts"
import { nativePlan } from "@/features/vtt-engine/bridge"
import type { NativePlan } from "./cache-contract"
import { desktopUsage, type DesktopUsage } from "./cache-telemetry"
import { hasCapability, planNatively } from "./runtime"

/** Sem vantagem comprovada, o nativo só é consultado para comparar: poucas vezes e espaçadas. */
const SAMPLES = 40
const EVERY_MS = 2_000

type Answer = NativePlan & { totalMs: number }
type Held = { key: string; pixels: number; answer?: Answer; against?: { plan: MapPlan; wasmMs: number | null } }

const keyOf = (view: MapView, previous: number | null) => [view.width, view.height, view.x, view.y, view.zoom, view.viewWidth, view.viewHeight, view.density, previous].join()
export const samePlan = (a: MapPlan, b: MapPlan) =>
    a.level === b.level &&
    a.visible === b.visible &&
    a.regions.length === b.regions.length &&
    a.regions.every((r, i) => {
        const o = b.regions[i]
        return r.col === o.col && r.row === o.row && r.x === o.x && r.y === o.y && r.width === o.width && r.height === o.height
    })

let asked = 0
/**
 * Planejamento de regiões no Rust do aplicativo, para uma abertura de mapa. Só trabalha adiantado: nenhum quadro espera por ele, e a
 * resposta só serve à câmera que a pediu. Uma falha ou divergência o desliga até a página ser recarregada.
 */
export class NativePlans {
    private held?: Held
    private busy = false
    private last = -Infinity
    private closed = false
    constructor(
        private readonly ask = planNatively,
        private readonly usage: DesktopUsage = desktopUsage,
    ) {}

    private wanted(pixels: number) {
        return !this.closed && !this.busy && !this.usage.halted && !document.hidden && (this.usage.worth(pixels) || asked < SAMPLES)
    }
    /** O mapa já aparece pela miniatura: adianta a conta que o original vai precisar. */
    ahead(view: MapView, previous: number | null) {
        const key = keyOf(view, previous)
        if (this.held?.key !== key) this.request({ key, pixels: view.width * view.height }, view, previous)
    }
    /** Resposta pronta para exatamente esta conta, se o nativo compensa. */
    take(view: MapView, previous: number | null): MapPlan | undefined {
        const { held } = this
        if (!held?.answer || held.key !== keyOf(view, previous) || !this.usage.worth(held.pixels)) return
        this.held = undefined
        this.usage.engine("used")
        nativePlan({ outcome: "used", compute: held.answer.computeMs, total: held.answer.totalMs })
        return held.answer.plan
    }
    /** O que o caminho síncrono respondeu. `wasmMs`: `null` se quem respondeu foi o TypeScript. */
    compare(view: MapView, previous: number | null, plan: MapPlan, wasmMs: number | null) {
        const key = keyOf(view, previous),
            against = { plan, wasmMs }
        if (this.held?.key === key) {
            this.held.against = against
            this.settle(this.held)
        } else if (performance.now() - this.last >= EVERY_MS) this.request({ key, pixels: view.width * view.height, against }, view, previous)
    }
    close() {
        this.closed = true
        this.drop()
    }
    private drop() {
        // A que ainda não respondeu é contada ao chegar.
        if (this.held?.answer) this.late(this.held.answer)
        this.held = undefined
    }
    private late({ computeMs, totalMs }: Answer) {
        this.usage.engine("late")
        nativePlan({ outcome: "late", compute: computeMs, total: totalMs })
    }
    private request(next: Held, view: MapView, previous: number | null) {
        if (!this.wanted(next.pixels)) return
        this.drop()
        this.held = next
        this.busy = true
        asked++
        const start = (this.last = performance.now())
        void this.ask(view, previous).then(
            (answer) => {
                this.busy = false
                const totalMs = performance.now() - start
                this.usage.planned(totalMs)
                if (this.held !== next) return this.late({ ...answer, totalMs })
                next.answer = { ...answer, totalMs }
                this.settle(next)
            },
            () => {
                this.busy = false
                if (this.held === next) this.held = undefined
                this.usage.engine("failed")
                nativePlan({ outcome: "failed" })
                this.usage.stop("failure")
            },
        )
    }
    private settle({ pixels, answer, against }: Held) {
        if (!answer || !against) return
        this.held = undefined
        const agreed = samePlan(answer.plan, against.plan)
        nativePlan({ outcome: agreed ? "compared" : "different", compute: answer.computeMs, total: answer.totalMs })
        if (!agreed) {
            this.usage.engine("different")
            this.usage.stop("divergence")
        } else if (against.wasmMs !== null) this.usage.compared(pixels, { native: answer.totalMs, compute: answer.computeMs, wasm: against.wasmMs })
    }
}
export const nativePlans = () => (hasCapability("desktop.nativeEngine") ? new NativePlans() : undefined)
