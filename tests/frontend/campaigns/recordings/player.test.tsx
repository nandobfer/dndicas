/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { Player } from "@/features/campaigns/components/recordings/Player"
import type { Detail } from "@/features/campaigns/recordings/types"

const session: Detail = {
    id: "s",
    status: "partial",
    startedAt: 0,
    endedAt: 60000,
    duration: 50000,
    audioStatus: "available",
    expiresAt: Date.now() + 120000,
    revision: 5,
    visibility: "campaign",
    owner: false,
    count: 2,
    intervals: [
        { start: 0, end: 30000 },
        { start: 40000, end: 60000 },
    ],
    markers: [{ id: "mark", title: "Encontro", at: 12000 }],
    people: ["Ana", "Bia"].map((name) => ({ name, id: name, color: "#eeeeee", role: "player", periods: [] })),
    segments: [
        { id: "one", member: "Ana", start: 0, end: 30000, gap: false },
        { id: "two", member: "Bia", start: 10000, end: 30000, gap: false },
        { id: "gap", member: "Ana", start: 40000, end: 60000, gap: true },
    ],
}
class Track {
    currentTime = 0
    readyState = 4
    paused = true
    play = vi.fn(async () => {
        this.paused = false
    })
    pause = vi.fn(() => {
        this.paused = true
    })
    removeAttribute = vi.fn()
    load = vi.fn()
}
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})
it("alinha entrada tardia com a primeira faixa, libera ao silenciar e revoga os buffers", () => {
    vi.useFakeTimers()
    const tracks: Track[] = []
    vi.stubGlobal(
        "Audio",
        class extends Track {
            constructor() {
                super()
                tracks.push(this)
            }
        },
    )
    const v = render(<Player r={session} campaign="c" />)
    expect(tracks).toHaveLength(0)
    fireEvent.click(screen.getByText("Reproduzir"))
    expect(tracks).toHaveLength(1)
    fireEvent.click(screen.getByText(/Encontro/))
    act(() => vi.advanceTimersByTime(60))
    expect(tracks).toHaveLength(2)
    expect(tracks[0].currentTime - tracks[1].currentTime).toBeCloseTo(10)
    fireEvent.click(screen.getByText(/Bia/))
    act(() => vi.advanceTimersByTime(60))
    expect(tracks[1].removeAttribute).toHaveBeenCalledWith("src")
    expect(tracks[0].paused).toBe(false)
    v.rerender(<Player r={{ ...session, audioStatus: "deleting" }} campaign="c" />)
    expect(tracks[0].pause).toHaveBeenCalled()
    expect(tracks[0].removeAttribute).toHaveBeenCalledWith("src")
    expect(tracks[0].load).toHaveBeenCalled()
})
it("toca o trecho pedido pela transcrição só com o falante escolhido, pausa no fim e informa o tempo", () => {
    vi.useFakeTimers()
    const tracks: (Track & { src?: string })[] = []
    vi.stubGlobal(
        "Audio",
        class extends Track {
            constructor(src?: string) {
                super()
                Object.assign(this, { src })
                tracks.push(this)
            }
        },
    )
    const onTime = vi.fn()
    const v = render(<Player r={session} campaign="c" onTime={onTime} />)
    v.rerender(<Player r={session} campaign="c" onTime={onTime} request={{ at: 12000, until: 13000, solo: "Bia", nonce: 1 }} />)
    act(() => vi.advanceTimersByTime(300))
    expect(tracks).toHaveLength(1)
    expect(String(tracks[0]!.src)).toContain("two")
    expect(onTime).toHaveBeenCalledWith(12000)
    act(() => vi.advanceTimersByTime(1500))
    expect(screen.getByText("Reproduzir")).toBeTruthy()
    expect(tracks[0]!.paused).toBe(true)
})
