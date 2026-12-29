import { observeBridge, type BridgeCost } from "@/features/vtt-engine/bridge"
import type { Capability, EngineKind } from "@/features/vtt-engine/contracts"
import { IDLE_MS } from "@/features/vtt-engine/diagnostics"
import type { Camera } from "../maps/geometry"
import type { Composed } from "../maps/composition"
import { activityOf, complexityOf, joined, moving, type Activity, type Content, type Kinds, type Marked, type Stage } from "./frame-context"
import type { SceneSize } from "./memory-telemetry"

/** Um quadro da mesa publicada, medido por inteiro. */
export type FrameRecord = {
    activity: Activity
    complexity: SceneSize
    quality: Content["quality"]
    /** Número local da cena nesta mesa: diz só se duas amostras são da mesma. */
    scene: number
    /** Do pedido ao começo do desenho. */
    waited: number
    /** Soma exata de `spent`. */
    draw: number
    /** Só as etapas que rodaram. Zero é um valor medido. */
    spent: ReadonlyMap<Stage, number>
    bridge: ReadonlyMap<Stage, BridgeCost>
    kinds: Kinds
    /** Do começo do quadro anterior ao deste, no mesmo movimento e contexto. `null`: não há gesto, ou ele começa aqui. */
    interval: number | null
    surfaces: readonly Composed[]
}
/** Um quadro que só redesenhou o fundo, porque o vídeo do mapa andou. */
export type GroundRecord = Pick<FrameRecord, "draw" | "spent" | "bridge" | "kinds">
export type ProfileObserver = {
    frame(record: FrameRecord): void
    ground(record: GroundRecord): void
    /** Uma conta do motor fora do desenho: entrada do ponteiro, resposta que chegou da rede. */
    outside(capability: Capability, kind: EngineKind, ms: number): void
    /** Quadro fora da amostra: aba oculta, erro no desenho ou falha da própria medição. */
    dropped(): void
    /** Tempo gasto para fechar e guardar um quadro. */
    overhead(ms: number): void
}

type Open = { stage: Stage; mark: number; spent: Map<Stage, number>; bridge: Map<Stage, BridgeCost>; kinds: Kinds; marks: Set<Marked> }
/** O desenho é síncrono e só a mesa publicada o mede: há no máximo um quadro aberto na página. */
let current: Open | undefined
/** Como avisar a mesa aberta do que a pessoa faz. */
let announce: ((what: Marked) => void) | undefined

function charge(own: Open) {
    const now = performance.now()
    own.spent.set(own.stage, (own.spent.get(own.stage) ?? 0) + now - own.mark)
    own.mark = now
}
/** Atribui este trecho a uma etapa. O que outra etapa fizer dentro dele é só dela. Fora de um quadro medido, apenas executa. */
export function stage<T>(name: Stage, run: () => T): T {
    const own = current
    if (!own || own.stage === name) return run()
    const outer = own.stage
    charge(own)
    own.stage = name
    try {
        return run()
    } finally {
        charge(own)
        own.stage = outer
    }
}
/** Conferência feita fora do desenho. Ela roda dentro da operação conferida, e sai da conta dela. */
let checked = { at: -Infinity, ms: 0 }
/** Conferência com o clássico: nunca conta como trabalho do motor nem da etapa. */
export function checking<T>(run: () => T): T {
    if (current) return stage("checks", run)
    const at = performance.now()
    try {
        return run()
    } finally {
        checked = { at, ms: performance.now() - at }
    }
}
let aside = false
/** Conta do motor para outra superfície, como a Preparação: não entra na amostra da mesa. */
export function elsewhere<T>(run: () => T): T {
    aside = true
    try {
        return run()
    } finally {
        aside = false
    }
}
/** Anuncia o que a pessoa faz. Fora do desenho, vale para o próximo quadro. */
export function mark(what: Marked) {
    if (current) current.marks.add(what)
    else announce?.(what)
}

/** Mede os quadros da mesa publicada, com ou sem o Diagnóstico aberto. Uma falha aqui nunca chega ao desenho. */
export class FrameProfiler {
    private readonly announced = new Set<Marked>()
    private content: Content = { pixels: 0, tokens: 0, walls: 0, quality: "high" }
    private scene = 0
    private sceneKey?: string
    private opening = false
    private last?: { began: number; ended: number; context: string }
    /** Quando a aba voltou a aparecer. O que foi pedido antes esperou por ela. */
    private shownAt = -Infinity
    /** Quando a amostra foi zerada. */
    private since = -Infinity

    constructor(private readonly observer: ProfileObserver) {}

    /** Entrada na mesa. Devolve a saída. */
    enter() {
        const seen = () => {
            this.rest()
            if (!document.hidden) this.shownAt = performance.now()
        }
        document.addEventListener("visibilitychange", seen)
        const own = (what: Marked) => void this.announced.add(what)
        announce = own
        const unbridge = observeBridge({
            crossed(cost) {
                const own = current
                if (!own) return
                const sum = own.bridge.get(own.stage)
                if (!sum) return void own.bridge.set(own.stage, { ...cost })
                for (const key of Object.keys(cost) as (keyof BridgeCost)[]) sum[key] += cost[key]
            },
        })
        return () => {
            document.removeEventListener("visibilitychange", seen)
            unbridge()
            if (announce === own) announce = undefined
            this.rest()
            this.sceneKey = undefined
            this.opening = false
        }
    }
    /** O próximo quadro começa outro movimento. */
    rest() {
        this.last = undefined
        this.announced.clear()
    }
    /** A amostra foi zerada: nada do que começou antes entra na nova, nem o quadro já pedido. */
    restart() {
        this.rest()
        checked = { at: -Infinity, ms: 0 }
        this.since = performance.now()
    }
    /** A mesa passou a mostrar esta cena ou andar. */
    show(key: string, pixels: number) {
        this.content = { ...this.content, pixels }
        if (this.sceneKey === key) return
        this.sceneKey = key
        this.scene++
        this.opening = true
        this.rest()
    }
    /** A cena aceita a primeira ação. */
    usable() {
        this.opening = false
    }
    holds(content: Omit<Content, "pixels">) {
        this.content = { ...this.content, ...content }
    }
    /** Este motor trabalhou no quadro em curso, mesmo que tenha falhado. */
    ran(capability: Capability, kind: EngineKind) {
        if (current) current.kinds[capability] = joined(current.kinds[capability], kind)
    }
    operated(capability: Capability, kind: EngineKind, ms: number) {
        if (current) this.ran(capability, kind)
        else if (!aside) {
            const own = checked.at >= performance.now() - ms ? ms - checked.ms : ms
            checked = { at: -Infinity, ms: 0 }
            this.observer.outside(capability, kind, Math.max(0, own))
        }
    }
    /** Um mapa abriu na mesa. Devolve a abertura de cada quadro, que por sua vez devolve o fechamento: sem superfícies, o quadro falhou. */
    canvas() {
        let before: Camera | undefined
        return (camera: Camera, asked?: number) => {
            const began = performance.now(),
                since = Math.min(asked ?? began, began),
                own: Open = { stage: "other", mark: began, spent: new Map(), bridge: new Map(), kinds: {}, marks: new Set(this.announced) }
            this.announced.clear()
            current = own
            return (surfaces?: readonly Composed[]) => {
                if (current !== own) return
                current = undefined
                try {
                    charge(own)
                    this.close(own, began, since, before, camera, surfaces)
                } catch {
                    this.lose()
                }
                before = { ...camera }
            }
        }
    }
    /** Abre um quadro só do fundo. Ele não é movimento: não gasta os anúncios nem separa dois quadros de um gesto. */
    ground() {
        const began = performance.now(),
            own: Open = { stage: "other", mark: began, spent: new Map(), bridge: new Map(), kinds: {}, marks: new Set() }
        current = own
        return (done: boolean) => {
            if (current !== own) return
            current = undefined
            try {
                charge(own)
                if (!done || document.hidden) return this.drop()
                this.observer.ground({ draw: own.mark - began, spent: own.spent, bridge: own.bridge, kinds: own.kinds })
                this.observer.overhead(performance.now() - own.mark)
            } catch {
                this.drop()
            }
        }
    }
    private lose() {
        this.last = undefined
        this.drop()
    }
    private drop() {
        try {
            this.observer.dropped()
        } catch {
            // Nem a contagem de perdas pode parar a mesa.
        }
    }
    private close(own: Open, began: number, asked: number, before: Camera | undefined, camera: Camera, surfaces?: readonly Composed[]) {
        const ended = own.mark
        if (asked < this.since) return void (this.last = undefined)
        if (!surfaces || document.hidden || asked < this.shownAt) return this.lose()
        // Pedido logo depois do quadro anterior: é o mesmo movimento, por mais que ele tenha demorado a sair.
        const { last } = this,
            activity = activityOf(this.opening, before, camera, own.marks),
            complexity = complexityOf(this.content, Math.max(...surfaces.map(({ area }) => area))),
            context = [activity, complexity, this.content.quality, this.scene].join(),
            interval = moving.has(activity) && last?.context === context && asked - last.ended <= IDLE_MS ? began - last.began : null
        this.last = { began, ended, context }
        this.observer.frame({
            activity,
            complexity,
            quality: this.content.quality,
            scene: this.scene,
            waited: began - asked,
            draw: ended - began,
            spent: own.spent,
            bridge: own.bridge,
            kinds: own.kinds,
            interval,
            surfaces,
        })
        this.observer.overhead(performance.now() - ended)
    }
}
