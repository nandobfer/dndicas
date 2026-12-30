import { Suspense } from "react"
import { Analytics } from "@/lib/observability/Analytics"
import type { Metadata, Viewport } from "next";
import { DesktopIdentity } from '@/features/desktop/components/DesktopIdentity'
import { DesktopProvider } from '@/features/desktop/components/DesktopProvider'
import { DesktopUpdates } from '@/features/desktop/components/DesktopUpdates'
import { ServiceWorkerRegistrar } from '@/features/pwa/components/ServiceWorkerRegistrar'
import { BACKGROUND, NAME } from '@/features/pwa/constants'
import { iconUrl } from '@/features/pwa/version'
import { toastMobileOffset } from '@/components/ui/safe-area'
import "./globals.css";
import { cn } from "@/core/utils";
import { AppProvider } from "@/core/context/app-context"
import { Toaster } from "@/core/ui/toast"
import { GlassTooltipProvider } from "@/components/ui/glass-tooltip"
import { ScrollToTop } from "@/core/ui/scroll-to-top"
import { WindowProvider } from "@/core/context/window-context"
import { ChunkLoadRecovery } from "@/core/ui/chunk-load-recovery"
import { DiceBoxPreloader } from "@/features/dice-roller/components/dice-box-preloader"
import { AuthSessionProvider } from "@/features/auth/auth-session-provider"
import { PusherConfigBridge } from "@/lib/pusher/PusherConfigBridge"
import { getPusherPublicConfig } from "@/lib/pusher/public-config"
import { getAnalyticsConfig } from "@/lib/integrations/analytics"
import { AppTelemetry } from "@/features/telemetry/components/AppTelemetry"
import { diagnosticTarget } from "@/features/telemetry/server/diagnostic-target"
import { telemetry } from "@/features/telemetry/server/telemetry"

/**
 * Sempre renderizado por requisição: Pusher e Analytics vêm das integrações (banco → .env legado).
 * Estático, o `next build` (que roda no Docker sem o banco) congelaria os valores do build.
 */
export const dynamic = "force-dynamic"

export const viewport: Viewport = { viewportFit: 'cover', themeColor: BACKGROUND }

export async function generateMetadata(): Promise<Metadata> {
    return {
        title: NAME,
        description: 'Dungeons & Dragons em Português',
        appleWebApp: { capable: true, title: NAME, statusBarStyle: 'black' },
        icons: { apple: [{ url: await iconUrl('apple-touch-icon'), sizes: '180x180', type: 'image/png' }] },
    }
}

export default async function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode
}>) {
    const [pusherConfig, analytics] = await Promise.all([getPusherPublicConfig(), getAnalyticsConfig()])
    return (
        <html lang="pt-BR" className="dark">
            <body className={cn("min-h-screen bg-background font-sans antialiased")}>
                {analytics && <Suspense fallback={null}><Analytics {...analytics} /></Suspense>}
                <PusherConfigBridge config={pusherConfig} />
                <ChunkLoadRecovery />
                <DesktopProvider />
                <ServiceWorkerRegistrar />
                <DiceBoxPreloader />
                <ScrollToTop />
                <AppProvider>
                    <AuthSessionProvider>
                        <AppTelemetry {...telemetry.settings()} publication={diagnosticTarget()?.publication ?? null}>
                            <GlassTooltipProvider>
                                <WindowProvider>
                                    {children}
                                    <DesktopIdentity />
                                    <DesktopUpdates />
                                    <Toaster mobileOffset={toastMobileOffset} />
                                </WindowProvider>
                            </GlassTooltipProvider>
                        </AppTelemetry>
                    </AuthSessionProvider>
                </AppProvider>
            </body>
        </html>
    )
}
