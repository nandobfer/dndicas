/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { CharacterSheetClientProvider } from "@/features/character-sheets/api/character-sheet-client-config"
import { useSheetAutoSave } from "@/features/character-sheets/hooks/use-sheet-auto-save"
import type { CharacterSheet } from "@/features/character-sheets/types/character-sheet.types"
import { campaignSheetClient } from "@/features/campaigns/api/campaign-sheet-client"
import type { Campaign } from "@/features/campaigns/types"
import { CombatantStateEditor } from "@/features/campaigns/components/combat/CombatantStateEditor"
it("reconcilia o limite confirmado sem perder uma edição mais nova ou outro campo", async () => {
    const sheet = { _id: "x", slug: "ana", name: "Ana", hpCurrent: 15, hpMax: 25 } as CharacterSheet
    const client = new QueryClient()
    const pending = Promise.withResolvers<Response>()
    const config = { apiBase: "/test", draft: vi.fn(), transport: vi.fn(async () => (await pending.promise).clone()) }
    const { result, rerender } = renderHook((value) => useSheetAutoSave(value), {
        initialProps: sheet,
        wrapper: ({ children }) => (
            <QueryClientProvider client={client}>
                <CharacterSheetClientProvider config={config}>{children}</CharacterSheetClientProvider>
            </QueryClientProvider>
        ),
    })
    act(() => result.current.patchField("hpCurrent", 30))
    await waitFor(() => expect(config.transport).toHaveBeenCalled())
    act(() => result.current.setFieldLocally("name", "Bia"))
    await act(async () => pending.resolve(Response.json({ ...sheet, hpCurrent: 25 })))
    await waitFor(() => expect(result.current.getValues("hpCurrent")).toBe(25))
    rerender({ ...sheet, hpCurrent: 17 })
    expect(result.current.getValues("hpCurrent")).toBe(17)
    expect(result.current.getValues("name")).toBe("Bia")
    act(() => {
        result.current.patchField("hpCurrent", 30)
        result.current.setFieldLocally("hpCurrent", 9)
    })
    await waitFor(() => expect(config.transport).toHaveBeenCalledTimes(2))
    expect(result.current.getValues("hpCurrent")).toBe(9)
})
it("mantém a fila da ficha ocupada até o ACK e informa uma recusa", async () => {
    const ack = Promise.withResolvers<number>()
    const apply = vi.fn().mockReturnValueOnce(ack.promise).mockResolvedValueOnce(undefined)
    const report = vi.fn()
    const editor = campaignSheetClient({ id: "c", me: { userId: "p" } } as Campaign, "x", 1, report, vi.fn(), apply)
    const damage = editor.config.adjustHp!("damage", 7)
    expect(editor.busy()).toBe(true)
    ack.resolve(2)
    await damage
    await expect(editor.config.adjustHp!("heal", 5)).rejects.toThrow(/não confirmado/)
    expect(apply).toHaveBeenLastCalledWith({ action: "heal", amount: 5 }, 2)
    expect(report).toHaveBeenCalledWith(expect.stringMatching(/não confirmado/))
})
it("envia dano relativo e concentração sem alterar a ficha local", () => {
    const apply = vi.fn()
    render(
        <CombatantStateEditor
            row={{
                id: "a",
                name: "Ana",
                kind: "character",
                public: true,
                edit: true,
                tokens: [],
                active: false,
                conditions: [],
                focus: false,
                hp: { max: 25, current: 15, temp: 3 },
            }}
            apply={apply}
        />,
    )
    fireEvent.change(screen.getByLabelText("Quantidade de PV"), { target: { value: "7" } })
    fireEvent.click(screen.getByText("Dano"))
    expect(apply).toHaveBeenCalledWith({ action: "damage", amount: 7 })
    fireEvent.click(screen.getByText("Iniciar concentração"))
    expect(apply).toHaveBeenCalledWith({ action: "focus", spell: "" })
})
