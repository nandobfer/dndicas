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
    /** Menos custo por quadro, com as mesmas cores e faces. Vale quando nenhum outro lançamento está no ar. */
    economic?: boolean
}

export interface SurfaceEvents {
    table?: boolean
    /** Pega o motor só na primeira rolagem e o devolve depois deste tempo sem nada no palco. Sem valor, o motor fica com o palco. */
    idleMs?: number
    /** Os dados deste resultado entraram no palco. Antes disso o motor ainda estava a caminho. */
    appeared?: (rollId: string) => void
    /** Os modelos deste resultado saíram do palco. Pode chegar mais de uma vez. */
    removed?: (rollId: string) => void
    /** Bytes estimados do Canvas do palco. Zero sem motor. */
    held?: (bytes: number) => void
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
    let idleTimer: number | undefined

    function release(invalid: boolean) {
        generation++
        window.clearTimeout(loadTimer)
        window.clearTimeout(idleTimer)
        loading = false
        const previous = lease
        try { if (!invalid) visual?.shadows(true) } catch { invalid = true }
        lease = visual = undefined
        previous?.release(invalid)
        for (const id of launches.keys()) events.removed?.(id)
        events.held?.(0)
    }

    function awaitIdle() {
        window.clearTimeout(idleTimer)
        if (events.idleMs === undefined || disposed || launches.size || !lease) return
        idleTimer = window.setTimeout(() => {
            const busy = !!visual?.isPreparing()
            // Também devolve à fábrica as cores do motor, que outro palco vai usar.
            clear()
            if (lease) release(busy)
        }, events.idleMs)
    }

    function remove(id: string) {
        const launch = launches.get(id)
        if (!launch) return
        window.clearTimeout(launch.timer)
        launches.delete(id)
        events.removed?.(id)
        try { visual?.remove(id) } catch { fail() }
        awaitIdle()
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
        const alone = ![...launches.values()].some(other => other.start !== undefined && !other.settled)
        try { if (alone) visual.shadows(!launch.options.economic) } catch { fail(); return }
        launch.start = performance.now()
        events.started?.(launch.result)
        visual.roll(launch.result, launch.options.color, () => events.appeared?.(launch.result.rollId)).then(faces => settle(launch, faces), () => failLaunch(launch))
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
            events.held?.(4 * bounds.clientWidth * bounds.clientHeight)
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
            awaitIdle()
        }
        try {
            const next = acquire()
            if ("then" in next) void next.then(attach).catch(() => { if (version === generation) fail() })
            else attach(next)
        } catch { fail() }
    }

    function clear() {
        for (const [id, launch] of launches) {
            window.clearTimeout(launch.timer)
            events.removed?.(id)
        }
        launches.clear()
        standby = null
        try { visual?.clear() } catch { fail() }
    }

    /** Falta memória: descarta o motor, mesmo a caminho, se nada está no ar. Os resultados já revelados perdem só os modelos. */
    function rest() {
        if ((!lease && !loading) || standby || [...launches.values()].some(launch => !launch.settled)) return false
        release(true)
        return true
    }
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null
    observer?.observe(host)
    host.addEventListener("webglcontextlost", fail, true)
    if (events.idleMs === undefined) load()
    return {
        roll(result: DiceRollResponse, options: VisualOptions = {}) {
            if (disposed || launches.has(result.rollId)) return
            if (standby) clear()
            const launch: Launch = { result, options }
            launch.timer = window.setTimeout(() => failLaunch(launch), timeoutMs)
            launches.set(result.rollId, launch)
            window.clearTimeout(idleTimer)
            if (visual) start(launch)
            else load()
        },
        standby(notation: string | null) {
            if (standby === notation && !launches.size) return
            clear()
            standby = notation
            showStandby()
        },
        remove, clear, resize, rest,
        /** Revela já o número de tudo o que está no ar e solta o motor. */
        conclude() {
            for (const launch of [...launches.values()]) failLaunch(launch)
            rest()
        },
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
