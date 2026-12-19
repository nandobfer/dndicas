/** @vitest-environment happy-dom */
import { it, expect } from "vitest"
import { centerCamera, worldToScreen } from "@/features/campaigns/maps/geometry"
it.each([0.75, 1, 1.5])("foco pontual preserva zoom %s e o editor", (zoom) => {
    const el = document.createElement("textarea")
    document.body.append(el)
    el.focus()
    const p = { x: 123, y: 44 },
        camera = centerCamera({ x: -40, y: 30, zoom }, p, {
            width: 980,
            height: 720,
        })
    expect(camera.zoom).toBe(zoom)
    expect(worldToScreen(camera, p)).toEqual({ x: 490, y: 360 })
    expect(document.activeElement).toBe(el)
    el.remove()
})
