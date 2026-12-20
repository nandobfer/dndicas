/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { renderHook, fireEvent } from "@testing-library/react"
import { usePushToTalk } from "@/features/campaigns/hooks/usePushToTalk"
it("ignora edição e atalhos, solta mesmo fora do alvo e exige nova pressão após silenciamento", () => {
    const send = vi.fn(),
        v = renderHook((active: boolean) => usePushToTalk(active, send), { initialProps: true })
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
