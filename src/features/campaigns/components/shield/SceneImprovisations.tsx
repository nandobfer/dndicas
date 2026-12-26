"use client"

import { useCallback, useMemo, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/core/ui/skeleton"
import type { OpexFocusItem } from "@/features/opex-agent/focus"
import { useProvideOpexFocus } from "@/features/opex-agent/hooks/useOpexFocus"
import type { PlayScriptDto } from "../../play/dto"
import { hasEncounter } from "../../play/view"
import { useRequestedDrafts, useSceneImprovisations } from "../../hooks/useImprovisations"
import { clearTimeRequest, useTimeRequests } from "../../improvisation/requests"
import { byRequest, incomplete } from "../../improvisation/time"
import { ImprovisationPanel } from "../improvisation/ImprovisationCard"
import { OptionsGroup } from "../improvisation/ImprovisationOptions"
import { ImproviseMenu, type MenuStart } from "./ImproviseMenu"
import { PendingTime } from "./PendingTime"
import { useShield } from "./shield-context"

/** Improvisos em rascunho da cena aberta, ou da sessão sem cena, com os mesmos cartões do chat. O que o mestre incorpora passa a aparecer no roteiro. */
export function SceneImprovisations({ scene }: { scene: PlayScriptDto["scenes"][number] | null }) {
    const { campaign, script, state, pacing, view, set } = useShield()
    const sceneId = scene?.id ?? null
    const query = useSceneImprovisations(campaign.id, sceneId, script.session.id)
    const session = script.session
    const focus = useMemo<OpexFocusItem[]>(() => [...(session.id ? [{ kind: "session" as const, id: session.id, label: session.title }] : []), ...(scene ? [{ kind: "scene" as const, id: scene.id, label: scene.title }] : [])], [session.id, session.title, scene])
    useProvideOpexFocus(campaign.id, focus)
    const pending = useTimeRequests(campaign.id).filter((row) => row.sceneId === sceneId && (sceneId !== null || row.focus.some((item) => item.id === session.id)))
    const [editing, edit] = useState<MenuStart | null>(null)
    // Veio do aviso do ritmo: vale uma vez.
    const improvise = view.improvise ?? null
    const start = useMemo<MenuStart | null>(() => editing ?? (improvise ? { action: improvise } : null), [editing, improvise])
    const started = useCallback(() => {
        edit(null)
        if (improvise) set({ improvise: null })
    }, [improvise, set])
    const active = campaign.status === "active"
    const listed = query.data?.items ?? []
    // A lista só traz os rascunhos mais recentes: as opções de um pedido que ficaram de fora voltam para junto das irmãs.
    const found = active ? pending.flatMap((row) => (row.found ? [{ requestId: row.request.requestId, moment: row.found }] : [])) : []
    const partial = incomplete(listed).filter((id) => !found.some((row) => row.requestId === id))
    const recovered = useRequestedDrafts(campaign.id, [...found, ...partial.map((requestId) => ({ requestId, moment: "" }))])
    const items = byRequest([...recovered.filter((row) => !listed.some(({ id }) => id === row.id)), ...listed])
    return (
        <section aria-label="Improvisos" className="space-y-2">
            {active && <ImproviseMenu campaignId={campaign.id} sceneId={sceneId} sessionId={session.id} focus={focus} encounter={sceneId !== null && hasEncounter(script.blocks, sceneId)} reading={state.pace?.settings?.on ? pacing : null} start={start} onStarted={started} />}
            {active &&
                pending.map((row) => (
                    <PendingTime
                        key={row.request.requestId}
                        campaignId={campaign.id}
                        row={row}
                        onEdit={({ request }) => {
                            clearTimeRequest(campaign.id, request.requestId)
                            edit(request)
                        }}
                    />
                ))}
            {query.isLoading && <Skeleton role="status" aria-label="Carregando os improvisos" className="h-14 rounded-2xl bg-white/[0.07] motion-reduce:animate-none" />}
            {query.isError && !query.data && (
                <p className="flex flex-wrap items-center gap-2 text-xs text-white/70">
                    Não foi possível carregar os improvisos {scene ? "desta cena" : "desta sessão"}.
                    <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
                        Tentar de novo
                    </Button>
                </p>
            )}
            {items.length > 0 && (
                <ul aria-label={scene ? "Rascunhos desta cena" : "Rascunhos desta sessão"} className="space-y-2">
                    {items.map((item) => (Array.isArray(item) ? <li key={item[0]!.time!.requestId}><OptionsGroup items={item} /></li> : <li key={item.id}><ImprovisationPanel dto={item} folded /></li>))}
                </ul>
            )}
        </section>
    )
}
