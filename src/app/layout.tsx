import Script from "next/script";
import type { Metadata, Viewport } from "next";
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
            <head>
                {analytics && <Script id="umami-analytics" src={analytics.scriptUrl} data-website-id={analytics.websiteId} strategy="afterInteractive" />}
            </head>
            <body className={cn("min-h-screen bg-background font-sans antialiased")}>
                <PusherConfigBridge config={pusherConfig} />
                <ChunkLoadRecovery />
                <ServiceWorkerRegistrar />
                <DiceBoxPreloader />
                <ScrollToTop />
                <AppProvider>
                    <AuthSessionProvider>
                        <GlassTooltipProvider>
                            <WindowProvider>
                                {children}
                                <Toaster mobileOffset={toastMobileOffset} />
                            </WindowProvider>
                        </GlassTooltipProvider>
                    </AuthSessionProvider>
                </AppProvider>
            </body>
        </html>
    )
}
