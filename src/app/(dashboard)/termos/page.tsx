import { currentLegal } from "@/features/legal/server/service"
import { LegalDocumentPage } from "@/features/legal/components/LegalDocumentPage"

export const dynamic = "force-dynamic"

/** Termos de uso vigente (DND-79, integração Termos e privacidade). */
export default async function Page() {
    return <LegalDocumentPage title="Termos de uso" version={await currentLegal().catch(() => null)} pick="termosDeUso" />
}
