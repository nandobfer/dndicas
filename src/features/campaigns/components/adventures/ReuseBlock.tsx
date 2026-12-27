"use client"

import { useState } from "react"
import Link from "next/link"
import { BookCopy, Download, Scale, Swords } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { createdLabel } from "../../adventures/labels"
import { CAMPAIGN_FORMAT_TEXTS } from "../../format/constants"
import { looksOneShot } from "../../oneshot/rules"
import { campaignRoutes } from "../../routes"
import type { Campaign } from "../../types"
import type { PreparationNavigation } from "../preparation/preparation-navigation"
import { CopyWizard } from "./CopyWizard"
import { PartyDialog } from "./PartyPanel"
import { ReplayButton } from "./ReplayButton"
import { TimingSummary } from "./timing/TimingSummary"

/** Reaproveitar a preparação (DND-146), na Visão geral: guardar, trazer e ajustar para o grupo. */
export function ReuseBlock({ campaign, navigation }: { campaign: Campaign; navigation: PreparationNavigation }) {
    const [open, show] = useState<"adventure" | "campaign" | "existing" | "party" | null>(null)
    const here = { id: campaign.id, name: campaign.name, kind: campaign.kind, format: campaign.format }
    const adventure = campaign.kind === "adventure"
    /** Na aventura one-shot, é daqui que sai a próxima mesa: o bloco ocupa o lugar do próximo passo (DND-182). */
    const library = adventure && looksOneShot(campaign)
    const active = campaign.status === "active"
    const created = campaign.adventure?.created ?? []
    const close = () => show(null)
    return (
        <section aria-label="Reaproveitar a preparação" className={cn("space-y-3 rounded-xl border p-4", library ? "border-primary/40 bg-primary/10" : "border-white/10 bg-white/[0.03]")}>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <BookCopy className="size-4 text-primary" aria-hidden /> Reaproveitar a preparação
            </h3>
            {campaign.origin && <p className="text-sm text-white/70">Esta {adventure ? "aventura" : "campanha"} começou por “{campaign.origin.name}”. As duas seguem separadas.</p>}
            <div className="flex flex-wrap gap-2">
                {!adventure ? (
                    <ReplayButton source={here} size="sm" variant={campaign.concluded ? "default" : "outline"} />
                ) : campaign.adventure?.played ? (
                    <ReplayButton source={here} size="sm" />
                ) : (
                    <Button size="sm" onClick={() => show("campaign")}>
                        <Swords aria-hidden /> {CAMPAIGN_FORMAT_TEXTS[library ? "one_shot" : "campaign"].create} com esta aventura
                    </Button>
                )}
                {!adventure && (
                    <Button size="sm" variant="outline" onClick={() => show("adventure")}>
                        <BookCopy aria-hidden /> Salvar como aventura
                    </Button>
                )}
                {active && (
                    <Button size="sm" variant="outline" onClick={() => show("existing")}>
                        <Download aria-hidden /> Trazer de outra campanha ou aventura
                    </Button>
                )}
                {active && !adventure && (
                    <Button size="sm" variant="outline" onClick={() => show("party")}>
                        <Scale aria-hidden /> Ajustar para este grupo
                    </Button>
                )}
            </div>
            <TimingSummary campaignId={campaign.id} />
            {created.length > 0 && (
                <p className="text-sm text-white/70">
                    {createdLabel(adventure ? campaign.format : null)}:{" "}
                    {created.map((row, i) => (
                        <span key={row.id}>
                            {i > 0 && ", "}
                            <Link href={campaignRoutes.detail(row.id)} className="text-white underline-offset-2 hover:underline">
                                {row.name}
                            </Link>
                        </span>
                    ))}
                </p>
            )}
            {open === "party" && (
                <PartyDialog
                    campaignId={campaign.id}
                    editable={active}
                    close={close}
                    open={({ sessionId, blockId }) => {
                        close()
                        navigation.go({ area: "sessoes", script: sessionId, encounter: blockId })
                    }}
                />
            )}
            {open && open !== "party" && <CopyWizard kind={open} close={close} {...(open === "existing" ? { target: here } : { source: here })} />}
        </section>
    )
}
