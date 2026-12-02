import { SignIn } from "@/features/auth/auth-components"

export const dynamic = "force-dynamic"

/** "Esqueci minha senha" aparece só com a recuperação disponível (integração Autenticação, SMTP e URL pública). */
async function forgotPasswordAvailable(): Promise<boolean> {
    try {
        await import("@/lib/integrations/runtime")
        const { getPasswordResetPublicSettings } = await import("@nandobfer/integracoes/auth/server")
        return (await getPasswordResetPublicSettings()).available
    } catch {
        return false
    }
}

export default async function SignInPage() {
    return (
        <div className="flex flex-1 items-center justify-center py-12">
            <SignIn forgotPasswordAvailable={await forgotPasswordAvailable()} />
        </div>
    )
}
