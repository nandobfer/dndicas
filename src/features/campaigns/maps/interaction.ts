import {
    add,
    calibrateFromAnchors,
    centerCamera,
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
import { createRenderer, type Frame, type Tool, type Renderer } from "./renderer"
import type { Dimensions, Grid } from "./schema"
import { toolScope } from "../table/extensions"
import { GESTURE_TTL } from "../table/gestures"
type Drag = {
    start: Point
    camera: Camera
    grid: Grid
    handle?: Handle
    span?: number
}
export function attachMap(
    canvas: HTMLCanvasElement,
    map: Dimensions,
    image: HTMLImageElement,
    grid: Grid,
    tool: Tool,
    memory: { current: Camera | null },
    commit: (g: Grid) => void,
    status: (p: Point, zoom: number) => void,
    availability: (ready: boolean) => void,
) {
    const renderer = createRenderer(canvas)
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
        camera: memory.current ?? fitToViewport(size(), map),
        selected: false,
        pointer: { x: 0, y: 0 },
        free: false,
    }
    let drag: Drag | undefined,
        space = false,
        raf = 0,
        lost = false,
        capturing = false,
        pendingCenter: { at: Point; expires: number } | undefined
    const pointers = new Map<number, Point>(),
        abort = new AbortController(),
        signal = abort.signal
    const render = () => {
        raf = 0
        if (lost || !visible()) return
        memory.current = frame.camera
        renderer.draw(frame)
        status(screenToWorld(frame.camera, frame.pointer), frame.camera.zoom)
    }
    const paint = () => {
        if (!signal.aborted && !raf) raf = requestAnimationFrame(render)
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
        paint()
    }
    function centerOn(p: Point, expires = Date.now() + GESTURE_TTL) {
        if (!Number.isFinite(expires) || expires <= Date.now()) return false
        if (busy()) {
            pendingCenter = { at: p, expires }
            return true
        }
        frame.camera = centerCamera(frame.camera, p, size())
        paint()
        return true
    }
    const observer = new ResizeObserver(() => {
        // Uma janela minimizada mede 0×0. Preserve o último quadro até restaurar.
        if (!visible()) return
        const old = center()
        frame.view = size()
        frame.camera = needsFit ? fitToViewport(frame.view, map) : { ...frame.camera, ...add(frame.camera, add(center(), old, -1)) }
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
        paint()
    }
    function pinch() {
        const [a, b] = pointers.values()
        return {
            start: add(a, add(b, a, -1), 0.5),
            span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        }
    }
    function cancel() {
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
        paint()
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
            if (e.button > 1 || pointers.size >= 2) return
            canvas.focus({ preventScroll: true })
            canvas.setPointerCapture(e.pointerId)
            const start = point(e)
            if (!space && e.button === 0 && !drag && !pointers.size && tools.dispatch(e, screenToWorld(frame.camera, start))) {
                capturing = true
                pointers.set(e.pointerId, start)
                return
            }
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
            const handle =
                !pan && frame.tool === "align" && frame.grid.enabled ? hitTest(handles(frame.grid, map, frame.camera), start) : undefined
            if (!pan && frame.tool === "select") frame.selected = p.x >= 0 && p.y >= 0 && p.x <= map.width && p.y <= map.height
            if (pan || handle || frame.tool === "align" || (e.pointerType === "touch" && frame.tool !== "snap"))
                drag = { start, handle, camera: frame.camera, grid: frame.grid }
            paint()
        },
        { signal },
    )
    canvas.addEventListener(
        "pointermove",
        (e) => {
            const p = point(e)
            if (tools.dispatch(e, screenToWorld(frame.camera, p))) {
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
                        const pair = pinch(),
                            z = zoomAtPoint(camera, start, (camera.zoom * pair.span) / span)
                        frame.camera = { ...z, ...add(z, add(pair.start, start, -1)) }
                    } else if (handle) {
                        const factor = e.ctrlKey || e.metaKey ? 0.1 : 1
                        frame.grid = calibrateFromAnchors(
                            drag.grid,
                            handle,
                            { x: (p.x - start.x) * factor, y: (p.y - start.y) * factor },
                            camera,
                        )
                    } else frame.camera = { ...camera, ...add(camera, add(p, start, -1)) }
                }
            }
            paint()
        },
        { signal },
    )
    canvas.addEventListener(
        "pointerup",
        (e) => {
            pointers.delete(e.pointerId)
            if (tools.dispatch(e, screenToWorld(frame.camera, point(e)))) {
                pointers.delete(e.pointerId)
                capturing = false
                applyPendingCenter()
                return
            }
            if (drag?.handle) commit(frame.grid)
            drag = undefined
            capturing = false
            applyPendingCenter()
            paint()
        },
        { signal },
    )
    canvas.addEventListener(
        "pointercancel",
        () => {
            cancel()
            pointers.clear()
            capturing = false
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
            paint()
        }
        if (e.code === "Space") {
            if (document.activeElement === canvas) e.preventDefault()
            space = e.type === "keydown"
        }
    }
    canvas.addEventListener(
        "lostpointercapture",
        (e) => {
            if (pointers.has(e.pointerId)) cancel()
        },
        { signal },
    )
    canvas.addEventListener("keydown", key, { signal })
    canvas.addEventListener(
        "blur",
        () => {
            space = frame.free = false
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
            cancel()
            pointers.clear()
            paint()
        },
        { signal },
    )
    canvas.addEventListener(
        "contextlost",
        (e) => {
            e.preventDefault()
            lost = true
            canvas.setAttribute("aria-label", "Renderização interrompida")
            canvas.style.opacity = ".3"
            availability(false)
        },
        { signal },
    )
    canvas.addEventListener(
        "contextrestored",
        () => {
            lost = false
            canvas.style.opacity = ""
            canvas.setAttribute("aria-label", "Mapa")
            availability(true)
            paint()
        },
        { signal },
    )
    window.addEventListener("resize", paint, { signal })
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
        invalidate: paint,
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
        focused: () => document.activeElement === canvas,
        centerOn,
        discardFocus: () => {
            pendingCenter = undefined
        },
        zoom: (factor: number) => zoom(factor ? frame.camera.zoom * factor : 1),
        fit() {
            frame.camera = fitToViewport(size(), map)
            paint()
        },
        cancel,
        update(g: Grid, t: Tool) {
            cancel()
            frame.grid = g
            frame.tool = t
            paint()
        },
        destroy() {
            tools.clear()
            abort.abort()
            observer.disconnect()
            cancelAnimationFrame(raf)
            renderer.destroy()
        },
    }
}
