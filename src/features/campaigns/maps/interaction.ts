import {
    add,
    calibrateFromAnchors,
    centerCamera,
    coverViewport,
    createProjector,
    fitToViewport,
    handles,
    hitTest,
    screenToWorld,
    worldToScreen,
    zoomAtPoint,
    type Camera,
    type Handle,
    type Point,
} from "./geometry"
import type { Track } from "../engine/resources"
import { createRenderer, type Frame, type Tool, type Renderer, type RendererOptions } from "./renderer"
import type { MapSource } from "./map-source"
import { damageLog, type Change } from "./invalidation"
import type { Dimensions, Grid } from "./schema"
import { toolScope } from "../table/extensions"
import { GESTURE_TTL } from "../table/gestures"
import { dragged, HOLD_MS, pan as panCamera, pinchOf, type Intent, type Modifiers, type ToolEvent } from "../table/touch"
type Drag = {
    start: Point
    camera: Camera
    grid: Grid
    handle?: Handle
    span?: number
}
/** Distância, em pixels de tela, a partir da qual o botão pressionado deixa de ser um clique. */
const CLICK_SLOP = 3
/** Quadros refeitos por conta própria depois de um erro, antes de avisar que o mapa parou. */
const RETRIES = 3
export function attachMap(
    canvas: HTMLCanvasElement,
    map: Dimensions,
    /** Mapa estático. Uma fonte progressiva melhora sozinha e só pede `invalidate`: câmera, gesto e camadas não são refeitos. */
    image: MapSource,
    grid: Grid,
    tool: Tool,
    memory: { current: Camera | null },
    commit: (g: Grid) => void,
    status: (p: Point, zoom: number) => void,
    /** `draw`: um erro que se repetiu no desenho, com o Canvas inteiro. O próximo quadro que der certo devolve o mapa. */
    availability: (ready: boolean, reason?: "draw") => void,
    options?: RendererOptions & {
        /** Sem câmera guardada, abre preenchendo a área em vez de mostrar o mapa inteiro. */
        cover?: boolean
        /** Registra na memória da mesa o que as camadas guardam. */
        track?: Track
    },
) {
    const open = options?.cover ? coverViewport : fitToViewport
    const renderer = createRenderer(canvas, options)
    let source: MapSource = image
    const tools = toolScope()
    renderer.load(image)
    const size = () => ({
        width: Math.max(1, canvas.clientWidth),
        height: Math.max(1, canvas.clientHeight),
    })
    const visible = () => canvas.clientWidth > 0 && canvas.clientHeight > 0
    let needsFit = !memory.current && !visible()
    const frame: Frame = {
        view: size(),
        map,
        grid,
        tool,
        camera: memory.current ?? open(size(), map),
        selected: false,
        pointer: { x: 0, y: 0 },
        free: false,
    }
    let drag: Drag | undefined,
        space = false,
        raf = 0,
        // Só um quadro novo do vídeo está pendente, e a frente não precisa ser redesenhada.
        ground = false,
        /** Quando o quadro pendente foi pedido. */
        asked = 0,
        /** Quadros seguidos interrompidos por erro. */
        failures = 0,
        capturing = false,
        // Botão esquerdo que ainda pode terminar em clique. Até lá a câmera não anda; passou do limite uma vez, não volta a valer.
        press: { id: number; start: Point; world: Point } | undefined,
        pendingCenter: { at: Point; expires: number } | undefined
    // Gesto do dedo. `wait`: tocou e ainda não decidiu; `idle`: ignorado até soltar (depois da pinça, do menu ou de um cancelamento).
    let touch: { phase: "wait" | "tool" | "pan" | "pinch" | "idle"; id: number; start: Point; world: Point; camera: Camera } | undefined,
        timers: ReturnType<typeof setTimeout>[] = [],
        held: number | undefined,
        pen: number | undefined,
        modifiers: Modifiers = { free: false, multiple: false },
        hold: ((client: Point) => boolean) | undefined
    const damages = damageLog(),
        /** Canvas sem contexto: nada é desenhado até todos voltarem. */
        lost = new Set<HTMLCanvasElement>()
    const drawn = new Set<(ms: number) => void>(),
        rested = new Set<() => void>()
    const pointers = new Map<number, Point>(),
        abort = new AbortController(),
        signal = abort.signal
    const render = () => {
        raf = 0
        if (lost.size || !visible()) return
        memory.current = frame.camera
        const start = performance.now()
        try {
            if (ground) {
                ground = false
                return renderer.drawBack(frame)
            }
            renderer.draw(frame, damages.take(), asked)
        } catch (error) {
            // O quadro ficou pela metade e ninguém mais pode pedir outro.
            if (++failures <= RETRIES) paint()
            else if (failures === RETRIES + 1) availability(false, "draw")
            throw error
        }
        const ms = performance.now() - start
        if (failures > RETRIES) availability(true)
        failures = 0
        for (const notify of drawn) notify(ms)
        status(screenToWorld(frame.camera, frame.pointer), frame.camera.zoom)
    }
    const request = () => {
        asked = performance.now()
        raf = requestAnimationFrame(render)
    }
    /** Pede um quadro. Sem `change`, tudo é refeito. */
    const paint = (change?: Change) => {
        ground = false
        damages.add(change)
        if (!signal.aborted && !raf) request()
    }
    const paintGround = () => {
        if (signal.aborted || raf) return
        ground = true
        request()
    }
    const center = () => ({ x: frame.view.width / 2, y: frame.view.height / 2 })
    const projector = () => {
        const r = canvas.getBoundingClientRect()
        return createProjector(
            {
                rect: {
                    left: r.left,
                    top: r.top,
                    width: Math.max(1e-9, r.width),
                    height: Math.max(1e-9, r.height),
                },
                css: size(),
                resolution: { width: canvas.width, height: canvas.height },
            },
            frame.camera,
        )
    }
    const busy = () => !!drag || capturing || pointers.size > 0
    function applyPendingCenter() {
        if (!pendingCenter) return
        if (pendingCenter.expires <= Date.now()) {
            pendingCenter = undefined
            return
        }
        if (busy()) return
        frame.camera = centerCamera(frame.camera, pendingCenter.at, size())
        pendingCenter = undefined
        paint("camera")
    }
    function centerOn(p: Point, expires = Date.now() + GESTURE_TTL) {
        if (!Number.isFinite(expires) || expires <= Date.now()) return false
        if (busy()) {
            pendingCenter = { at: p, expires }
            return true
        }
        frame.camera = centerCamera(frame.camera, p, size())
        paint("camera")
        return true
    }
    const observer = new ResizeObserver(() => {
        // Uma janela minimizada mede 0×0. Preserve o último quadro até restaurar.
        if (!visible()) return
        const next = size()
        // Giro ou mudança de tamanho no meio do toque: os pontos guardados valem só para a medida anterior.
        const turned = next.width > next.height !== frame.view.width > frame.view.height
        if ((next.width !== frame.view.width || next.height !== frame.view.height) && (touch || turned)) interrupt()
        const old = center()
        frame.view = size()
        frame.camera = needsFit ? open(frame.view, map) : { ...frame.camera, ...add(frame.camera, add(center(), old, -1)) }
        needsFit = false
        applyPendingCenter()
        paint()
    })
    observer.observe(canvas)
    function point(e: MouseEvent) {
        return projector().toView({ x: e.clientX, y: e.clientY })
    }
    function zoom(value: number, p = center()) {
        frame.camera = zoomAtPoint(frame.camera, p, value)
        paint("camera")
    }
    function pinch() {
        const [a, b] = pointers.values()
        return pinchOf(a, b)
    }
    const scaled = (camera: Camera, from: ReturnType<typeof pinch>, to: ReturnType<typeof pinch>) => {
        const z = zoomAtPoint(camera, from.start, (camera.zoom * to.span) / from.span)
        return { ...z, ...add(z, add(to.start, from.start, -1)) }
    }
    const event = (e: PointerEvent, type = e.type, intent?: Intent): ToolEvent =>
        !intent && !modifiers.free && !modifiers.multiple
            ? e
            : {
                  type,
                  pointerId: e.pointerId,
                  shiftKey: e.shiftKey || modifiers.free,
                  ctrlKey: e.ctrlKey || modifiers.multiple,
                  metaKey: e.metaKey,
                  ...(intent ? { intent } : {}),
              }
    function settle() {
        timers.forEach(clearTimeout)
        timers = []
    }
    /** Encerra sem gravar e mantém a câmera que está na tela. Não é soltura: nada é confirmado. */
    function interrupt() {
        if (busy() || touch) renderer.interrupt()
        settle()
        press = undefined
        tools.interrupt()
        if (drag) frame.grid = drag.grid
        drag = undefined
        touch = undefined
        held = undefined
        capturing = false
        const ids = [...pointers.keys()]
        pointers.clear()
        for (const id of ids) if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id)
        applyPendingCenter()
        paint()
    }
    function begin(e: PointerEvent, intent: Intent) {
        if (!touch) return
        settle()
        touch.camera = frame.camera
        if (tools.dispatch(event(e, "pointerdown", intent), touch.world)) {
            touch.phase = "tool"
            capturing = true
        } else touch.phase = intent === "drag" ? "pan" : "idle"
    }
    const writing = () => pen !== undefined && pointers.has(pen)
    // Só a mesa (`move`) decide entre toque e arraste; o ajuste de grade do mapa mantém o caminho direto.
    const deferred = (e: PointerEvent) => e.pointerType === "touch" && (frame.tool === "move" || !!touch)
    function touchDown(e: PointerEvent) {
        // Com a caneta na tela, o toque novo é a palma da mão.
        if (e.pointerType !== "touch" || writing() || held !== undefined || pointers.size >= 2) return
        canvas.focus({ preventScroll: true })
        canvas.setPointerCapture(e.pointerId)
        const start = point(e)
        pointers.set(e.pointerId, start)
        frame.pointer = start
        if (pointers.size === 2) {
            settle()
            tools.pause()
            capturing = false
            touch = { ...touch!, phase: "pinch", camera: frame.camera }
            drag = { ...pinch(), camera: frame.camera, grid: frame.grid }
            return
        }
        touch = { phase: "wait", id: e.pointerId, start, world: screenToWorld(frame.camera, start), camera: frame.camera }
        const dwell = tools.dwell()
        if (dwell !== undefined) timers.push(setTimeout(() => begin(e, "drag"), dwell))
        else if (hold && tools.hold())
            timers.push(
                setTimeout(() => {
                    if (touch?.phase !== "wait" || !hold?.({ x: e.clientX, y: e.clientY })) return
                    // O dedo segue capturado até soltar: a soltura não pode acionar o menu que abriu embaixo dele.
                    settle()
                    touch.phase = "idle"
                    held = e.pointerId
                }, HOLD_MS),
            )
        paint("described")
    }
    function touchMove(e: PointerEvent) {
        if (!touch || !pointers.has(e.pointerId)) return
        const p = point(e)
        pointers.set(e.pointerId, p)
        frame.pointer = p
        if (touch.phase === "wait" && dragged(touch.start, p)) begin(e, "drag")
        if (touch.phase === "tool") {
            if (tools.active()) tools.dispatch(event(e, "pointermove", "drag"), screenToWorld(frame.camera, p))
            // Cancelada por fora (permissão, cena, Esc): o dedo não recomeça nada até soltar.
            else touch.phase = "idle"
        } else if (touch.phase === "pan") frame.camera = panCamera(touch.camera, touch.start, p)
        else if (touch.phase === "pinch" && drag?.span && pointers.size === 2)
            frame.camera = scaled(drag.camera, { start: drag.start, span: drag.span }, pinch())
        else return
        paint("described")
    }
    function touchUp(e: PointerEvent) {
        if (!touch || !pointers.has(e.pointerId)) return
        const p = point(e),
            tap = touch.phase === "wait"
        if (tap) begin(e, "tap")
        pointers.delete(e.pointerId)
        if (held === e.pointerId) held = undefined
        if (touch.phase === "tool" && tools.active())
            tools.dispatch(event(e, "pointerup", tap ? "tap" : "drag"), tap ? touch.world : screenToWorld(frame.camera, p))
        drag = undefined
        capturing = false
        if (pointers.size) touch.phase = "idle"
        else {
            settle()
            touch = undefined
        }
        applyPendingCenter()
        paint("described")
        // O clique sintético do navegador é suprimido no `touchend`. Quem fecha ao clicar fora continua recebendo um.
        if (tap) canvas.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }))
    }
    function cancel() {
        press = undefined
        if (touch) {
            // No toque só a ferramenta para; a câmera que o dedo já moveu fica onde está.
            if (!tools.cancel()) return false
            touch.phase = "idle"
            capturing = false
            return true
        }
        for (const id of pointers.keys()) if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id)
        if (tools.cancel()) {
            pointers.clear()
            capturing = false
            applyPendingCenter()
            return true
        }
        if (!drag) return false
        frame.grid = drag.grid
        frame.camera = drag.camera
        drag = undefined
        pointers.clear()
        capturing = false
        applyPendingCenter()
        paint("described")
        return true
    }
    canvas.addEventListener(
        "wheel",
        (e) => {
            e.preventDefault()
            if (!drag) zoom(frame.camera.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.025 : 0.0015)), point(e))
        },
        { signal, passive: false },
    )
    canvas.addEventListener(
        "pointerdown",
        (e) => {
            if (deferred(e) || (e.pointerType === "touch" && writing())) return touchDown(e)
            if (touch) {
                if (e.pointerType !== "pen") return
                interrupt()
            }
            if (e.button > 1 || pointers.size >= 2) return
            if (e.pointerType === "pen") pen = e.pointerId
            canvas.focus({ preventScroll: true })
            canvas.setPointerCapture(e.pointerId)
            const start = point(e)
            if (!space && e.button === 0 && !drag && !pointers.size && tools.dispatch(event(e), screenToWorld(frame.camera, start))) {
                capturing = true
                pointers.set(e.pointerId, start)
                return
            }
            press = undefined
            tools.cancel()
            frame.pointer = start
            frame.free = e.shiftKey
            pointers.set(e.pointerId, start)
            if (pointers.size === 2) {
                if (drag) frame.grid = drag.grid
                drag = { ...pinch(), camera: frame.camera, grid: frame.grid }
                return
            }
            const pan = space || e.button === 1 || frame.tool === "move",
                p = screenToWorld(frame.camera, start)
            if (!space && e.button === 0 && frame.tool === "move" && tools.clicks()) press = { id: e.pointerId, start, world: p }
            const handle =
                !pan && frame.tool === "align" && frame.grid.enabled ? hitTest(handles(frame.grid, map, frame.camera), start) : undefined
            if (!pan && frame.tool === "select") frame.selected = p.x >= 0 && p.y >= 0 && p.x <= map.width && p.y <= map.height
            if (pan || handle || frame.tool === "align" || (e.pointerType === "touch" && frame.tool !== "snap"))
                drag = { start, handle, camera: frame.camera, grid: frame.grid }
            paint("described")
        },
        { signal },
    )
    canvas.addEventListener(
        "pointermove",
        (e) => {
            if (deferred(e)) return touchMove(e)
            const p = point(e)
            if (press?.id === e.pointerId && Math.hypot(p.x - press.start.x, p.y - press.start.y) > CLICK_SLOP) press = undefined
            if (tools.dispatch(event(e), screenToWorld(frame.camera, p))) {
                if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p)
                return
            }
            frame.pointer = p
            frame.free = e.shiftKey
            if (!drag && frame.tool !== "snap") {
                status(screenToWorld(frame.camera, p), frame.camera.zoom)
                return
            }
            if (pointers.has(e.pointerId)) {
                pointers.set(e.pointerId, p)
                if (drag) {
                    const { camera, start, handle, span } = drag
                    if (span && pointers.size === 2) {
                        frame.camera = scaled(camera, { start, span }, pinch())
                    } else if (handle) {
                        const factor = e.ctrlKey || e.metaKey ? 0.1 : 1
                        frame.grid = calibrateFromAnchors(
                            drag.grid,
                            handle,
                            { x: (p.x - start.x) * factor, y: (p.y - start.y) * factor },
                            camera,
                        )
                    } else if (press?.id !== e.pointerId) frame.camera = panCamera(camera, start, p)
                }
            }
            paint("described")
        },
        { signal },
    )
    canvas.addEventListener(
        "pointerup",
        (e) => {
            if (pen === e.pointerId) pen = undefined
            if (deferred(e)) return touchUp(e)
            // Só solta quem começou: a palma ignorada no contato não confirma o ajuste que a caneta ainda faz.
            if (!pointers.has(e.pointerId)) return
            pointers.delete(e.pointerId)
            if (tools.dispatch(event(e), screenToWorld(frame.camera, point(e)))) {
                pointers.delete(e.pointerId)
                capturing = false
                applyPendingCenter()
                return
            }
            if (drag?.handle) commit(frame.grid)
            const p = point(e),
                clicked =
                    press?.id === e.pointerId && Math.hypot(p.x - press.start.x, p.y - press.start.y) <= CLICK_SLOP ? press : undefined
            press = undefined
            drag = undefined
            capturing = false
            applyPendingCenter()
            paint("described")
            if (clicked) tools.click(clicked.world, event(e))
        },
        { signal },
    )
    canvas.addEventListener(
        "pointercancel",
        (e) => {
            if (pen === e.pointerId) pen = undefined
            if (e.pointerType === "touch") {
                if (pointers.has(e.pointerId)) interrupt()
                return
            }
            cancel()
            pointers.clear()
            capturing = false
        },
        { signal },
    )
    // Sem o clique de compatibilidade, o que abriu embaixo do dedo não é acionado pela mesma soltura.
    canvas.addEventListener(
        "touchend",
        (e) => {
            if (frame.tool === "move" && e.cancelable) e.preventDefault()
        },
        { signal, passive: false },
    )
    // O navegador abre o próprio menu no toque longo; aqui quem decide é a espera do gesto.
    canvas.addEventListener(
        "contextmenu",
        (e) => {
            if (!touch && (e as PointerEvent).pointerType !== "touch") return
            e.preventDefault()
            e.stopImmediatePropagation()
        },
        { signal },
    )
    function key(e: KeyboardEvent) {
        if (e.type === "keydown" && document.activeElement !== canvas) return
        if (
            e.type === "keydown" &&
            !e.isComposing &&
            !e.defaultPrevented &&
            e.code !== "Space" &&
            (e.key === "Escape" ? cancel() || tools.key(e) : tools.key(e))
        )
            e.preventDefault()
        if (e.key === "Shift") {
            frame.free = e.type === "keydown"
            paint("described")
        }
        if (e.code === "Space") {
            if (document.activeElement === canvas) e.preventDefault()
            space = e.type === "keydown"
        }
    }
    canvas.addEventListener(
        "lostpointercapture",
        (e) => {
            if (!pointers.has(e.pointerId)) return
            if (e.pointerType === "touch") interrupt()
            else cancel()
        },
        { signal },
    )
    canvas.addEventListener("keydown", key, { signal })
    canvas.addEventListener(
        "blur",
        () => {
            space = frame.free = false
            // O menu do toque longo leva o foco com o dedo ainda na tela: a captura precisa durar até soltar.
            if (touch) return
            cancel()
            pointers.clear()
        },
        { signal },
    )
    window.addEventListener("keyup", key, { signal })
    window.addEventListener(
        "blur",
        () => {
            space = frame.free = false
            if (touch) return interrupt()
            cancel()
            pointers.clear()
            paint()
        },
        { signal },
    )
    const suspend = () => {
        if (document.hidden || touch) interrupt()
    }
    document.addEventListener("visibilitychange", suspend, { signal })
    window.addEventListener("pagehide", interrupt, { signal })
    for (const target of options?.back ? [canvas, options.back] : [canvas]) {
        target.addEventListener(
            "contextlost",
            () => {
                // Ao contrário do WebGL, no Canvas 2D cancelar este evento impede o navegador de restaurar o contexto.
                lost.add(target)
                canvas.setAttribute("aria-label", "Renderização interrompida")
                canvas.style.opacity = ".3"
                availability(false)
            },
            { signal },
        )
        target.addEventListener(
            "contextrestored",
            () => {
                lost.delete(target)
                renderer.reset()
                if (lost.size) return
                failures = 0
                canvas.style.opacity = ""
                canvas.setAttribute("aria-label", "Mapa")
                availability(true)
                paint()
            },
            { signal },
        )
    }
    window.addEventListener("resize", () => paint(), { signal })
    paint()
    return {
        register(...args: Parameters<Renderer["register"]>) {
            const remove = renderer.register(...args)
            paint()
            return () => {
                remove()
                paint()
            }
        },
        /** Pede um quadro. Sem `change`, tudo é refeito; com ele, só o que mudou, quando a mesa aproveita o quadro anterior. */
        invalidate: paint,
        /** Troca o que é desenhado como mapa (vídeo ou imagem estática) sem mexer em câmera, grade ou gesto. */
        show(next: MapSource) {
            source = next
            renderer.load(next)
            paint()
        },
        /** Quadro novo do vídeo: redesenha só o mapa e a luz. */
        refresh: paintGround,
        source: () => source,
        still: () => image,
        focus: () => canvas.focus({ preventScroll: true }),
        registerTool: tools.register,
        addTool: tools.add,
        camera: () => ({ ...frame.camera }),
        toWorld: (p: Point) => screenToWorld(frame.camera, p),
        toScreen: (p: Point) => worldToScreen(frame.camera, p),
        toWorldClient: (clientX: number, clientY: number) => projector().toWorld({ x: clientX, y: clientY }),
        project: (client: Point) => {
            const p = projector()
            return {
                view: p.toView(client),
                internal: p.toInternal(client),
                world: p.toWorld(client),
            }
        },
        element: () => canvas,
        track: options?.track,
        focused: () => document.activeElement === canvas,
        centerOn,
        discardFocus: () => {
            pendingCenter = undefined
        },
        zoom: (factor: number) => zoom(factor ? frame.camera.zoom * factor : 1),
        fit() {
            frame.camera = fitToViewport(size(), map)
            paint("camera")
        },
        cancel,
        /** Encerra o gesto e os rascunhos do toque sem gravar, mantendo a câmera. */
        interrupt,
        /** Encerra só o gesto e os rascunhos das ferramentas. O dedo que abriu o menu continua capturado. */
        discard: tools.interrupt,
        /** Botões Livre e Múltipla, para quem não tem Shift nem Ctrl. */
        modifiers(value: Modifiers) {
            modifiers = value
        },
        /** Toque longo. Devolva `false` para o dedo seguir como toque ou arraste. */
        onHold(callback: (client: Point) => boolean) {
            hold = callback
            return () => {
                if (hold === callback) hold = undefined
            }
        },
        /** Tempo de cada quadro completo, em ms. O fundo em vídeo, desenhado sozinho, não entra. */
        onDraw(callback: (ms: number) => void) {
            drawn.add(callback)
            return () => void drawn.delete(callback)
        },
        /**
         * Falta memória e o mapa está fora da tela: esvazia os Canvas. Câmera, grade e camadas ficam, e o `ResizeObserver` redesenha na
         * volta. `false`: ainda está visível, e nada muda.
         */
        rest() {
            if (visible()) return false
            renderer.rest()
            for (const release of rested) release()
            return true
        },
        /** O que a camada guarda e consegue refazer no próximo desenho. */
        onRest(release: () => void) {
            rested.add(release)
            return () => void rested.delete(release)
        },
        /** Limite de pixels por pixel de CSS do desenho. Câmera, acerto e encaixe não mudam. */
        density(limit?: number) {
            frame.density = limit
            paint()
        },
        update(g: Grid, t: Tool) {
            cancel()
            frame.grid = g
            frame.tool = t
            paint()
        },
        destroy() {
            settle()
            tools.clear()
            abort.abort()
            observer.disconnect()
            cancelAnimationFrame(raf)
            renderer.destroy()
        },
    }
}
