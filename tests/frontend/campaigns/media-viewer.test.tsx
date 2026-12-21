/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from "vitest"
import { act, render, screen, cleanup, waitFor } from "@testing-library/react"
import { MediaViewer } from "@/features/campaigns/components/media/MediaViewer"
import type { Campaign } from "@/features/campaigns/types"
import type { Presentation } from "@/features/campaigns/media/schema"

const campaign = { id: "c" } as Campaign
const item: Presentation = { type: "media-present", shareId: "s", revision: 1, presentationId: "p" }
const metadata = () => Response.json({ data: { ...item, id: "m", name: "Carta", mime: "image/png" } })
const revoke = () => window.dispatchEvent(new CustomEvent("campaign-media", { detail: { revoked: true, campaignId: "c", shareId: "s" } }))
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})
it("uma resposta antiga não restaura o conteúdo depois da revogação", async () => {
    let resolve!: (r: Response) => void
    const request = vi.fn(
        () =>
            new Promise<Response>((done) => {
                resolve = done
            }),
    )
    vi.stubGlobal("fetch", request)
    const close = vi.fn()
    render(<MediaViewer campaign={campaign} item={item} close={close} />)
    act(() => {
        revoke()
    })
    await act(async () => resolve(metadata()))
    expect(close).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledOnce()
    expect(screen.queryByText("Carta")).toBeNull()
})
it("revoga a URL local e descarta a imagem compartilhada", async () => {
    const remove = vi.spyOn(URL, "revokeObjectURL")
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:teste")
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(metadata()).mockResolvedValueOnce(new Response("imagem")))
    render(<MediaViewer campaign={campaign} item={item} close={vi.fn()} />)
    await screen.findByAltText("Material")
    act(() => {
        revoke()
    })
    await waitFor(() => expect(remove).toHaveBeenCalledWith("blob:teste"))
    expect(screen.queryByAltText("Material")).toBeNull()
})
