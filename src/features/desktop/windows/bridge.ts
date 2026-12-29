import { countConnections } from "./connections"

/**
 * Liga o documento de uma janela auxiliar ao da página principal. O conteúdo muda de documento, mas o código que o atende
 * continua na página principal, com o `document` e o `window` dela. Os ajustes ficam todos aqui, e só no aplicativo:
 * componentes e bibliotecas seguem como na web.
 */

type Realm = Window & typeof globalThis
const realmOf = (node: Node) => (node.ownerDocument?.defaultView ?? window) as Realm

// --- Observadores: o da página principal não avisa sobre elementos de outra janela ---

type Observer = { observe(target: Element, options?: ResizeObserverOptions): void; unobserve(target: Element): void; disconnect(): void; takeRecords?(): unknown[] }
type ObserverName = "ResizeObserver" | "IntersectionObserver"
const relays = new Set<WeakRef<{ rehome(): void }>>()

function relayed(name: ObserverName) {
    const Native = window[name]
    return class {
        #targets = new Map<Element, { realm: Realm; options?: ResizeObserverOptions }>()
        #natives = new Map<Realm, Observer>()
        #create: (realm: Realm) => Observer
        constructor(callback: (entries: never[], observer: never) => void, options?: IntersectionObserverInit) {
            this.#create = (realm) => {
                const Type = (realm === window ? Native : realm[name]) as unknown as new (callback: (entries: never[]) => void, options?: IntersectionObserverInit) => Observer
                return new Type((entries) => callback.call(this, entries, this as never), options)
            }
            relays.add(new WeakRef(this))
        }
        #in(realm: Realm) {
            const native = this.#natives.get(realm) ?? this.#create(realm)
            this.#natives.set(realm, native)
            return native
        }
        observe(target: Element, options?: ResizeObserverOptions) {
            const realm = realmOf(target)
            this.#targets.set(target, { realm, options })
            this.#in(realm).observe(target, options)
        }
        unobserve(target: Element) {
            const known = this.#targets.get(target)
            if (!known) return
            this.#targets.delete(target)
            this.#natives.get(known.realm)?.unobserve(target)
        }
        disconnect() {
            this.#targets.clear()
            for (const native of this.#natives.values()) native.disconnect()
            this.#natives.clear()
        }
        takeRecords() {
            return [...this.#natives.values()].flatMap((native) => native.takeRecords?.() ?? [])
        }
        rehome() {
            for (const [target, { realm, options }] of [...this.#targets]) {
                if (realmOf(target) === realm) continue
                this.unobserve(target)
                this.observe(target, options)
            }
        }
    }
}

let observing = false
/** Antes de a página criar os observadores dela. */
export function installObservers() {
    if (observing || typeof window === "undefined") return
    observing = true
    for (const name of ["ResizeObserver", "IntersectionObserver"] as const) {
        if (typeof window[name] === "function") Object.defineProperty(window, name, { configurable: true, writable: true, value: relayed(name) })
    }
}

// --- Consultas globais ---

/** Cada janela tem o próprio `HTMLElement`. Um elemento criado em outra continua sendo reconhecido, mesmo depois que ela fecha. */
function recognizeOtherWindows() {
    const own = Function.prototype[Symbol.hasInstance]
    const value = function (this: { name?: string }, item: unknown): boolean {
        if (own.call(this as never, item)) return true
        if (typeof item !== "object" || !item || !this.name || Reflect.get(window, this.name) !== this) return false
        for (let proto = Object.getPrototypeOf(item) as object | null; proto; proto = Object.getPrototypeOf(proto) as object | null) {
            const type = Object.hasOwn(proto, "constructor") ? (proto.constructor as { name?: string }) : null
            if (type?.name === this.name) return true
        }
        return false
    }
    for (const type of [Node, Event]) Object.defineProperty(type, Symbol.hasInstance, { configurable: true, value })
}

const views = new Set<Realm>()
/** Auxiliar em uso. Continua valendo com outro programa à frente, até a janela principal receber o foco. */
let used: Realm | null = null
const mainUsed = () => void (used = null)

const mainHidden = () => Reflect.get(Object.getPrototypeOf(document) as object, "hidden", document) as boolean

// Com a principal minimizada, o navegador não desenha os quadros dela, e as animações das auxiliares parariam no meio.
type Frame = { callback: FrameRequestCallback; realm: Window; handle: number }
const FIRST_FRAME = 1_000_000_000
const waitingFrames = new Map<number, Frame>()
let lastFrame = FIRST_FRAME
let own: Window["__DNDICAS_FRAMES__"]

function requestIn(realm: Window, callback: FrameRequestCallback) {
    return realm === window && own ? own.request(callback) : realm.requestAnimationFrame(callback)
}
function cancelIn({ realm, handle }: Frame) {
    if (realm === window && own) own.cancel(handle)
    else realm.cancelAnimationFrame(handle)
}
function place(id: number, callback: FrameRequestCallback) {
    const realm = (mainHidden() && [...views].find((view) => !view.document.hidden)) || window
    const run = () => {
        waitingFrames.delete(id)
        // O relógio da outra janela começou em outro momento.
        callback(performance.now())
    }
    waitingFrames.set(id, { callback, realm, handle: requestIn(realm, run) })
}
function relayFrames() {
    const frames = window.__DNDICAS_FRAMES__
    if (own || !frames) return
    own = { ...frames }
    const { cancel } = own
    frames.request = (callback) => {
        place(++lastFrame, callback)
        return lastFrame
    }
    frames.cancel = (id) => {
        const frame = waitingFrames.get(id)
        if (frame) cancelIn(frame)
        else if (id <= FIRST_FRAME) cancel(id)
        waitingFrames.delete(id)
    }
    document.addEventListener("visibilitychange", replaceFrames)
}
function replaceFrames() {
    for (const [id, frame] of [...waitingFrames]) {
        cancelIn(frame)
        place(id, frame.callback)
    }
}

function answerForAll() {
    const native = <T,>(name: keyof Document) => Reflect.get(Object.getPrototypeOf(document), name, document) as T
    const define = (name: keyof Document, descriptor: PropertyDescriptor) => Object.defineProperty(document, name, { configurable: true, ...descriptor })
    define("activeElement", {
        get: () => {
            const active = used?.document.activeElement
            if (!used || !active) return native("activeElement")
            return active === used.document.body ? document.body : active
        },
    })
    // Com a principal minimizada e uma auxiliar à vista, a mesa continua em uso.
    const hidden = () => mainHidden() && [...views].every((view) => view.document.hidden)
    define("hidden", { get: hidden })
    define("visibilityState", { get: () => (hidden() ? "hidden" : "visible") })
    const byId = native<Document["getElementById"]>("getElementById"),
        query = native<(selector: string) => Element | null>("querySelector")
    const first = <T,>(find: (of: Document) => T | null) => {
        for (const of of [document, ...[...views].map((view) => view.document)]) {
            const found = find(of)
            if (found) return found
        }
        return null
    }
    define("getElementById", { writable: true, value: (id: string) => first((of) => byId.call(of, id)) })
    define("querySelector", { writable: true, value: (selector: string) => first((of) => query.call(of, selector)) })
    const selection = window.getSelection
    window.getSelection = () => (used ? used.getSelection() : selection.call(window))
    window.addEventListener("focus", mainUsed)
    return () => {
        for (const name of ["activeElement", "hidden", "visibilityState", "getElementById", "querySelector"]) Reflect.deleteProperty(document, name)
        window.getSelection = selection
        window.removeEventListener("focus", mainUsed)
        used = null
    }
}

const FOCUS = ["focus", "blur"]
const focusListeners = new Set<() => void>()
/** Alguma janela da mesa está com o foco. */
export const isAppFocused = () => document.hasFocus() || [...views].some((view) => view.document.hasFocus())
/** Avisa quando o foco entra ou sai de qualquer janela da mesa. */
export function onAppFocus(listener: () => void) {
    for (const type of FOCUS) window.addEventListener(type, listener)
    focusListeners.add(listener)
    return () => {
        for (const type of FOCUS) window.removeEventListener(type, listener)
        focusListeners.delete(listener)
    }
}

// --- Aparência ---

const SHEETS = 'style, link[rel~="stylesheet"]'
/** Regras inseridas por script não aparecem no texto do elemento. */
const cssOf = (style: HTMLStyleElement) => style.textContent || [...(style.sheet?.cssRules ?? [])].map((rule) => rule.cssText).join("\n")

function mirrorLook(target: Document) {
    const copies = new Map<Element, HTMLElement>()
    const loads: Promise<unknown>[] = []
    const sheets = () => {
        for (const source of document.head.querySelectorAll<HTMLElement>(SHEETS)) {
            let copy = copies.get(source)
            if (!copy) {
                copy = target.importNode(source, true)
                copies.set(source, copy)
                if (source.tagName === "LINK") {
                    copy.setAttribute("href", (source as HTMLLinkElement).href)
                    loads.push(new Promise((done) => ["load", "error"].forEach((type) => copy!.addEventListener(type, done, { once: true }))))
                }
                target.head.append(copy)
            }
            if (source.tagName === "STYLE") {
                const css = cssOf(source as HTMLStyleElement)
                if (copy.textContent !== css) copy.textContent = css
            }
        }
        for (const [source, copy] of copies) {
            if (source.isConnected) continue
            copy.remove()
            copies.delete(source)
        }
    }
    // O tema, as variáveis da mesa e o bloqueio da atualização (`inert`) ficam no `<html>`.
    const root = () => {
        const from = document.documentElement,
            to = target.documentElement
        for (const { name } of [...to.attributes]) if (!from.hasAttribute(name)) to.removeAttribute(name)
        for (const { name, value } of from.attributes) if (to.getAttribute(name) !== value) to.setAttribute(name, value)
        // Só as classes: o estilo do `body` é o de um diálogo aberto na outra janela.
        target.body.className = document.body.className
    }
    sheets()
    root()
    const head = new MutationObserver(sheets),
        look = new MutationObserver(root)
    head.observe(document.head, { childList: true, subtree: true, characterData: true })
    look.observe(document.documentElement, { attributes: true })
    look.observe(document.body, { attributes: true, attributeFilter: ["class"] })
    return {
        styled: Promise.all(loads),
        stop: () => {
            head.disconnect()
            look.disconnect()
        },
    }
}

// --- Eventos ---

/** Quem fecha ao clicar fora escuta a captura, e o conteúdo das janelas interrompe a propagação do ponteiro. */
const CAPTURED = ["pointerdown", "pointerup", "pointercancel", "mousedown", "mouseup", "focusin", "input", "selectionchange"]
/** Atalhos: um diálogo aberto na auxiliar trata a tecla antes. */
const BUBBLED = ["keydown", "keyup", "click"]
/** Só durante um arraste: fora dele, a posição é de outra janela e não diz nada ao mapa. */
const DRAGGED = ["pointermove", "mousemove"]

/** Repete na página principal o que ela escuta no `document` e no `window`. O React já atende o conteúdo pelo próprio portal. */
function repeat(event: Event) {
    const Type = (Reflect.get(window, event.constructor.name) as typeof Event | undefined) ?? Event
    const copy = new Type(event.type, event)
    Object.defineProperty(copy, "target", { value: event.target })
    if (!document.dispatchEvent(copy)) event.preventDefault()
}

const OPEN_HERE = '[data-state="open"]:is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"])'
/** Um diálogo trava a rolagem do `document` da principal mesmo aberto em outra janela. Aqui, só vale o que está aberto nela. */
function freeScroll(event: Event) {
    if (!document.body.querySelector(OPEN_HERE)) event.stopImmediatePropagation()
}

let restoreGlobals: (() => void) | undefined
let recognizing = false

/** `styled` termina quando a aparência carregou. */
export function connectView(view: Window) {
    const realm = view as Realm
    if (!recognizing) {
        recognizeOtherWindows()
        // Depois do React, que já atende o `document`, e antes de qualquer diálogo aberto numa auxiliar.
        for (const type of ["wheel", "touchmove"]) document.addEventListener(type, freeScroll)
    }
    recognizing = true
    restoreGlobals ??= answerForAll()
    relayFrames()
    views.add(realm)
    countConnections(realm)
    const abort = new AbortController(),
        { signal } = abort
    const listen = (type: string, listener: (event: Event) => void, capture = false) => realm.addEventListener(type, listener, { signal, capture })
    let pressed = false
    listen("pointerdown", () => (pressed = true), true)
    for (const type of CAPTURED) listen(type, repeat, true)
    for (const type of DRAGGED) listen(type, (event) => pressed && repeat(event), true)
    for (const type of ["pointerup", "pointercancel"]) listen(type, () => (pressed = false), true)
    for (const type of BUBBLED) listen(type, repeat)
    // A rolagem não sobe: quem acompanha um ponto da tela escuta a captura do `window`.
    listen("scroll", () => document.dispatchEvent(new Event("scroll")), true)
    listen("resize", () => window.dispatchEvent(new Event("resize")))
    listen("focus", () => (used = realm))
    for (const type of FOCUS) listen(type, () => focusListeners.forEach((listener) => listener()))
    realm.document.addEventListener("visibilitychange", () => document.dispatchEvent(new Event("visibilitychange")), { signal })
    if (realm.document.hasFocus()) used = realm
    const look = mirrorLook(realm.document)
    return {
        styled: look.styled,
        stop: () => {
            abort.abort()
            look.stop()
            views.delete(realm)
            if (used === realm) used = null
            replaceFrames()
            if (views.size) return
            restoreGlobals?.()
            restoreGlobals = undefined
        },
    }
}

// --- Mudança de documento ---

type Editor = { view?: { updateRoot(): void; domObserver?: { start(): void; stop(): void } } }

let shelf: HTMLIFrameElement | undefined
/**
 * Fora da vista, com tudo montado. É um documento à parte: um diálogo aberto no conteúdo não aparece, não bloqueia a mesa e não
 * se fecha com o clique ou o Esc dados nela.
 */
export function shelfBody() {
    if (!shelf?.isConnected) {
        shelf = document.createElement("iframe")
        shelf.hidden = true
        shelf.setAttribute("aria-hidden", "true")
        document.body.append(shelf)
    }
    return shelf.contentDocument!.body
}
/** Os menus e diálogos do Radix escutam o documento em que foram desenhados. Este aviso, dele mesmo, os faz conferir de novo. */
export const refreshLayers = () => void document.dispatchEvent(new CustomEvent("dismissableLayer.update"))

/** Leva os elementos para outro documento sem recriá-los: campos, seleção, rolagem e foco continuam onde estavam. */
export function moveTo(parents: Map<HTMLElement, Element>) {
    const elements = [...parents.keys()]
    const active = document.activeElement
    const focused = active && elements.some((element) => element.contains(active)) ? (active as HTMLElement) : null
    const scrolled = elements
        .flatMap((element) => [...element.querySelectorAll("*")])
        .filter((node) => node.scrollTop || node.scrollLeft)
        .map((node) => ({ node, top: node.scrollTop, left: node.scrollLeft }))
    // O editor de texto guarda o documento em que foi criado.
    const editors = elements.flatMap((element) => [...element.querySelectorAll<HTMLElement & { editor?: Editor }>(".ProseMirror")]).flatMap(({ editor }) => editor?.view ?? [])
    for (const editor of editors) editor.domObserver?.stop()
    for (const [element, parent] of parents) parent.append(element)
    for (const editor of editors) {
        editor.updateRoot()
        editor.domObserver?.start()
    }
    for (const relay of relays) {
        const observer = relay.deref()
        if (observer) observer.rehome()
        else relays.delete(relay)
    }
    for (const { node, top, left } of scrolled) {
        node.scrollTop = top
        node.scrollLeft = left
    }
    focused?.focus({ preventScroll: true })
}
