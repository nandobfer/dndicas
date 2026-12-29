import type { Metadata } from "next"
import { DesktopDownload } from "@/features/desktop/components/DesktopDownload"
import { desktopRelease } from "@/features/desktop/server/releases"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Dndicas Desktop", description: "Baixe o Dndicas para Windows." }

export default async function DesktopPage() {
    const [estavel, beta] = await Promise.all([desktopRelease("estavel"), desktopRelease("beta")])
    return <DesktopDownload releases={{ estavel, beta }} />
}
