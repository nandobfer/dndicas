export type Point = { x: number; y: number }
/** Prende o trecho da ficha que está no ponto. Quem recebe amplia e o leva até o novo ponto. */
export type Grab = (at: Point) => (scale: number, to: Point) => void

/** Um passo da roda do mouse vale bem mais que um do touchpad: o limite evita saltos. */
const WHEEL_LIMIT = 20
const WHEEL_SPEED = 0.01
const LINE = 16

type SafariGesture = UIEvent & { scale: number; clientX: number; clientY: number }

/**
 * Pinça na tela e no touchpad (Ctrl + roda) sobre a ficha. O navegador não pode ampliar a página junto, por isso os ouvintes são nativos:
 * os do React são passivos na roda e no toque.
 */
export function bindSheetGestures(frame: HTMLElement, scroller: HTMLElement, current: () => number, grab: Grab, signal: AbortSignal) {
    const over = (target: EventTarget | null) => target instanceof Node && scroller.contains(target)
    const active = { signal, passive: false }

    frame.addEventListener(
        "wheel",
        (event) => {
            if (!event.ctrlKey && !event.metaKey) return
            event.preventDefault()
            if (!over(event.target)) return
            const delta = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * LINE
            const point = { x: event.clientX, y: event.clientY }
            grab(point)(current() * Math.exp(-Math.min(Math.max(delta, -WHEEL_LIMIT), WHEEL_LIMIT) * WHEEL_SPEED), point)
        },
        active,
    )

    let pinch: { distance: number; from: number; zoom: ReturnType<Grab> } | undefined
    const touch = (event: TouchEvent) => {
        const [a, b, more] = Array.from(event.touches).filter(({ target }) => over(target))
        if (!a || !b || more) {
            pinch = undefined
            return
        }
        // Dois dedos são só zoom: não rolam o mapa, não ampliam a página e não viram toque em um botão da ficha.
        if (event.cancelable) event.preventDefault()
        const point = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
        const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1
        if (!pinch) pinch = { distance, from: current(), zoom: grab(point) }
        else pinch.zoom((pinch.from * distance) / pinch.distance, point)
    }
    for (const name of ["touchstart", "touchmove", "touchend", "touchcancel"] as const) scroller.addEventListener(name, touch, active)

    // O Safari avisa a pinça do touchpad por eventos próprios. No iPhone eles vêm junto com os de toque, que já cuidaram dela.
    let trackpad: { from: number; zoom: ReturnType<Grab> } | undefined
    const gesture = (event: Event) => {
        event.preventDefault()
        const { scale, clientX, clientY } = event as SafariGesture
        const point = { x: clientX, y: clientY }
        if (event.type === "gesturestart") trackpad = pinch ? undefined : { from: current(), zoom: grab(point) }
        else if (!pinch) trackpad?.zoom(trackpad.from * scale, point)
    }
    for (const name of ["gesturestart", "gesturechange"]) scroller.addEventListener(name, gesture, active)
}
