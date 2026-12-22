/** @vitest-environment happy-dom */
import { createRef } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import { MapViewport } from "@/features/campaigns/components/maps/MapViewport"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Preview } from "@/features/campaigns/scenes/schema"
vi.mock("@/features/campaigns/maps/interaction", () => ({ attachMap: () => ({ update: vi.fn(), destroy: vi.fn() }) }))
beforeEach(() => {
    vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined)
})
afterEach(() => vi.restoreAllMocks())
it.each([
    ["move", null],
    ["select", null],
    ["align", /Laranja: origem/],
    ["snap", /Segure Shift/],
] as const)("mostra dica no mapa só quando ela é própria da ferramenta: %s", async (tool, hint) => {
    const ready = vi.fn()
    render(
        <MapViewport
            map={{ width: 10, height: 10, image: "/mapa", grid: initialGrid } as unknown as Preview}
            tool={tool}
            grid={initialGrid}
            change={vi.fn()}
            control={{ current: null }}
            camera={{ current: null }}
            zoom={createRef()}
            coords={createRef()}
            ready={ready}
        />,
    )
    await waitFor(() => expect(ready).toHaveBeenCalledWith(true))
    expect(screen.queryByText(/Roda: zoom|Espaço \+ arrastar/)).toBeNull()
    if (hint) expect(await screen.findByText(hint)).toBeTruthy()
    else expect(screen.queryByText(/Laranja|Shift/)).toBeNull()
})
