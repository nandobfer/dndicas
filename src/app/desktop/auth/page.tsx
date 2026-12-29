import type { Metadata } from "next"
import { DesktopAuthorize } from "@/features/desktop/components/DesktopAuthorize"
import { pendingLogin } from "@/features/desktop/server/login-service"
import { desktopIdentity, signConfirmation, simulating } from "@/features/desktop/server/oauth"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Entrar no Dndicas Desktop", robots: { index: false } }

export default async function DesktopAuthPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const { pedido, error } = await searchParams
    const [login, identity, simulated] = await Promise.all([pendingLogin(pedido), desktopIdentity(), simulating()])
    const shown = login && identity && !simulated ? { name: identity.name, email: identity.email, image: identity.image, confirmation: await signConfirmation(login.reference, identity.id) } : null
    return <DesktopAuthorize login={login} identity={shown} simulated={simulated} failure={typeof error === "string" ? error : null} />
}
