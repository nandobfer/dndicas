/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { render, screen, fireEvent, within } from "@testing-library/react"
import { Panel } from "@/features/campaigns/components/recordings/RecordingPanel"
import { position, Player } from "@/features/campaigns/components/recordings/Player"
import type { Campaign } from "@/features/campaigns/types"
import { duration, clock, type Detail, type Current } from "@/features/campaigns/recordings/types"
const send = vi.hoisted(() => vi.fn())
vi.mock("@/features/campaigns/hooks/useRecordings", () => ({
    useCommand: () => ({ send, pending: false }),
}))
vi.mock("@/components/ui/glass-window", () => ({
    GlassWindow: ({ children }: { children: React.ReactNode }) => children,
}))
const r: Current = {
    id: "s",
    status: "recording",
    owner: false,
    days: 30,
    elapsed: 12000,
    revision: 3,
    now: 20000,
}
const props = {
    c: {} as Campaign,
    received: performance.now(),
    compact: false,
    uncertain: false,
}
it("avisa jogador atrasado sem controles e preserva o aviso na reconexão", () => {
    const v = render(<Panel {...props} current={r} />)
    expect(screen.getByText(/00:00:12/)).toBeTruthy()
    expect(screen.queryByText("Pausar")).toBeNull()
    v.rerender(<Panel {...props} compact uncertain current={r} />)
    expect(screen.getByText(/Gravando.*Reconectando/)).toBeTruthy()
})
it("pausa e retoma somente na revisão correta", () => {
    const v = render(<Panel {...props} current={{ ...r, owner: true }} />)
    fireEvent.click(screen.getByText("Pausar"))
    expect(send).toHaveBeenCalledWith("/s/pause", 3)
    v.rerender(<Panel {...props} current={{ ...r, owner: true, status: "paused", revision: 5 }} />)
    fireEvent.click(screen.getByText("Retomar"))
    expect(send).toHaveBeenCalledWith("/s/resume", 5)
})
it("iniciar ou terminar a gravação mantém a janela aberta e só fecha a confirmação da anterior", () => {
    const idle = { ...r, id: undefined, status: undefined, owner: true, revision: 0 }
    const v = render(<Panel {...props} compact current={idle} />)
    fireEvent.click(screen.getByRole("button", { name: /Gravação da sessão/ }))
    fireEvent.click(screen.getByRole("button", { name: "Iniciar gravação" }))
    expect(screen.getByRole("dialog", { name: "Iniciar gravação" })).toHaveFocus()
    v.rerender(<Panel {...props} compact current={{ ...r, owner: true }} />)
    expect(screen.queryByRole("dialog", { name: "Iniciar gravação" })).toBeNull()
    const panel = screen.getByRole("dialog", { name: "Gravação da sessão" })
    expect(within(panel).getByRole("button", { name: "Pausar" })).toBeTruthy()
    v.rerender(<Panel {...props} compact current={idle} />)
    expect(screen.getByRole("dialog", { name: "Gravação da sessão" })).toBe(panel)
})
it("durante o envio o comando não repete, mas o foco continua no botão", () => {
    send.mockClear()
    render(<Panel {...props} uncertain current={{ ...r, owner: true }} />)
    const pause = screen.getByRole("button", { name: "Pausar" })
    pause.focus()
    fireEvent.click(pause)
    expect(send).not.toHaveBeenCalled()
    expect(pause).toHaveAttribute("aria-disabled", "true")
    expect(pause).toHaveFocus()
})
const detail: Detail = {
    id: "s",
    revision: 1,
    startedAt: 0,
    endedAt: 60000,
    duration: 45000,
    count: 0,
    expiresAt: Date.now() + 60000,
    owner: false,
    audioStatus: "available",
    status: "completed",
    visibility: "campaign",
    people: [],
    segments: [],
    intervals: [
        { start: 0, end: 25000 },
        { start: 40000, end: 60000 },
    ],
    markers: [{ id: "m", title: "Porta", at: 45000 }],
}
it("preserva as duas referências temporais e busca pelo marcador", () => {
    expect(clock(duration(detail.intervals, 60000))).toBe("00:00:45")
    expect(position(detail, 30000, true)).toBe(40000)
    expect(position(detail, 30000, false)).toBe(30000)
    const v = render(<Player r={detail} campaign="c" />)
    fireEvent.click(screen.getByText(/Porta/))
    expect(screen.getByLabelText("Posição na sessão")).toHaveValue("45000")
    v.rerender(<Player r={{ ...detail, audioStatus: "expired" }} campaign="c" />)
    expect(screen.queryByText("Reproduzir")).toBeNull()
    expect(screen.getByText(/Porta/)).toBeDisabled()
})
it("sem a primeira resposta, a janela abre com a falha e permite tentar de novo", () => {
    const retry = vi.fn()
    const v = render(<Panel {...props} compact current={undefined} retry={retry} />)
    fireEvent.click(screen.getByRole("button", { name: /Gravação da sessão.*Verificando/ }))
    const panel = screen.getByRole("dialog", { name: "Gravação da sessão" })
    expect(within(panel).getByRole("status").textContent).toBe("Verificando gravação…")
    v.rerender(<Panel {...props} compact uncertain current={undefined} retry={retry} />)
    expect(within(panel).getByRole("alert").textContent).toContain("Não foi possível confirmar a gravação.")
    expect(within(panel).queryByRole("button", { name: "Iniciar gravação" })).toBeNull()
    fireEvent.click(within(panel).getByRole("button", { name: "Tentar novamente" }))
    expect(retry).toHaveBeenCalledOnce()
    v.rerender(<Panel {...props} compact current={{ ...r, owner: true }} retry={retry} />)
    expect(screen.getByRole("dialog", { name: "Gravação da sessão" })).toBe(panel)
    expect(within(panel).getByRole("button", { name: "Pausar" })).toBeTruthy()
})
