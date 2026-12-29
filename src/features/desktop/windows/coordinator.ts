import { withBasePath } from "@/lib/base-path"
import { windowNoticeSchema, type DesktopWindowKind, type SavedDesktopWindow } from "../contracts"
import { followLinks, openNativeWindow } from "../links"
import { answerExit, controlWindow, markDesktop, prepareWindow, readSavedWindows, resetSavedWindows, saveWindow } from "../runtime"
import { currentHolds } from "../update-activity"
import type { UpdateHold } from "../update-contract"
import { connectView, moveTo, refreshLayers, shelfBody } from "./bridge"
import { countWindows } from "./connections"

/**
 * Janelas destacadas da mesa. O conteúdo é sempre da página principal: destacar só muda de documento o elemento em que o
 * React o desenha, então nada é desmontado, reconectado nem carregado de novo.
 */

export type WindowTarget = { kind: DesktopWindowKind; key: string }
type Phase = "docked" | "opening" | "detached"
type Native = { id: number; view: Window; stop: () => void }

export type Slot = WindowTarget & {
    context: string
    title: string
    /** Conteúdo sem autorização no momento: nem o título aparece. */
    hidden: boolean
    /** Cada elemento e onde ele fica na página principal. */
    homes: Map<HTMLElement, () => Element>
    phase: Phase
    /** Muda a cada abertura e a cada desistência: a abertura que terminar atrasada não vale mais. */
    turn: number
    native?: Native
    /** Recolhida: o conteúdo e os diálogos dele esperam fora da vista. */
    shelved?: boolean
    zoom: number | null
    /** Pedido de fechar, com as perguntas da própria janela. */
    close: () => void
    onZoom?: (zoom: number) => void
    /** Recolhida por "Ver como jogador": o conteúdo sai da frente sem ser desmontado. */
    onCollapse?: () => void
}
type Parked = { native: Native; zoom: number | null; timer: ReturnType<typeof setTimeout> }

const SURFACE = "/desktop/janela"
const SURFACE_MS = 10_000
const STYLE_MS = 5_000
/** Conteúdo remontado, por exemplo ao reler o acesso: a janela espera por ele em vez de fechar e abrir. */
const PARK_MS = 5_000
const SETTLE_MS = 3_000
/** O que o fechamento do aplicativo não perde. */
const KEPT: readonly UpdateHold[] = ["table", "call", "recording"]

export type WindowsState = {
    context: string | null
    slots: readonly { key: string; kind: DesktopWindowKind; title: string; phase: Phase }[]
    /** Da organização salva, à espera do módulo que abre cada uma. */
    pending: readonly WindowTarget[]
    /** A pessoa precisa decidir se sai com alterações por salvar. */
    exiting: boolean
    /** O mestre está vendo como jogador: nenhuma janela fica destacada. */
    collapsed: boolean
}
const EMPTY: WindowsState = { context: null, slots: [], pending: [], exiting: false, collapsed: false }

let state = EMPTY
const slots = new Set<Slot>()
const parked = new Map<string, Parked>()
const listeners = new Set<() => void>()
let lastUsed: string | undefined
/** Muda a cada redefinição: a leitura da organização que começou antes não vale mais. */
let resets = 0
/** Organizações sendo redefinidas, uma entrada por pedido: até o aplicativo responder, nada delas é lido nem restaurado. */
let resetting: readonly string[] = []
let queue: Promise<unknown> = Promise.resolve()

function publish(change: Partial<WindowsState> = {}) {
    state = { ...state, ...change, slots: [...slots].map(({ key, kind, title, hidden, phase }) => ({ key, kind, title: hidden ? "Conteúdo indisponível" : title, phase })) }
    countWindows([...slots].filter(({ native }) => native).length + parked.size)
    listeners.forEach((listener) => listener())
}
export const windowsState = () => state
export const emptyWindows = () => EMPTY
export function onWindows(listener: () => void) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
const quiet = (action: Promise<unknown>) => void action.catch(() => undefined)
const find = (key: string) => [...slots].find((slot) => slot.key === key)
const drop = (key: string) => state.pending.filter((target) => target.key !== key)

export const isDetached = (key: string) => find(key)?.phase === "detached"
/** Destacada ou a caminho: o conteúdo não pode ser desmontado junto com a mesa que o abriu. */
export const isAway = (key: string) => (find(key)?.phase ?? "docked") !== "docked"
/** `false` quando ela não está destacada. */
export function focusDetached(key: string) {
    const native = find(key)?.native
    if (native) quiet(controlWindow(native.id, "focus"))
    return Boolean(native)
}

const save = (slot: Slot, detached: boolean) => quiet(saveWindow({ context: slot.context, key: slot.key, detached, zoom: slot.zoom }))

function label(slot: Slot) {
    const document = slot.native?.view.document
    if (!document) return
    document.title = slot.hidden ? "Dndicas" : slot.title
    document.querySelector("[data-desktop-surface]")?.toggleAttribute("hidden", !slot.hidden)
}

class Cancelled extends Error {}

async function surfaceOf(view: Window, check: () => void) {
    const end = Date.now() + SURFACE_MS
    while (Date.now() < end && !view.closed) {
        check()
        const { document } = view
        if (document.readyState === "complete" && document.querySelector("[data-desktop-surface]")) return
        await pause(25)
    }
    throw new Error("A janela não carregou")
}

function fill(slot: Slot, native: Native) {
    const { shelved } = slot
    slot.native = native
    slot.phase = "detached"
    slot.shelved = false
    moveTo(new Map([...slot.homes.keys()].map((element) => [element, native.view.document.body])))
    if (shelved) refreshLayers()
    label(slot)
}

const goHome = (slot: Slot) => moveTo(new Map([...slot.homes].map(([element, home]) => [element, home()])))

function shelve(slot: Slot) {
    slot.shelved = true
    moveTo(new Map([...slot.homes.keys()].map((element) => [element, shelfBody()])))
    refreshLayers()
}
/** A pessoa pediu a janela recolhida: ela volta à mesa como estava. */
export function reveal(slot: Slot) {
    if (!slot.shelved) return
    slot.shelved = false
    goHome(slot)
    refreshLayers()
}

/** Traz o conteúdo de volta, ou o tira da vista. A janela pode já não existir. */
function bringHome(slot: Slot, place = goHome) {
    const { native } = slot
    slot.native = undefined
    slot.phase = "docked"
    place(slot)
    native?.stop()
    return native
}

/** A pessoa desistiu ou a organização foi redefinida enquanto a janela abria. */
function cancel(slot: Slot) {
    slot.turn++
    slot.phase = "docked"
}

async function open(slot: Slot, turn: number, restored: boolean) {
    let id: number | undefined, stop: (() => void) | undefined
    const check = () => {
        if (slot.turn !== turn || !slots.has(slot)) throw new Cancelled()
    }
    try {
        check()
        const ticket = await prepareWindow({ kind: slot.kind, context: slot.context, key: slot.key, restored })
        id = ticket.id
        check()
        const view = openNativeWindow(`${withBasePath(SURFACE)}?pedido=${encodeURIComponent(ticket.ticket)}`)
        if (!view) throw new Error("A janela foi recusada")
        await surfaceOf(view, check)
        const link = connectView(view),
            unfollow = followLinks(view)
        stop = () => {
            unfollow()
            link.stop()
        }
        await Promise.race([link.styled, pause(STYLE_MS)])
        check()
        fill(slot, { id, view, stop })
        stop = undefined
        await controlWindow(id, "ready")
        publish()
    } catch (error) {
        const cancelled = error instanceof Cancelled || slot.turn !== turn
        if (slot.turn === turn) {
            if (slot.native) bringHome(slot)
            slot.phase = "docked"
        }
        stop?.()
        // O aplicativo conta cada tentativa uma vez, e separa a desistência da falha.
        if (id !== undefined) quiet(controlWindow(id, cancelled ? "close" : "failed"))
        publish()
        return cancelled
    }
    const saved = (await readSavedWindows(slot.context).catch(() => [])).find(({ key }) => key === slot.key)
    if (saved?.zoom && slot.zoom === null) slot.onZoom?.(saved.zoom)
    return true
}

/** Uma abertura por vez. `false`: a janela não abriu e o conteúdo continua na mesa. */
export function detach(slot: Slot, restored = false): Promise<boolean> {
    if (slot.phase !== "docked" || state.collapsed || (restored && resetting.includes(slot.context))) return Promise.resolve(true)
    slot.phase = "opening"
    const turn = ++slot.turn
    publish()
    const opening = queue.then(() => open(slot, turn, restored))
    queue = opening
    return opening.then((opened) => {
        // A última em uso volta por cima das outras.
        if (opened && restored && lastUsed) focusDetached(lastUsed)
        return opened
    })
}

/** Depois da abertura desfeita: criar a janela já a grava como destacada. */
const saveDocked = (slot: Slot) => void queue.then(() => save(slot, false))

export function attach(slot: Slot) {
    if (slot.phase === "docked") return
    if (slot.phase === "opening") {
        cancel(slot)
        saveDocked(slot)
        return publish()
    }
    const native = bringHome(slot)
    save(slot, false)
    if (native) quiet(controlWindow(native.id, "close"))
    publish()
}
export const attachKey = (key: string) => {
    const slot = find(key)
    if (slot) attach(slot)
}
export const attachAll = () => [...slots].forEach(attach)

/** A pessoa fechou: na próxima vez, ela não reabre. */
export function forget(slot: Slot) {
    if (state.pending.some(({ key }) => key === slot.key)) publish({ pending: drop(slot.key) })
    if (slot.phase !== "docked") attach(slot)
    // Recolhida, ela voltaria a se destacar no fim da visão de jogador.
    else if (state.collapsed) save(slot, false)
}

/** "Ver como jogador" recolhe tudo; ao voltar, a organização salva se refaz. */
export function collapseWindows(collapsed: boolean) {
    if (state.collapsed === collapsed) return
    for (const slot of collapsed ? slots : []) {
        if (slot.phase === "docked") continue
        if (slot.phase === "opening") {
            cancel(slot)
            shelve(slot)
        } else {
            const native = bringHome(slot, shelve)
            if (native) quiet(controlWindow(native.id, "close"))
        }
        slot.onCollapse?.()
    }
    if (collapsed) closeParked()
    publish({ collapsed, ...(collapsed && { pending: [] }) })
    if (!collapsed && state.context) void loadSaved(state.context)
}

function closeNative(native: Native) {
    native.stop()
    quiet(controlWindow(native.id, "close"))
}

function closeParked() {
    for (const { native, timer } of parked.values()) {
        clearTimeout(timer)
        closeNative(native)
    }
    parked.clear()
}

function park(slot: Slot, native: Native) {
    native.view.document.title = "Dndicas"
    native.view.document.querySelector("[data-desktop-surface]")?.toggleAttribute("hidden", false)
    const timer = setTimeout(() => {
        parked.delete(slot.key)
        closeNative(native)
        publish({ pending: drop(slot.key) })
    }, PARK_MS)
    parked.set(slot.key, { native, zoom: slot.zoom, timer })
}

export function mountSlot(slot: Slot) {
    slots.add(slot)
    const waiting = parked.get(slot.key)
    const wanted = state.pending.some(({ key }) => key === slot.key)
    if (waiting) {
        clearTimeout(waiting.timer)
        parked.delete(slot.key)
        fill(slot, waiting.native)
        if (waiting.zoom) slot.onZoom?.(waiting.zoom)
    }
    publish({ pending: drop(slot.key) })
    if (!waiting && wanted) void detach(slot, true)
    return () => {
        slots.delete(slot)
        const { native } = slot
        slot.native = undefined
        cancel(slot)
        const waits = native && state.context === slot.context
        if (waits) park(slot, native)
        else if (native) closeNative(native)
        publish(waits ? { pending: [...drop(slot.key), { kind: slot.kind, key: slot.key }] } : {})
    }
}

export function updateSlot(slot: Slot, change: Pick<Slot, "title" | "hidden" | "close" | "onZoom" | "onCollapse">) {
    const shown = slot.title !== change.title || slot.hidden !== change.hidden
    Object.assign(slot, change)
    if (!shown) return
    label(slot)
    if (slots.has(slot)) publish()
}

export function setZoom(key: string, zoom: number | null) {
    const slot = find(key)
    if (!slot || slot.zoom === zoom) return
    slot.zoom = zoom
    if (slot.phase === "detached") save(slot, true)
}

/** O módulo não encontrou o que a organização salva pedia, ou a pessoa perdeu o acesso. */
export function dismissPending(key: string) {
    if (!state.pending.some((target) => target.key === key)) return
    // Nenhuma janela chegou a ser pedida, então o aplicativo não tem como contar. A que já estava aberta não é uma tentativa.
    if (!parked.has(key)) markDesktop("window-refused")
    publish({ pending: drop(key) })
}
/** O acesso foi conferido e o conteúdo já está montado: só falta destacar. `false` quando ele não está. */
export function resumePending(key: string) {
    const slot = find(key)
    if (!slot) return false
    publish({ pending: drop(key) })
    void detach(slot, true)
    return true
}

async function loadSaved(context: string) {
    if (resetting.includes(context)) return 0
    const reset = resets
    const saved = await readSavedWindows(context).catch((): SavedDesktopWindow[] => [])
    if (state.context !== context || state.collapsed || resets !== reset) return 0
    const wanted = saved.filter(({ key, detached }) => detached && !isDetached(key))
    lastUsed = wanted.at(-1)?.key
    publish({ pending: wanted.map(({ kind, key }) => ({ kind, key })) })
    // O que já está aberto na mesa não monta de novo: destaca aqui.
    for (const { key, kind } of wanted) {
        const slot = find(key)
        // O item do Diário continua montado mesmo sem acesso, com o aviso: quem o restaura confere antes.
        if (!slot || kind === "journal-item") continue
        publish({ pending: drop(key) })
        void detach(slot, true)
    }
    return wanted.length
}
export const restoreWindows = () => (state.context ? loadSaved(state.context) : Promise.resolve(0))
export async function resetWindows() {
    const { context } = state
    if (!context) return
    // O que ainda seria restaurado perde a vez já: um módulo pode montar enquanto o aplicativo responde.
    resets++
    resetting = [...resetting, context]
    closeParked()
    publish({ pending: [] })
    attachAll()
    // As que ainda abriam terminam de se desfazer antes: nenhuma grava depois da redefinição.
    try {
        await queue
        await resetSavedWindows(context)
    } finally {
        resetting = resetting.toSpliced(resetting.indexOf(context), 1)
    }
}

// --- Avisos do aplicativo ---

const unsaved = () => currentHolds().filter((hold) => !KEPT.includes(hold))

async function exitRequested() {
    if (state.exiting) return
    if (!unsaved().length) return void quiet(answerExit("leave"))
    quiet(answerExit("wait"))
    // Sair do campo dispara o salvamento automático: na maioria das vezes, basta esperar por ele.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    for (const end = Date.now() + SETTLE_MS; Date.now() < end && unsaved().length; ) await pause(100)
    if (unsaved().length) publish({ exiting: true })
    else quiet(answerExit("leave"))
}
export function decideExit(leave: boolean) {
    if (!state.exiting) return
    publish({ exiting: false })
    quiet(answerExit(leave ? "leave" : "stay"))
}

function noticed(event: Event) {
    const notice = windowNoticeSchema.safeParse((event as CustomEvent<unknown>).detail).data
    if (!notice) return
    if (notice.type === "exit") return void exitRequested()
    const slot = [...slots].find(({ native }) => native && native.id === notice.id)
    if (slot && notice.type === "close") return slot.close()
    if (slot) {
        // Fechada por fora, sem perguntar: o conteúdo volta para a mesa em vez de se perder.
        bringHome(slot)
        return publish()
    }
    for (const [key, { native, timer }] of parked) {
        if (native.id !== notice.id) continue
        clearTimeout(timer)
        parked.delete(key)
        if (notice.type === "close") closeNative(native)
        else native.stop()
        publish({ pending: drop(key) })
    }
}

/** Vale enquanto a mesa está aberta. Ao sair dela, o conteúdo desmonta e as janelas fecham. */
export function startWindows(context: string) {
    window.addEventListener("dndicas-desktop-window", noticed)
    // Quem trocou de papel sem sair da mesa guarda a organização no lugar novo.
    for (const slot of slots) slot.context = context
    publish({ context, pending: [], exiting: false })
    void loadSaved(context)
    return () => {
        window.removeEventListener("dndicas-desktop-window", noticed)
        closeParked()
        for (const slot of slots) {
            if (slot.phase === "opening") cancel(slot)
            const native = slot.native && bringHome(slot)
            if (native) quiet(controlWindow(native.id, "close"))
        }
        lastUsed = undefined
        publish({ context: null, pending: [], exiting: false })
    }
}
