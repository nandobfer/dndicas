import { getPasswordResetPublicSettings } from "@nandobfer/integracoes/auth/server"
import { integrations } from "@/lib/integrations/runtime"
import { PasswordResetScreen } from "@/features/auth/components/PasswordResetScreens"

export const dynamic = "force-dynamic"

/** "Esqueci minha senha" (DND-79, módulo Autenticação da biblioteca `@nandobfer/integracoes`): pede o link por e-mail. */
export default async function ForgotPasswordPage() {
    void integrations
    const settings = await getPasswordResetPublicSettings()
    return (
        <div className="flex flex-1 items-center justify-center py-12">
            <PasswordResetScreen kind="forgot" settings={settings} />
        </div>
    )
}
