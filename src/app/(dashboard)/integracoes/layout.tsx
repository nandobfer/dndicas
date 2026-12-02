import { ShieldAlert } from "lucide-react"
import { pageAccessOrDenied } from "@/features/perfix/server/page-access"
import { AppIntegrationsProvider } from "@/features/integrations/registry/client"

/** Integrações lêem o banco a cada acesso (nada congelado no build). */
export const dynamic = "force-dynamic"

/** Central de integrações: só administradores (visitante vai para o login). */
export default async function IntegracoesLayout({ children }: { children: React.ReactNode }) {
    const access = await pageAccessOrDenied("/integracoes", "integrations.access")
    if (!access) {
        return (
            <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center">
                <ShieldAlert className="h-10 w-10 text-amber-400" aria-hidden />
                <h1 className="text-xl font-semibold text-white">Acesso restrito</h1>
                <p className="max-w-md text-sm text-white/60">A central de integrações é exclusiva para administradores.</p>
            </div>
        )
    }
    return (
        <AppIntegrationsProvider>
            <div className="flex w-full min-w-0 flex-col gap-6">{children}</div>
        </AppIntegrationsProvider>
    )
}
