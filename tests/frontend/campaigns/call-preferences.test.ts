/** @vitest-environment happy-dom */
import { afterEach, expect, it } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { defaults, resetLayout, usePreferences } from "@/features/campaigns/call/preferences"

const key = "call:c:u:m"
const read = (saved?: unknown) => {
    if (saved !== undefined) localStorage.setItem(key, typeof saved === "string" ? saved : JSON.stringify(saved))
    return renderHook(() => usePreferences(key))
}
afterEach(() => localStorage.clear())
const kept = { volume: { p: 30 }, order: ["p", "m"], small: { p: true }, hidden: true }

it("o formato antigo perde só as posições separadas", () => {
    const { result } = read({ ...kept, positions: { p: { x: 900, y: 10 }, m: { x: 0, y: 400 } } })
    expect(result.current.prefs).toEqual({ ...kept, panel: defaults.panel })
    expect(localStorage.getItem(key)).not.toContain("positions")
})
it.each([
    ["painel inválido", { panel: { x: "1", orientation: "diagonal" } }],
    ["painel de outra versão", { panel: 7 }],
])("%s não apaga volumes, ordem nem recolhidos", (_, broken) => {
    expect(read({ ...kept, ...broken }).result.current.prefs).toEqual({ ...kept, panel: defaults.panel })
})
it("um campo inválido não derruba os outros", () => {
    const panel = { ...defaults.panel, orientation: "horizontal" as const, tile: 220 }
    expect(read({ ...kept, order: "p", small: null, panel }).result.current.prefs).toEqual({ ...kept, order: [], small: {}, panel })
})
it.each([undefined, "{", "null"])("sem preferência legível (%s), vale o padrão", (saved) => {
    expect(read(saved).result.current.prefs).toEqual(defaults)
})
it("guarda e restaura posição, tamanho, orientação e ordem", () => {
    const panel = { x: 40, y: 80, dockY: "bottom" as const, orientation: "horizontal" as const, tile: 210, collapsed: true }
    const first = read()
    act(() => first.result.current.set((prefs) => ({ ...prefs, order: ["b", "a"], panel })))
    first.unmount()
    expect(read().result.current.prefs).toEqual({ ...defaults, order: ["b", "a"], panel })
})
it("reorganizar volta ao padrão, à vista, e mantém os volumes", () => {
    expect(resetLayout({ ...kept, panel: { ...defaults.panel, orientation: "horizontal", tile: 300, collapsed: true } })).toEqual({ ...defaults, volume: { p: 30 } })
})
