/** @vitest-environment happy-dom */
import type { ComponentProps } from "react"
import { beforeEach, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { CombatPanel } from "@/features/campaigns/components/combat/CombatPanel"
import type { Campaign } from "@/features/campaigns/types"
import type { ActorView, Snapshot } from "@/features/campaigns/combat/schema"

const send = vi.fn(),
    open = vi.fn(),
    roll = vi.fn()
const ana: ActorView = {
    kind: "character",
    id: "a",
    key: "a",
    name: "Ana",
    active: true,
    initiative: 0,
    public: true,
    edit: true,
    tokens: [],
    hp: { max: 10, current: 7, temp: 3 },
    conditions: ["prone"],
    focus: true,
}
const bia: ActorView = { ...ana, id: "b", key: "b", name: "Bia", active: false, initiative: null, conditions: [], focus: false, hp: undefined }
const caio: ActorView = { ...bia, id: "c", key: "c", name: "Caio", initiative: undefined }
const view = (extra: Partial<Snapshot> = {}): Snapshot => ({
    round: 1,
    status: "running",
    revision: 3,
    encounter: "a",
    sequence: 10,
    actors: [ana, bia, caio],
    ...extra,
})
const panel = (role: string, props: Partial<ComponentProps<typeof CombatPanel>> = {}) => (
    <CombatPanel
        campaign={{ me: { role }, members: [] } as unknown as Campaign}
        view={view()}
        sheets={false}
        open={open}
        roll={roll}
        disabled={false}
        prepare={vi.fn()}
        send={send}
        {...props}
    />
)
const card = (name: string) => screen.getByRole("button", { name }).closest("article")!
const button = (name: string) => screen.getByRole("button", { name })
async function menu(name: string) {
    fireEvent.keyDown(button(`Ações de ${name}`), { key: "Enter" })
    return within(await screen.findByRole("menu"))
}
beforeEach(() => {
    send.mockReset()
    open.mockReset()
    roll.mockReset()
})

it("acompanha a vez e mostra navegação só para o mestre", async () => {
    const { rerender } = render(panel("player"))
    expect(card("Ana")).toHaveAttribute("aria-current", "step")
    expect(screen.getByRole("status").textContent).toBe("Vez de Ana")
    expect(screen.getByText("7/10 PV")).toBeVisible()
    for (const command of ["Próximo turno", "Encerrar combate", "Subir Ana"]) expect(screen.queryByRole("button", { name: command })).toBeNull()
    fireEvent.click(button("Ana"))
    expect(open).toHaveBeenCalledWith(ana)
    const actions = await menu("Ana")
    expect(actions.getAllByRole("menuitem").map((item) => item.textContent?.trim())).toEqual(["Abrir ficha", "Rolar iniciativa"])
    fireEvent.click(actions.getByRole("menuitem", { name: "Abrir ficha" }))
    expect(open).toHaveBeenCalledTimes(2)
    rerender(panel("owner", { rollsDisabled: true }))
    expect(button("Rolar iniciativa")).toBeDisabled()
    expect(button("Rolar pendentes")).toBeDisabled()
    fireEvent.click(button("Próximo turno"))
    expect(send).toHaveBeenCalledWith({ action: "next" })
})
it("com a vez de um combatente fora da projeção, o jogador vê só a rodada", () => {
    render(panel("player", { view: view({ round: 4, actors: [{ ...ana, active: false }] }) }))
    expect(screen.getByText("Rodada 4")).toBeTruthy()
    expect(screen.getByRole("status").textContent).toBe("")
    expect(document.body.textContent).not.toMatch(/ocult|a seguir/i)
})
it("envia os mesmos comandos pelos botões e pelo menu do combatente", async () => {
    render(panel("owner", { view: view({ round: 2 }) }))
    for (const [name, action] of [
        ["Turno anterior", "previous"],
        ["Próxima rodada", "round+"],
        ["Rodada anterior", "round-"],
        ["Ordenar por iniciativa", "sort"],
    ]) {
        fireEvent.click(button(name))
        expect(send).toHaveBeenLastCalledWith({ action })
    }
    fireEvent.click(button("Descer Ana"))
    expect(send).toHaveBeenLastCalledWith({ action: "move", key: "a", index: 1 })
    fireEvent.click(button("Rolar pendentes"))
    expect(roll).toHaveBeenCalledWith([bia])
    fireEvent.click((await menu("Ana")).getByRole("menuitem", { name: "Remover do combate" }))
    expect(send).toHaveBeenLastCalledWith({ action: "remove", key: "a" })
})
it("durante o envio, a busca segue utilizável, os comandos esperam e a iniciativa digitada sai em seguida", async () => {
    const { rerender } = render(panel("owner", { view: view({ status: "preparing", round: 0 }) }))
    const search = screen.getByRole("searchbox", { name: "Buscar por nome" })
    search.focus()
    const busy = (disabled: boolean) => rerender(panel("owner", { disabled, view: view({ status: "preparing", round: 0 }) }))
    busy(true)
    expect(document.activeElement).toBe(search)
    fireEvent.change(search, { target: { value: "xyz" } })
    expect(screen.getByText("Nenhuma ficha encontrada")).toBeTruthy()
    fireEvent.click(button("Iniciar combate"))
    const initiative = screen.getByRole("textbox", { name: "Iniciativa de Bia" })
    fireEvent.change(initiative, { target: { value: "14" } })
    fireEvent.keyDown(initiative, { key: "Enter" })
    expect(send).not.toHaveBeenCalled()
    expect(initiative).toHaveValue("14")
    busy(false)
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ action: "initiative", key: "b", total: 14 }))
})
it("a iniciativa confirmada na fila não muda com o texto digitado depois", async () => {
    const ui = (disabled: boolean) => panel("owner", { disabled, view: view({ status: "preparing", round: 0 }) })
    const { rerender } = render(ui(true))
    const initiative = screen.getByRole("textbox", { name: "Iniciativa de Bia" })
    fireEvent.change(initiative, { target: { value: "14" } })
    fireEvent.keyDown(initiative, { key: "Enter" })
    fireEvent.change(initiative, { target: { value: "" } })
    rerender(ui(false))
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith({ action: "initiative", key: "b", total: 14 }))
    expect(initiative).toHaveValue("")
    // O texto novo só vale depois de confirmado, e com o próprio valor.
    fireEvent.change(initiative, { target: { value: "9" } })
    expect(send).toHaveBeenCalledOnce()
    fireEvent.keyDown(initiative, { key: "Enter" })
    await waitFor(() => expect(send).toHaveBeenLastCalledWith({ action: "initiative", key: "b", total: 9 }))
})
