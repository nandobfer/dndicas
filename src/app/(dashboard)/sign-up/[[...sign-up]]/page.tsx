import { SignUp } from "@/features/auth/auth-components"
import { currentLegal } from "@/features/legal/server/service"

export const dynamic = "force-dynamic"

export default async function SignUpPage() {
    // Com versão dos termos publicada, o cadastro exige o aceite dela (DND-79); sem versão, segue aberto.
    const legal = await currentLegal().catch(() => null)
    return (
        <div className="flex flex-1 items-center justify-center py-12">
            <SignUp termsVersion={legal?.versao ?? null} />
        </div>
    )
}
