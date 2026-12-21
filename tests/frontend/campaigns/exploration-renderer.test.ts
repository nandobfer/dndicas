/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { region } from "@/features/campaigns/exploration/renderer"
vi.mock("@/lib/api", () => ({ api: {} }))
it("limita os fragmentos à câmera e aumenta o detalhe ao aproximar", () => {
    const parts = { "0:0": 1, "4096:0": 1 },
        view = { width: 400, height: 300 }
    expect(region({ view, camera: { x: 0, y: 0, zoom: 0.2 } }, parts)).toEqual({ keys: ["0:0"], scale: 4 })
    expect(region({ view, camera: { x: -4096, y: 0, zoom: 1 } }, parts)).toEqual({ keys: ["4096:0"], scale: 1 })
})
