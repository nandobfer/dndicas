"use client"

import { FileText, Gift, History } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { useCampaignRewards, useRewardActions } from "../../hooks/useCampaignRewards"
import type { PlayScriptDto } from "../../play/dto"
import { isMissing } from "../../session-prep/view"
import { DocumentCard } from "../documents/DocumentCard"
import { RewardCard } from "../rewards/RewardCard"
import { RewardHistory } from "../rewards/RewardHistory"
import { WindowSection, WindowState } from "../window"
import { useShield } from "./shield-context"

/** Os documentos do roteiro, uma vez cada; sem ligação com o Diário, ainda não há o que revelar. */
function documentsOf(script: PlayScriptDto) {
    const out = new Map<string, { key: string; name: string; entryId: string | null }>()
    for (const { content } of script.blocks) {
        if (content.kind !== "reward") continue
        for (const { id, name, type, ref } of content.items) {
            if (type !== "document") continue
            const entryId = ref?.type === "entry" && !isMissing(ref, script) ? ref.id : null
            if (!out.has(entryId ?? id)) out.set(entryId ?? id, { key: entryId ?? id, name, entryId })
        }
    }
    return [...out.values()]
}

/** Prêmios e documentos da sessão (DND-138). Nada chega aos jogadores sem uma ação aqui, com ou sem partida aberta. */
export function ShieldHandouts() {
    const { campaign, script } = useShield()
    const sessionId = script.session.id
    if (sessionId === null) return <p className="rounded-xl border border-dashed border-white/15 p-4 text-sm text-white/70">Esta sessão não estava no plano, então não há prêmios nem documentos preparados.</p>
    return <Handouts key={sessionId} campaign={campaign} sessionId={sessionId} />
}

function Handouts({ campaign, sessionId }: { campaign: ReturnType<typeof useShield>["campaign"]; sessionId: string }) {
    const { script, paused, openScript } = useShield()
    const query = useCampaignRewards(campaign.id, sessionId)
    const actions = useRewardActions(campaign.id, sessionId)
    const documents = documentsOf(script)
    const { data: dto } = query
    const editable = campaign.status === "active"
    return (
        <>
            <WindowSection title="Recompensas" Icon={Gift}>
                <WindowState
                    loading={!dto && query.isPending}
                    error={!dto && query.isError && apiErrorMessage(query.error, "Não foi possível carregar as recompensas.")}
                    retry={() => void query.refetch()}
                    empty={dto && !dto.rewards.length && { icon: Gift, title: "Nenhum prêmio no roteiro", description: "Acrescente um trecho “Recompensa ou documento” ao roteiro.", action: editable ? { label: "Abrir o roteiro", variant: "outline", onClick: () => openScript(sessionId) } : undefined }}
                >
                    {dto && (
                        <>
                            {dto.rewards.map((reward) => (
                                <RewardCard key={reward.blockId} reward={reward} dto={dto} actions={actions} />
                            ))}
                            <p className="text-xs text-white/50">{dto.playing ? "Cada entrega entra no Registro desta partida." : "Sem partida aberta, a entrega muda a ficha e fica só neste histórico."}</p>
                        </>
                    )}
                </WindowState>
            </WindowSection>
            <WindowSection title="Documentos" Icon={FileText}>
                {documents.length ? (
                    documents.map((document) =>
                        document.entryId ? (
                            <DocumentCard key={document.key} campaign={campaign} entryId={document.entryId} name={document.name} editable={editable} paused={paused} />
                        ) : (
                            <article key={document.key} aria-label={document.name} className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-white/15 p-3 text-sm">
                                <div className="mr-auto min-w-0">
                                    <h4 className="break-words font-semibold text-white">{document.name}</h4>
                                    <p className="text-xs text-white/60">Ainda sem texto no Diário.</p>
                                </div>
                                {editable && (
                                    <Button size="sm" variant="outline" aria-label={`Preparar ${document.name} no roteiro`} onClick={() => openScript(sessionId)}>
                                        Abrir o roteiro
                                    </Button>
                                )}
                            </article>
                        ),
                    )
                ) : (
                    <p className="text-sm text-white/60">Nenhum documento no roteiro.</p>
                )}
            </WindowSection>
            {dto && dto.moves.length > 0 && (
                <WindowSection title="Histórico" Icon={History}>
                    <RewardHistory dto={dto} actions={actions} />
                </WindowSection>
            )}
        </>
    )
}
