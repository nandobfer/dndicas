import type { LegalVersionDto } from "@nandobfer/integracoes/termos"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/core/ui/card"
import { Markdown } from "@/components/ui/opex/markdown"

const DATE = new Intl.DateTimeFormat("pt-BR", { dateStyle: "long" })

/** Página pública de um dos textos legais (versão vigente), sem HTML cru: o Markdown do app não interpreta tags. */
export function LegalDocumentPage({ title, version, pick }: { title: string; version: LegalVersionDto | null; pick: "termosDeUso" | "politicaPrivacidade" }) {
    return (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 py-8">
            <Card className="border-white/10 bg-black/40 text-white shadow-2xl backdrop-blur-xl">
                <CardHeader>
                    <CardTitle>{title}</CardTitle>
                    {version && <CardDescription className="text-white/60">Versão {version.versao}, publicada em {DATE.format(new Date(version.publicadoEm))}</CardDescription>}
                </CardHeader>
                <CardContent>
                    {version ? <Markdown lineAction={null}>{version[pick]}</Markdown> : <p className="text-sm text-white/60">Ainda não há uma versão publicada.</p>}
                </CardContent>
            </Card>
        </div>
    )
}
