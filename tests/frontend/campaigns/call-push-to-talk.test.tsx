/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { renderHook, fireEvent } from "@testing-library/react"
import { usePushToTalk } from "@/features/campaigns/hooks/usePushToTalk"
import { Transmission } from "@/features/campaigns/call/transmission"
it("ignora edição e atalhos, solta mesmo fora do alvo e exige nova pressão após silenciamento", () => {
    const send = vi.fn(),
        tx = new Transmission(send)
    tx.configure(true, true)
    const v = renderHook((active: boolean) => usePushToTalk(active, tx), { initialProps: true })
    const field = document.createElement("textarea")
    document.body.append(field)
    const key = { code: "KeyM" }
    fireEvent.keyDown(field, key)
    for (const options of [{ repeat: true }, { ctrlKey: true }, { isComposing: true }, { code: "Space" }])
        fireEvent.keyDown(window, { ...key, ...options })
    expect(send).not.toHaveBeenCalled()
    fireEvent.keyDown(window, key)
    fireEvent.keyUp(field, key)
    fireEvent.keyDown(window, key)
    fireEvent.blur(window)
    v.result.current.press()
    v.result.current.release()
    fireEvent.keyDown(window, { ...key, repeat: true })
    expect(send.mock.calls.flat()).toEqual([true, false, true, false, true, false])
    field.remove()
    fireEvent.keyDown(window, key)
    v.rerender(false)
    expect(send).toHaveBeenLastCalledWith(false)
    fireEvent.keyDown(window, key)
    expect(send).toHaveBeenCalledTimes(8)
})
it("silenciado com M apertado, só fala depois de soltar; o atalho global sobrevive à perda de foco", () => {
    const send = vi.fn(),
        tx = new Transmission(send)
    tx.configure(true, true)
    renderHook(() => usePushToTalk(true, tx))
    fireEvent.keyDown(window, { code: "KeyM" })
    tx.interrupt()
    fireEvent.keyDown(window, { code: "KeyM", repeat: true })
    expect(send.mock.calls.flat()).toEqual([true, false])
    fireEvent.keyUp(window, { code: "KeyM" })
    tx.press("global")
    fireEvent.blur(window)
    expect(send.mock.calls.flat()).toEqual([true, false, true])
    tx.release("global")
    expect(send).toHaveBeenLastCalledWith(false)
})
