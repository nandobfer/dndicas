import { Suspense } from "react"
import { ExternalAppConnectPage } from "@/features/external-apps/external-app-connect-page"

export const dynamic = "force-dynamic"

export default function ExternalAppConnectRoute() {
    return (
        <Suspense fallback={null}>
            <ExternalAppConnectPage />
        </Suspense>
    )
}
