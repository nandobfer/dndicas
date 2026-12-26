/** @vitest-environment happy-dom */
import { AxiosError, type AxiosResponse } from "axios"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TimingButton, TimingSummary } from "@/features/campaigns/components/adventures/timing/TimingSummary"
import type { TimingDto, TimingSample, TimingScene } from "@/features/campaigns/timing/types"
import { renderWithQueryClient } from "../test-utils"

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u1" }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api }))

const MIN = 60_000
const ok = (data: unknown) => ({ data: { success: true, data } })
const refused = (status: number, code: string, error: string) => new AxiosError("falhou", undefined, undefined, undefined, { status, data: { success: false, code, error } } as AxiosResponse)
const run = (key: string, day: number): TimingDto["runs"][number] => {
    const at = { at: Date.UTC(2026, 2, day, 12) }
    return { key, from: at, to: at, nights: 1, unmeasured: 0, idle: 0, unknown: 0, elsewhere: 0 }
}
const sample = (key: string, played: number, over: Partial<TimingSample> = {}): TimingSample => ({ run: key, state: "done", version: "same", planned: 30, played: played * MIN, first: played * MIN, visits: 1, ...over })
const scene = (id: string, title: string, over: Partial<TimingScene> = {}): TimingScene => ({ id, title, minutes: 30, required: true, revision: 4, locked: false, played: false, samples: [], encounters: [], ...over })
const [ALTAR, VILA] = ["0b9d5a52-8d0c-4c0e-9d53-6a1f3f1f7a01", "0b9d5a52-8d0c-4c0e-9d53-6a1f3f1f7a02"]
const altar = scene(ALTAR, "Altar", { samples: [sample("r1", 50), sample("r2", 60, { visits: 2, first: 40 * MIN }), sample("r3", 100, { version: "revised" })] })
const vila = scene(VILA, "Vila", { locked: true, revision: 7, samples: [sample("r1", 10), sample("r2", 0, { state: "skipped", first: 0, visits: 0 }), sample("r3", 10)] })
const base: TimingDto = {
    campaignId: "adv",
    name: "Ponte partida",
    kind: "adventure",
    oneShot: false,
    canEdit: true,
    open: false,
    runs: [run("r1", 1), run("r2", 8), run("r3", 20)],
    sessions: [{ id: "noite", title: "Noite 1", target: 240, route: null, nights: [], scenes: [altar, vila] }],
    targets: [],
}
const state = { timing: base as TimingDto | Error, summary: { measured: 3, runs: 3, suggestions: 2 } }
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const box = (name: string | RegExp) => screen.getByRole("checkbox", { name })
const applied = () => api.post.mock.calls.filter(([url]) => url === "/campaigns/adventures/timing/adv/apply")
const open = async (id = "adv") => {
    const view = renderWithQueryClient(<TimingButton campaignId={id} />)
    button("Comparar durações").focus()
    fireEvent.click(button("Comparar durações"))
    await screen.findByRole("dialog")
    return view
}
const review = async () => {
    fireEvent.click(await screen.findByRole("button", { name: /^Rever 2 estimativas/ }))
    await screen.findByRole("group", { name: "Rever estimativas" })
}

beforeEach(() => {
    vi.clearAllMocks()
    window.sessionStorage.clear()
    Object.assign(state, { timing: base, summary: { measured: 3, runs: 3, suggestions: 2 } })
    api.get.mockImplementation(async (path: string) => {
        if (path.endsWith("/summary")) return ok(state.summary)
        if (state.timing instanceof Error) throw state.timing
        return ok(path.endsWith("/outra") ? { ...base, campaignId: "outra", name: "Mesa de sexta", kind: "campaign" } : state.timing)
    })
    api.post.mockImplementation(async () => ok({ applied: 1 }))
})

describe("resumo", () => {
    it("diz quantas execuções há e o que rever, e some sem nenhuma", async () => {
        const view = renderWithQueryClient(<TimingSummary campaignId="adv" />)
        expect(await screen.findByText("3 execuções medidas · 2 estimativas a rever")).toBeTruthy()
        view.unmount()
        state.summary = { measured: 0, runs: 0, suggestions: 0 }
        renderWithQueryClient(<TimingSummary campaignId="adv" />)
        await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
        expect(screen.queryByRole("button")).toBeNull()
    })
})

describe("comparação", () => {
    it("mostra amostra, período, cobertura, gargalo e o motivo do que ficou de fora", async () => {
        await open()
        expect(await screen.findByText("3 de 3 execuções")).toBeTruthy()
        expect(screen.getByText("01/03/2026 a 20/03/2026")).toBeTruthy()
        expect(screen.getByText("2 de 2 cenas")).toBeTruthy()
        expect(screen.getByText("1 h em 3 execuções completas")).toBeTruthy()
        expect(within(screen.getByRole("region", { name: "Onde o tempo passa do previsto" })).getByText("Altar")).toBeTruthy()
        const scenes = within(screen.getByRole("list", { name: "Cenas de “Noite 1”" }))
        expect(scenes.getByText(/Mediana de 3 execuções, de 50 min a 1 h 40 min · texto revisado desde 1 execução/)).toBeTruthy()
        expect(scenes.getByText(/1 execução com revisita \(20 min\)/)).toBeTruthy()
        expect(scenes.getByText("pulada em 1 de 3")).toBeTruthy()
    })

    it("mostra cada noite da sessão, com a que parou antes do fim, e esconde as da execução desmarcada", async () => {
        const night = { run: "r1", at: Date.UTC(2026, 2, 1, 12), measured: true, finished: false, scenes: 2, reached: 1, changed: false, planned: 60 * MIN, missing: 0, played: 50 * MIN, idle: 0 }
        state.timing = { ...base, sessions: [{ ...base.sessions[0]!, nights: [night, { ...night, at: Date.UTC(2026, 2, 2, 12), finished: true, scenes: 1, planned: 30 * MIN, played: 45 * MIN }] }] }
        await open()
        const nights = within(await screen.findByRole("list", { name: "Noites de “Noite 1”" })).getAllByRole("listitem")
        expect(nights.map((row) => row.textContent)).toEqual([
            "Execução 1, 01/03/2026: previsto 1 h, de mesa 50 min · 1 de 2 cenas jogadas · encerrada antes do fim",
            "Execução 1, 02/03/2026: previsto 30 min, de mesa 45 min (+15 min) · 1 de 1 cena jogada · terminada",
        ])
        fireEvent.click(box("Usar a execução 1"))
        await waitFor(() => expect(screen.queryByRole("list", { name: "Noites de “Noite 1”" })).toBeNull())
    })

    it("desmarcar uma execução refaz a conta na hora, sem gravar nada, e a escolha sobrevive a fechar", async () => {
        const view = await open()
        fireEvent.click(await screen.findByRole("checkbox", { name: "Usar a execução 3" }))
        expect(await screen.findByText("2 de 3 execuções")).toBeTruthy()
        expect(screen.getByText(/Mediana de 2 execuções, de 50 min a 1 h$/)).toBeTruthy()
        // A Vila ficou com uma execução só: não sugere mais.
        expect(button("Rever 1 estimativa")).toBeTruthy()
        expect(api.post).not.toHaveBeenCalled()
        view.unmount()
        await open()
        await waitFor(() => expect(box("Usar a execução 3")).not.toBeChecked())
    })

    it("com uma execução avisa que é pouco e não sugere nada", async () => {
        state.timing = { ...base, runs: [base.runs[0]!], sessions: [{ ...base.sessions[0]!, scenes: [altar, vila].map((row) => ({ ...row, samples: row.samples.slice(0, 1) })) }] }
        await open()
        expect(await screen.findByText(/Há uma só execução comparável/)).toBeTruthy()
        expect(screen.getAllByText(/é pouco para sugerir outra duração/)).toHaveLength(2)
        expect(screen.queryByRole("button", { name: /^Rever/ })).toBeNull()
    })

    it("sem execução explica quando as durações aparecem; com erro deixa tentar de novo", async () => {
        state.timing = new Error("fora do ar")
        await open()
        const retry = await screen.findByRole("button", { name: "Tentar novamente" })
        state.timing = { ...base, runs: [], open: true }
        fireEvent.click(retry)
        expect(await screen.findByText("A partida em andamento entra depois de encerrada.")).toBeTruthy()
    })

    it("só a primeira leitura se identifica como abertura", async () => {
        await open()
        await screen.findByText("3 de 3 execuções")
        const reads = api.get.mock.calls.filter(([url]) => url === "/campaigns/adventures/timing/adv")
        expect(reads).toHaveLength(1)
        expect(reads[0]![1].headers["X-Operation"]).toBeTruthy()
    })

    it("sem nada por jogar oferece onde aplicar", async () => {
        state.timing = { ...base, sessions: [{ ...base.sessions[0]!, scenes: [altar, vila].map((row) => ({ ...row, played: true })) }], targets: [{ id: "outra", name: "Mesa de sexta", kind: "campaign", scenes: 2 }] }
        await open()
        expect(await screen.findByText(/Todas as cenas daqui já foram jogadas/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: /^Rever/ })).toBeNull()
        fireEvent.click(button(/Mesa de sexta/))
        expect(await screen.findByRole("heading", { name: /Mesa de sexta/ })).toBeTruthy()
        expect(await screen.findByRole("button", { name: "Rever 2 estimativas" })).toBeTruthy()
    })
})

describe("revisão", () => {
    it("explica a mudança, deixa a travada desmarcada e aplica só o marcado, com o valor do mestre", async () => {
        await open()
        await review()
        expect(box("Aplicar a “Altar”")).toBeChecked()
        expect(box("Aplicar a “Vila”")).not.toBeChecked()
        expect(screen.getByText(/Em 3 execuções comparáveis, a cena durou 50 min, 1 h e 1 h 40 min \(mediana 1 h\)/)).toBeTruthy()
        expect(screen.getByText("A sessão passa de 1 h para 1 h 30 min.")).toBeTruthy()
        fireEvent.change(within(screen.getByRole("group", { name: "Nova duração de “Altar”" })).getByLabelText("Minutos"), { target: { value: "45" } })
        expect(screen.getByText("A sessão passa de 1 h para 1 h 15 min.")).toBeTruthy()
        fireEvent.click(button("Aplicar a 1 cena"))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        expect(applied()).toHaveLength(1)
        expect(applied()[0]![1]).toEqual({ without: [], scenes: [{ id: ALTAR, minutes: 45, suggested: 60, revision: 4 }], dismissed: [VILA] })
        expect(toast.success).toHaveBeenCalledWith("1 cena com a duração revista.")
        expect(window.sessionStorage.length).toBe(0)
    })

    it("um conflito mantém as escolhas na tela", async () => {
        api.post.mockRejectedValueOnce(refused(409, "SESSION_CONFLICT", "Alguém mudou esta duração."))
        await open()
        await review()
        fireEvent.click(box("Aplicar a “Vila”"))
        fireEvent.click(button("Aplicar a 2 cenas"))
        expect(await screen.findByRole("alert")).toHaveTextContent(/Alguém mudou esta duração\. Suas escolhas continuam aqui/)
        expect(box("Aplicar a “Vila”")).toBeChecked()
        expect(toast.success).not.toHaveBeenCalled()
    })

    it("se a base da sugestão mudou, diz por quê mesmo sem sobrar o que rever", async () => {
        api.post.mockImplementationOnce(async () => {
            state.timing = { ...base, runs: [base.runs[0]!], sessions: [{ ...base.sessions[0]!, scenes: [altar, vila].map((row) => ({ ...row, samples: row.samples.slice(0, 1) })) }] }
            throw refused(409, "TIMING_CONFLICT", "As execuções mudaram. Nada foi gravado.")
        })
        await open()
        await review()
        fireEvent.click(button("Aplicar a 1 cena"))
        expect(await screen.findByText(/As execuções mudaram\. Nada foi gravado\. A comparação já mostra como está agora\./)).toBeTruthy()
        expect(screen.queryByRole("button", { name: /^(Rever|Aplicar)/ })).toBeNull()
    })

    it("gravou e a resposta se perdeu: a releitura tira a sugestão, e o mesmo pedido continua lá para repetir, até depois de recarregar", async () => {
        api.post.mockImplementationOnce(async () => {
            // O servidor gravou: as durações de agora já são as sugeridas.
            state.timing = { ...base, sessions: [{ ...base.sessions[0]!, scenes: [{ ...altar, minutes: 60, revision: 5 }, { ...vila, minutes: 10 }] }] }
            throw new AxiosError("rede")
        })
        const view = await open()
        await review()
        fireEvent.click(button("Aplicar a 1 cena"))
        expect(await screen.findByText(/não dá para saber se as durações foram gravadas/)).toBeTruthy()
        await waitFor(() => expect(screen.queryByRole("group", { name: "Rever estimativas" })).toBeNull())
        expect(screen.queryByRole("button", { name: /^Rever/ })).toBeNull()
        view.unmount()
        await open()
        api.post.mockRejectedValueOnce(refused(502, "", "fora do ar"))
        fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }))
        await waitFor(() => expect(applied()).toHaveLength(2))
        await waitFor(() => expect(button("Tentar de novo")).toBeEnabled())
        fireEvent.click(button("Tentar de novo"))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        const [first, ...again] = applied().map((call) => [call[1], call[2].headers["X-Operation"]])
        expect(first![1]).toBeTruthy()
        expect(again).toEqual([first, first])
        expect(toast.success).toHaveBeenCalledTimes(1)
        expect(window.sessionStorage.length).toBe(0)
    })
})

describe("teclado", () => {
    it("trocar de etapa leva o foco, e fechar o devolve a quem abriu", async () => {
        await open()
        await review()
        // O contorno padrão sai, então o anel tem de estar no próprio elemento focado.
        const shown = async (name: string) => {
            await waitFor(() => expect(screen.getByRole("heading", { name })).toHaveFocus())
            expect(document.activeElement).toHaveClass("focus-visible:ring-2")
        }
        await shown("Rever estimativas")
        fireEvent.click(button("Voltar"))
        await shown("Comparação")
        fireEvent.keyDown(document.activeElement!, { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        await waitFor(() => expect(button("Comparar durações")).toHaveFocus())
    })
})
