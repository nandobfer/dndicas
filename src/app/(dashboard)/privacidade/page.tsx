import { currentLegal } from "@/features/legal/server/service"
import { LegalDocumentPage } from "@/features/legal/components/LegalDocumentPage"

export const dynamic = "force-dynamic"

/** Política de privacidade vigente (DND-79, integração Termos e privacidade). */
export default async function Page() {
    return <LegalDocumentPage title="Política de privacidade" version={await currentLegal().catch(() => null)} pick="politicaPrivacidade" />
}
