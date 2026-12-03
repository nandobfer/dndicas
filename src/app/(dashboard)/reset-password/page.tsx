import { getPasswordResetPublicSettings } from "@nandobfer/integracoes/auth/server"
import { integrations } from "@/lib/integrations/runtime"
import { PasswordResetScreen } from "@/features/auth/components/PasswordResetScreens"

export const dynamic = "force-dynamic"

/** Nova senha pelo link do e-mail (DND-79): troca a senha e encerra as outras sessões da conta. */
export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
    void integrations
    const [{ token }, settings] = await Promise.all([searchParams, getPasswordResetPublicSettings()])
    return (
        <div className="flex flex-1 items-center justify-center py-12">
            <PasswordResetScreen kind="reset" settings={settings} token={token ?? null} />
        </div>
    )
}
