import { acquireWarmDiceBox, getSharedDiceBox, releaseSharedDiceBox, type SharedDiceBox } from "../dice-box-loader"
import { adapter, type Runtime } from "./adapters"
import { resolveDiceAppearance } from "./dice-appearance"
import { pose, interpolate, type Model, type Transform } from "./preview-animation"
import type { Target } from "./preview-layout"

type PreviewBox = Runtime & {
    scene: { add(m: Model): void; remove(m: Model): void }
    DiceFactory: { create(type: string): Model; applyColorSet(theme: object): void }
}
type Item = { mesh: Model; current: Transform; from: Transform; to: Transform; exit: boolean }

// Os modelos ficam apenas na cena gráfica. Nunca entram em diceList ou no mundo físico.
export function mountPreview(host: HTMLElement, status: (state: "ready" | "failed") => void, held?: (bytes: number) => void) {
    let lease: SharedDiceBox | undefined, box: PreviewBox | undefined, visual: ReturnType<typeof adapter> | undefined
    let frame = 0,
        disposed = false,
        discard = false,
        color = "",
        targets: Target[] = [],
        reduced = false
    const items = new Map<string, Item>()
    function remove(key: string, item: Item) {
        items.delete(key)
        box?.scene.remove(item.mesh)
        item.mesh.material.forEach((m) => m.dispose())
    }
    function dispose(invalid = false) {
        // Vale também para o motor que ainda vai chegar.
        discard ||= invalid
        if (disposed) return
        disposed = true
        cancelAnimationFrame(frame)
        clearTimeout(timeout)
        host.removeEventListener("webglcontextlost", fail, true)
        try {
            items.forEach((v, k) => remove(k, v))
            if (!invalid) visual?.clear()
        } catch {
            invalid = true
        } finally {
            if (lease) releaseSharedDiceBox(lease, invalid)
            held?.(0)
        }
    }
    function fail() {
        if (!disposed) {
            dispose(true)
            status("failed")
        }
    }
    const timeout = window.setTimeout(fail, 7500)
    host.addEventListener("webglcontextlost", fail, true)
    function render() {
        const b = box
        if (!b || disposed) return
        cancelAnimationFrame(frame)
        const w = host.clientWidth,
            h = host.clientHeight
        if (!w || !h) return
        visual?.resize(w, h)
        held?.(4 * w * h)
        const theme = resolveDiceAppearance(color)
        b.DiceFactory.applyColorSet({ ...theme, texture: { name: "none", material: "glass" } })
        for (const item of items.values()) {
            item.exit = true
            item.from = item.current
            item.to = { ...item.current, size: 0, angle: 0.35 }
        }
        for (const target of targets) {
            let item = items.get(target.key)
            if (!item) {
                const mesh = b.DiceFactory.create(target.type)
                const start = { ...target, size: 0, angle: -0.65, y: target.y + 18 }
                item = { mesh, current: { ...start, angle: 0 }, from: start, to: target, exit: false }
                items.set(target.key, item)
                pose(mesh, target.type)
                b.scene.add(mesh)
            }
            item.exit = false
            item.to = target
        }
        const start = performance.now()
        function tick() {
            try {
                if (!b || disposed) return
                let animating = false
                for (const [key, item] of items) {
                    const t = reduced ? 1 : Math.min(1, (performance.now() - start) / (item.exit ? 180 : 260))
                    if (item.exit && t === 1) {
                        remove(key, item)
                        continue
                    }
                    const next = interpolate(item.from, item.to, t),
                        mesh = item.mesh
                    mesh.position?.set?.(2 * next.x - w, h - 2 * next.y, 0)
                    mesh.scale?.setScalar(next.size / mesh.geometry.boundingSphere.radius)
                    mesh.rotateOnWorldAxis({ x: 0, y: 0, z: 1 }, next.angle - item.current.angle)
                    item.current = next
                    animating ||= t < 1
                }
                b.renderer?.render(b.scene, b.camera)
                if (animating) frame = requestAnimationFrame(tick)
            } catch {
                fail()
            }
        }
        if (reduced) tick()
        else frame = requestAnimationFrame(tick)
    }
    async function acquire() {
        // A prévia retorna ao pool ao limpar. Repor a reserva em cada clique
        // descartaria o motor aquecido e baixaria o pacote de sons novamente.
        const next = acquireWarmDiceBox(false) ?? (await getSharedDiceBox(false))
        if (disposed) return releaseSharedDiceBox(next, discard)
        clearTimeout(timeout)
        lease = next
        box = next.box as PreviewBox
        Object.assign(next.container.style, { inset: "0", width: "100%", height: "100%", zIndex: "0" })
        host.append(next.container)
        visual = adapter("lambersond", box)
        if (color) render()
        if (!disposed) status("ready")
    }
    void acquire().catch(fail)
    return {
        /** `invalid`: descarta o motor em vez de devolvê-lo ao pool. */
        dispose,
        update(next: Target[], primary: string, instant: boolean) {
            if (disposed) return
            try {
                if (primary !== color) items.forEach((v, k) => remove(k, v))
                targets = next
                color = primary
                reduced = instant
                render()
            } catch {
                fail()
            }
        },
    }
}
