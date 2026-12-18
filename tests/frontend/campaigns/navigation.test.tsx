/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import HumanInvite from "@/app/(dashboard)/campanhas/convite/[token]/page"
import MaddoxInvite from "@/app/(dashboard)/campanhas-maddox/convite/[token]/page"

const access = vi.hoisted(() => vi.fn())
vi.mock("@/features/perfix/server/access", () => ({ requestAccess: access }))
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url) } }))
vi.mock("@/features/campaigns/components/InviteAcceptPage", () => ({ InviteAcceptPage: () => <div>Humana</div> }))
vi.mock("@/features/maddox/components/campaigns/InviteAcceptPage", () => ({ InviteAcceptPage: () => <div>Maddox</div> }))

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
