/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import HumanInvite from "@/app/(dashboard)/campanhas/convite/[token]/page"
import MaddoxInvite from "@/app/(dashboard)/campanhas-maddox/convite/[token]/page"
import HumanLobby from "@/app/(dashboard)/campanhas/[id]/page"
import MaddoxLobby from "@/app/(dashboard)/campanhas-maddox/[id]/page"

const access = vi.hoisted(() => vi.fn())
it('preserva a entrada direta na mesa no login',async()=>{
 access.mockResolvedValue(null)
 await expect(HumanLobby({params:Promise.resolve({id:'abc'}),searchParams:Promise.resolve({mesa:'1'})})).rejects.toThrow(encodeURIComponent('/campanhas/abc?mesa=1'))
})
vi.mock("@/features/perfix/server/access", () => ({ requestAccess: access }))
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url) } }))
vi.mock("@/features/campaigns/components/InviteAcceptPage", () => ({ InviteAcceptPage: () => <div>Humana</div> }))
vi.mock("@/features/maddox/components/campaigns/InviteAcceptPage", () => ({ InviteAcceptPage: () => <div>Maddox</div> }))
vi.mock("@/features/campaigns/components/CampaignPage", () => ({ CampaignPage: ({ campaignId }: { campaignId: string }) => <div>Humana {campaignId}</div> }))
vi.mock("@/features/maddox/components/campaigns/CampaignPage", () => ({ CampaignPage: ({ campaignId }: { campaignId: string }) => <div>Maddox {campaignId}</div> }))

it.each([
    [HumanLobby, "/campanhas", "campaigns.play", "maddox.play", "Humana"],
    [MaddoxLobby, "/campanhas-maddox", "maddox.play", "campaigns.play", "Maddox"],
] as const)("retorna ao lobby correto após login e revalida o perfil em %s %s", async (page, root, permission, other, label) => {
    const params = Promise.resolve({ id: "abc" })
    access.mockResolvedValue(null)
    await expect(page({ params })).rejects.toThrow(`/sign-in?callbackUrl=${encodeURIComponent(`${root}/abc`)}`)
    access.mockResolvedValue({ effective: new Set([other]) })
    await expect(page({ params })).rejects.toThrow(/^\/$/)
    access.mockResolvedValue({ effective: new Set([permission]) })
    render(await page({ params }))
    expect(screen.getByText(`${label} abc`)).toBeTruthy()
})

it.each([
    [HumanInvite, "/campanhas", "campaigns.play", "maddox.play", "Humana"],
    [MaddoxInvite, "/campanhas-maddox", "maddox.play", "campaigns.play", "Maddox"],
] as const)("preserva o destino e exige a permissão da modalidade em %s %s", async (page, root, permission, other, label) => {
    const params = Promise.resolve({ token: "abc" })
    access.mockResolvedValue(null)
    await expect(page({ params })).rejects.toThrow(`/sign-in?callbackUrl=${encodeURIComponent(`${root}/convite/abc`)}`)
    access.mockResolvedValue({ effective: new Set([other]) })
    const view = render(await page({ params }))
    expect(screen.getByText("Acesso restrito")).toBeTruthy()
    access.mockResolvedValue({ effective: new Set([permission]) })
    view.rerender(await page({ params }))
    expect(screen.getByText(label)).toBeTruthy()
})
