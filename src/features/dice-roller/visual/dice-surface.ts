import type { DiceRollResponse } from "../types"
import { renderStaticDiceBoxStandby } from "../dice-box-static-standby"
import { adapter, type Engine, type Runtime } from "./adapters"

export interface Lease {
    box: Runtime
    release: (invalid: boolean) => void
}

export interface VisualOptions {
    color?: string
    dwellMs?: number
}

export interface SurfaceEvents {
    table?: boolean
    ready?: (ms: number) => void
    started?: (result: DiceRollResponse) => void
    settled: (result: DiceRollResponse, elapsed: number, faces?: number[]) => void
    error: (message: string) => void
}

interface Launch {
    result: DiceRollResponse
    options: VisualOptions
    start?: number
    settled?: boolean
    timer?: number
}

const unavailable = "Visual 3D indisponível neste navegador."
// Deixa margem para a saída do palco antes do teto de retenção do combate (10 s).
export const VISUAL_TIMEOUT_MS = 7500

/** Uma superfície por palco; o dono do lease decide entre devolver ao pool e descartar. */
export function mountDiceSurface(host: HTMLElement, engine: Engine, acquire: () => Lease | Promise<Lease>, events: SurfaceEvents, timeoutMs = VISUAL_TIMEOUT_MS) {
    const launches = new Map<string, Launch>()
    let lease: Lease | undefined
    let visual: ReturnType<typeof adapter> | undefined
    let standby: string | null = null
    let disposed = false
    let failed = false
    let loading = false
    let generation = 0
    let loadTimer: number | undefined
    let standbySize = ""

    function release(invalid: boolean) {
        generation++
        window.clearTimeout(loadTimer)
        loading = false
        const previous = lease
        lease = visual = undefined
        previous?.release(invalid)
    }

    function remove(id: string) {
        const launch = launches.get(id)
        if (!launch) return
        window.clearTimeout(launch.timer)
        launches.delete(id)
        try { visual?.remove(id) } catch { fail() }
    }

    function settle(launch: Launch, faces?: number[]) {
        const id = launch.result.rollId
        if (launches.get(id) !== launch || launch.settled) return
        launch.settled = true
        window.clearTimeout(launch.timer)
        const dwell = launch.options.dwellMs
        if (dwell !== undefined) launch.timer = window.setTimeout(() => remove(id), dwell)
        events.settled(launch.result, launch.start === undefined ? 0 : performance.now() - launch.start, faces)
    }

    function fail() {
        if (disposed || failed) return
        failed = true
        events.error(unavailable)
        for (const launch of launches.values()) settle(launch)
        release(true)
    }

    function failLaunch(launch: Launch) {
        const id = launch.result.rollId
        if (launches.get(id) !== launch || launch.settled) return
        // Retire apenas os corpos deste grupo. Mantenha o registro para deduplicar
        // o rollId e ignorar uma resolução tardia até a retirada pelo consumidor.
        try { visual?.remove(id) } catch { fail(); return }
        settle(launch)
    }

    function start(launch: Launch) {
        if (!visual || launch.start !== undefined || launch.settled) return
        // Os dois candidatos legados só mantêm uma promise de animação. A próxima
        // chamada pode interrompê-la sem resolver: libere apenas o número anterior.
        if (engine !== "lambersond") {
            for (const previous of launches.values()) {
                if (previous.start !== undefined && !previous.settled) settle(previous)
            }
        }
        launch.start = performance.now()
        events.started?.(launch.result)
        visual.roll(launch.result, launch.options.color).then(faces => settle(launch, faces), () => failLaunch(launch))
    }

    function resize() {
        if (!visual) return
        const bounds = lease?.box.container ?? host
        try {
            visual.resize(bounds.clientWidth, bounds.clientHeight)
            const size = `${bounds.clientWidth}:${bounds.clientHeight}`
            if (standby && standbySize && standbySize !== size && bounds.clientWidth && bounds.clientHeight) {
                visual.clear()
                showStandby()
            }
            standbySize = size
        } catch { fail() }
    }

    function showStandby() {
        if (!lease || !standby) return
        try {
            if (!renderStaticDiceBoxStandby(lease.box, standby)) events.error("Não foi possível preparar os dados em standby.")
        } catch { fail() }
    }

    function load() {
        if (loading || disposed || lease) return
        failed = false
        loading = true
        const version = ++generation
        const before = performance.now()
        loadTimer = window.setTimeout(fail, timeoutMs)
        function attach(next: Lease) {
            if (version !== generation) return next.release(true)
            window.clearTimeout(loadTimer)
            loading = false
            lease = next
            visual = adapter(engine, next.box, events.table)
            resize()
            if (failed) return
            events.ready?.(performance.now() - before)
            showStandby()
            for (const launch of launches.values()) start(launch)
        }
        try {
            const next = acquire()
            if ("then" in next) void next.then(attach).catch(() => { if (version === generation) fail() })
            else attach(next)
        } catch { fail() }
    }

    function clear() {
        for (const launch of launches.values()) window.clearTimeout(launch.timer)
        launches.clear()
        standby = null
        try { visual?.clear() } catch { fail() }
    }
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null
    observer?.observe(host)
    host.addEventListener("webglcontextlost", fail, true)
    load()
    return {
        roll(result: DiceRollResponse, options: VisualOptions = {}) {
            if (disposed || launches.has(result.rollId)) return
            if (standby) clear()
            const launch: Launch = { result, options }
            launch.timer = window.setTimeout(() => failLaunch(launch), timeoutMs)
            launches.set(result.rollId, launch)
            if (failed) load()
            else start(launch)
        },
        standby(notation: string | null) {
            if (standby === notation && !launches.size) return
            clear()
            standby = notation
            showStandby()
        },
        remove, clear, resize,
        dispose() {
            disposed = true
            observer?.disconnect()
            host.removeEventListener("webglcontextlost", fail, true)
            const busy = visual?.isPreparing() || [...launches.values()].some(launch => !launch.settled)
            clear()
            release(busy)
        },
    }
}
