/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { ImageGenerationDialog } from "@/features/campaigns/components/media/ImageGenerationDialog"
import type { Campaign } from "@/features/campaigns/types"

const campaign = { id: "c", me: { id: "m", userId: "player" } } as Campaign
const to = { kind: "characters" as const, description: "Arqueira", target: "lia", current: "retrato" }
const ok = (data: unknown) => Response.json({ data })
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})

it("repete a operação após erro de rede e troca o UUID na regeneração deliberada", async () => {
    const attempts: string[] = []
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init: RequestInit) => {
            if (url.endsWith("/generator")) return ok({ available: true, references: true })
            if (url.endsWith("/generations")) {
                attempts.push(new Headers(init.headers).get("X-Operation")!)
                expect(JSON.parse(String(init.body)).references).toEqual(["current"])
                if (attempts.length === 1) throw Error("Sem conexão")
                return ok({ id: "job" + attempts.length })
            }
            return ok({ status: "done", assetId: url.split("/").pop() })
        }),
    )
    const done = vi.fn()
    render(<ImageGenerationDialog campaign={campaign} to={to} refs={["current"]} change={vi.fn()} done={done} />)
    fireEvent.click(await screen.findByText("Gerar imagem"))
    await screen.findByText("Sem conexão")
    fireEvent.click(screen.getByText("Gerar imagem"))
    await waitFor(() => expect(done).toHaveBeenCalledWith("job2"))
    fireEvent.click(screen.getByText("Gerar novamente"))
    await waitFor(() => expect(done).toHaveBeenCalledWith("job3"))
    expect(attempts[0]).toBeTruthy()
    expect(attempts[1]).toBe(attempts[0])
    expect(attempts[2]).not.toBe(attempts[1])
})

it("exige remoção explícita de referências após a troca de capacidade", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => ok({ available: true, references: false })),
    )
    const change = vi.fn()
    render(<ImageGenerationDialog campaign={campaign} to={to} refs={["current"]} change={change} done={vi.fn()} />)
    expect(await screen.findByText("Gerar imagem")).toBeDisabled()
    fireEvent.click(screen.getByText("Remover referências"))
    expect(change).toHaveBeenCalledWith([])
})
it("consulta o mesmo ID após falha transitória sem repetir o POST", async () => {
    let posts = 0,
        reads = 0
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
            if (url.endsWith("/generator")) return ok({ available: true, ratios: ["1:1", "3:2", "2:3"] })
            if (url.endsWith("/generations")) return ok({ id: `job${++posts}` })
            expect(url).toMatch(/\/generations\/job1$/)
            if (++reads === 1) throw Error("offline")
            return ok({ status: "running" })
        }),
    )
    render(<ImageGenerationDialog campaign={campaign} to={{ kind: "token", description: "Corvo" }} refs={[]} change={vi.fn()} done={vi.fn()} />)
    fireEvent.click(await screen.findByText("3:2"))
    expect(screen.queryByText("16:9")).toBeNull()
    fireEvent.click(screen.getByText("Gerar imagem"))
    const retry = await screen.findByText("Consultar progresso novamente")
    const button = screen.getByText("Gerar novamente")
    expect(button).toBeDisabled()
    fireEvent.click(button)
    fireEvent.click(retry)
    await screen.findByText("Gerando…")
    fireEvent.click(button)
    expect(posts).toBe(1)
    expect(reads).toBe(2)
})
it.each([
    ["limit", true, /limite de uso ou plano/],
    ["provider", true, /provedor de imagens falhou.*cobrada/],
    ["config", false, /indisponível ou mudou\. Nada foi enviado/],
    ["oversize", true, /limite de 5 MB.*descartada.*cobrada/],
    ["local", true, /não pôde ser guardada.*cobrada/],
    ["interrupted", true, /interrompida depois do envio.*cobrada/],
    [undefined, true, /^Falhou\./],
] as const)("mostra a causa da falha: %s", async (cause, counts, message) => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
            if (url.endsWith("/generator")) return ok({ available: true, ratios: ["1:1"] })
            return ok(url.endsWith("/generations") ? { id: `falha-${cause}` } : { status: "failed", counts, cause })
        }),
    )
    render(<ImageGenerationDialog campaign={campaign} to={{ kind: "token", description: "Corvo" }} refs={[]} change={vi.fn()} done={vi.fn()} />)
    fireEvent.click(await screen.findByRole("button", { name: /^Gerar/ }))
    expect(await screen.findByText(message)).toBeTruthy()
})
