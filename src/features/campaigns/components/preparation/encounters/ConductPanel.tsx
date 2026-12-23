"use client"

import { ScrollText } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { INITIATIVES, OUTCOME_LABELS, type InitiativeMode } from "../../../encounters/constants"
import { useSessionPrep } from "../../../hooks/useCampaignSessionPrep"
import { BlockText } from "../sessions/BlockText"
import { Panel, type PanelProps } from "./encounter-ui"
import { WavesPanel } from "./WavesPanel"

const INITIATIVE_LABELS: Record<InitiativeMode, string> = { group: "Uma por grupo igual", single: "Uma por criatura" }

/** Como conduzir: reforços, iniciativa e o que o roteiro já diz sobre táticas, fuga e rendição. */
export function ConductPanel({ dto, actions, editable, openScript }: PanelProps & { openScript: () => void }) {
    const { data: prep } = useSessionPrep(dto.campaignId, dto.sessionId)
    const block = prep?.blocks.find(({ id }) => id === dto.blockId)
    return (
        <div className="grid gap-4 xl:grid-cols-2">
            <div className="min-w-0 space-y-4">
                <WavesPanel dto={dto} actions={actions} editable={editable} />
                <Panel title="Iniciativa dos inimigos">
                    <OptionTabs aria-label="Iniciativa dos inimigos" size="sm" options={INITIATIVES.map((value) => ({ value, label: INITIATIVE_LABELS[value] }))} value={dto.initiative} disabled={!editable} onChange={(initiative) => void actions.edit({ type: "settings", initiative })} />
                    <p className="text-xs text-white/60">Rolada ao iniciar o encontro. Os jogadores rolam a deles na mesa.</p>
                </Panel>
                {dto.outcome && (
                    <Panel title="Desfecho">
                        <p className="text-sm text-white/80">
                            {OUTCOME_LABELS[dto.outcome.kind]}
                            {dto.outcome.note && `: ${dto.outcome.note}`}
                        </p>
                        <Button size="sm" variant="outline" disabled={!editable} onClick={() => void actions.settle({ outcome: null, endCombat: false })}>
                            Reabrir encontro
                        </Button>
                    </Panel>
                )}
            </div>
            <Panel
                title="No roteiro"
                aside={
                    <Button size="sm" variant="ghost" onClick={openScript}>
                        <ScrollText aria-hidden /> Editar no roteiro
                    </Button>
                }
            >
                {prep && block ? <BlockText content={block.content} trace={block.trace} known={prep} /> : <Skeleton className="h-40 w-full bg-white/[0.07]" />}
            </Panel>
        </div>
    )
}
