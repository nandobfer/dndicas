"use client"

import type { ReactNode } from "react"
import { Search } from "lucide-react"
import { GlassCard as Card, GlassCardContent as CardContent, GlassCardHeader as CardHeader, GlassCardTitle as CardTitle } from "@/components/ui/glass-card"
import { IntegrationTabs, type IntegrationTabDef } from "@/features/integrations/components/tabs/IntegrationTabs"

/**
 * Esqueleto dos diários de campanha: card da busca, abas (cor primária na ativa) e o painel lateral da situação da
 * campanha. Comum à página e à janela da mesa; cada diário entrega a busca, as abas, o conteúdo e o painel.
 */
export function JournalLayout<T extends string>({ color, search, tabs, tab, onSelectTab, children, aside, asideLabel = "Situação da campanha" }: { color: string; search: ReactNode; tabs: IntegrationTabDef<T>[]; tab: T; onSelectTab: (tab: T) => void; children: ReactNode; aside: ReactNode; asideLabel?: string }) {
    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]" data-testid="journal-view">
            <div className="min-w-0 space-y-6">
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-base">
                            <Search className="h-4 w-4" style={{ color }} aria-hidden /> Buscar no diário
                        </CardTitle>
                    </CardHeader>
                    <CardContent>{search}</CardContent>
                </Card>

                <IntegrationTabs tabs={tabs} active={tab} onSelect={onSelectTab} pendingTab={null} onConfirmDiscard={() => undefined} onCancelDiscard={() => undefined} label="Seções do diário">
                    {children}
                </IntegrationTabs>
            </div>

            <aside className="space-y-6" aria-label={asideLabel}>
                {aside}
            </aside>
        </div>
    )
}
