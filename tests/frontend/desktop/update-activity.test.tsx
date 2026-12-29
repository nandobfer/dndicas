/** @vitest-environment happy-dom */
import { renderHook } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { currentHolds, holdUpdates, useUpdateHold, watchEditedDialogs } from "@/features/desktop/update-activity"

afterEach(() => {
    window.history.replaceState(null, "", "/")
    document.body.innerHTML = ""
})

it("cada origem segura a própria entrada", () => {
    const [first, second] = [holdUpdates("editing"), holdUpdates("editing")]
    first()
    first()
    expect(currentHolds()).toEqual(["editing"])
    second()
    expect(currentHolds()).toEqual([])
})

it("o hook acompanha o estado e solta ao desmontar", () => {
    const hook = renderHook(({ on }) => useUpdateHold("call", on), { initialProps: { on: false } })
    expect(currentHolds()).toEqual([])
    hook.rerender({ on: true })
    expect(currentHolds()).toEqual(["call"])
    hook.unmount()
    expect(currentHolds()).toEqual([])
})

it("a mesa vem do endereço atual", () => {
    window.history.replaceState(null, "", "/campanhas/6ae2827b3a8b66d141966500?mesa=1")
    expect(currentHolds()).toEqual(["table"])
    window.history.replaceState(null, "", "/campanhas/6ae2827b3a8b66d141966500")
    expect(currentHolds()).toEqual([])
    window.history.replaceState(null, "", "/campanhas-maddox/6ae2827b3a8b66d141966500/mesa")
    expect(currentHolds()).toEqual(["table"])
})

it("texto em digitação e janela alterada seguram mesmo sem registro próprio", () => {
    const stop = watchEditedDialogs()
    document.body.innerHTML = '<textarea></textarea><div role="dialog"><input /></div>'
    const area = document.querySelector("textarea")!
    area.focus()
    expect(currentHolds()).toEqual([])
    area.value = "Olá"
    expect(currentHolds()).toEqual(["editing"])
    area.blur()
    expect(currentHolds()).toEqual([])
    document.querySelector("input")!.dispatchEvent(new Event("input", { bubbles: true }))
    expect(currentHolds()).toEqual(["editing"])
    document.querySelector('[role="dialog"]')!.remove()
    expect(currentHolds()).toEqual([])
    stop()
})
