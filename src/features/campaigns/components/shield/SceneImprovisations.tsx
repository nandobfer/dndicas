"use client"

import { useMemo } from "react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/core/ui/skeleton"
import type { OpexFocusItem } from "@/features/opex-agent/focus"
import { useProvideOpexFocus } from "@/features/opex-agent/hooks/useOpexFocus"
import type { PlayScriptDto } from "../../play/dto"
import { hasEncounter } from "../../play/view"
import { useSceneImprovisations } from "../../hooks/useImprovisations"
import { ImprovisationPanel } from "../improvisation/ImprovisationCard"
import { ImproviseMenu } from "./ImproviseMenu"
import { useShield } from "./shield-context"

/** Improvisos em rascunho da cena aberta, com os mesmos cartões do chat. O que o mestre incorpora passa a aparecer no roteiro. */
export function SceneImprovisations({ scene }: { scene: PlayScriptDto["scenes"][number] }) {
    const { campaign, script } = useShield()
    const query = useSceneImprovisations(campaign.id, scene.id)
    const session = script.session
    const focus = useMemo<OpexFocusItem[]>(() => [...(session.id ? [{ kind: "session" as const, id: session.id, label: session.title }] : []), { kind: "scene" as const, id: scene.id, label: scene.title }], [session.id, session.title, scene.id, scene.title])
    useProvideOpexFocus(campaign.id, focus)
    const items = query.data?.items ?? []
    return (
        <section aria-label="Improvisos" className="space-y-2">
            {campaign.status === "active" && <ImproviseMenu campaignId={campaign.id} focus={focus} encounter={hasEncounter(script.blocks, scene.id)} />}
            {query.isLoading && <Skeleton role="status" aria-label="Carregando os improvisos" className="h-14 rounded-2xl bg-white/[0.07] motion-reduce:animate-none" />}
            {query.isError && !query.data && (
                <p className="flex flex-wrap items-center gap-2 text-xs text-white/70">
                    Não foi possível carregar os improvisos desta cena.
                    <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
                        Tentar de novo
                    </Button>
                </p>
            )}
            {items.length > 0 && (
                <ul aria-label="Rascunhos desta cena" className="space-y-2">
                    {items.map((item) => (
                        <li key={item.id}>
                            <ImprovisationPanel dto={item} folded />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    )
}
