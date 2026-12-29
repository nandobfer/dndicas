/** @vitest-environment happy-dom */
import { act, renderHook } from "@testing-library/react"
import { beforeEach, expect, it } from "vitest"
import { audioDefaults, readAudioPreferences, useAudioPreferences } from "@/features/campaigns/call/audio-preferences"

beforeEach(() => localStorage.clear())

it("começa com atalho global desligado, combinação padrão e escuta em segundo plano", () => {
    expect(readAudioPreferences("a")).toEqual({ audioinput: "", audiooutput: "", ptt: false, only: false, global: false, shortcut: "Ctrl+Shift+KeyM", background: true })
})
it("guarda por conta e soma mudanças seguidas", () => {
    const { result } = renderHook(() => useAudioPreferences("a"))
    act(() => {
        result.current.change({ audioinput: "fone" })
        result.current.change({ global: true })
    })
    expect(result.current.audio).toMatchObject({ audioinput: "fone", global: true })
    expect(readAudioPreferences("a")).toEqual(result.current.audio)
    expect(readAudioPreferences("b")).toEqual(audioDefaults)
})
it("um valor inválido não leva os outros, e texto quebrado volta ao padrão", () => {
    localStorage.setItem("call:audio:a", JSON.stringify({ audioinput: "fone", shortcut: "KeyM", ptt: "sim", transmitindo: true }))
    expect(readAudioPreferences("a")).toEqual({ ...audioDefaults, audioinput: "fone" })
    localStorage.setItem("call:audio:a", "{")
    expect(readAudioPreferences("a")).toEqual(audioDefaults)
})
