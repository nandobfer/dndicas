/** @vitest-environment happy-dom */
import { act, fireEvent, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import { useTableToolCanvas, useTableTools } from "@/features/campaigns/hooks/useTableTools"
import type { Description } from "@/features/campaigns/maps/invalidation"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"

const grid = { ...initialGrid, enabled: false }
beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

it("a câmera anda com o ponteiro parado: o marcador continua debaixo dele", () => {
    const canvas = document.createElement("canvas"),
        layers = new Map<string, (frame: Frame) => Description>()
    let camera = { x: 0, y: 0, zoom: 1 }
    const control = {
        element: () => canvas,
        camera: () => camera,
        // O Canvas começa em (20, 10) na página.
        toWorldClient: (x: number, y: number) => ({ x: (x - 20 - camera.x) / camera.zoom, y: (y - 10 - camera.y) / camera.zoom }),
        register: (slot: string, _: unknown, describe: (frame: Frame) => Description) => (layers.set(slot, describe), () => {}),
        addTool: () => () => {},
        invalidate: vi.fn(),
        cancel: vi.fn(),
    } as unknown as Control
    const props = {
        control,
        campaign: { me: { id: "eu", primaryColor: "#fff" }, members: [] },
        map: { id: "m", width: 500, height: 500, grid },
        publication: null,
        draft: false,
        paused: false,
        drawings: { items: [], commit: vi.fn(), unavailable: false },
        realtime: { frames: [], local: undefined, localFocus: undefined, begin: vi.fn(), update: vi.fn(), end: vi.fn() },
        onOpenEditor: vi.fn(),
    }
    renderHook(() => useTableToolCanvas({ ...props, tools: useTableTools(true, "#ffffff", "measure") } as never))
    const marker = () => layers.get("tools")!({ camera, grid } as unknown as Frame).traces?.find(({ id }) => id === "marker")?.parts.slice(0, 2)
    expect(marker()).toBeUndefined()
    act(() => void fireEvent.pointerMove(canvas, { clientX: 120, clientY: 60 }))
    expect(marker()).toEqual([100, 50])
    camera = { x: -40, y: 10, zoom: 1 }
    expect(marker()).toEqual([140, 40])
    camera = { x: 0, y: 0, zoom: 2 }
    expect(marker()).toEqual([50, 25])
    act(() => void fireEvent.pointerLeave(canvas))
    expect(marker()).toBeUndefined()
})
