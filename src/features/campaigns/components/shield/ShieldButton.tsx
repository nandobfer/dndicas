"use client"

import { useEffect, useState } from "react"
import { AnimatePresence } from "framer-motion"
import { Shield } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { usePlayQueue } from "../../hooks/useCampaignPlay"
import { useOpenPacing } from "../../hooks/usePlayPacing"
import { usePreparationUse } from "../../hooks/usePreparationTelemetry"
import { useShieldState } from "../../hooks/useShieldState"
import type { AlertKind } from "../../play/pacing"
import { onOpenShield } from "../../play/open-shield"
import { onTokenPlacing } from "../../tokens/place-token"
import { useHeaderAlert } from "../../table/header-alerts"
import type { Campaign } from "../../types"
import { PreparationWindow } from "../table/PreparationWindow"
import { ShieldWindow } from "./ShieldWindow"

const PACE_NEWS: Record<AlertKind, string> = { climax: "hora de guardar tempo para o clímax", end: "o tempo combinado acabou" }

/** Escudo do Mestre na mesa (DND-131). A fila de salvamento vive aqui: fechar a janela não interrompe o que falta enviar. */
export function ShieldButton({ campaign, paused, openScript, openScenes }: { campaign: Campaign; paused: boolean; openScript: (sessionId: string) => void; openScenes: () => void }) {
    const [view, set] = useShieldState(campaign.me.userId, campaign.id)
    usePreparationUse("preparacao_escudo_aberto", view.open)
    const queue = usePlayQueue(campaign.id)
    const [attention, call] = useState(0)
    const unsaved = queue.waiting || queue.queue.refused.length > 0
    const alert = useOpenPacing(campaign.id, queue)
    // Com a janela aberta, o aviso está nela.
    const news = [...(unsaved ? ["há alterações por salvar"] : []), ...(alert && !view.open ? [PACE_NEWS[alert.kind]] : [])]
    useHeaderAlert("shield", news.length > 0 && `Escudo: ${news.join("; ")}`)
    useEffect(
        () =>
            onOpenShield((request) => {
                if (request.campaignId !== campaign.id) return false
                set({ open: true, playId: null, sessionId: request.sessionId, sceneId: null })
                call((count) => count + 1)
                return true
            }),
        [campaign.id, set],
    )
    // O mestre vai posicionar um token: o escudo sai da frente e, reaberto, está onde ficou.
    useEffect(() => onTokenPlacing(campaign.id, () => set({ open: false })), [campaign.id, set])
    return (
        <>
            <Button
                size="sm"
                variant="outline"
                aria-haspopup="dialog"
                aria-expanded={view.open}
                aria-label={news.length ? `Escudo: ${news.join("; ")}` : undefined}
                onClick={() => {
                    set({ open: true })
                    call((count) => count + 1)
                }}
            >
                <Shield aria-hidden />
                Escudo{news.length ? " •" : ""}
            </Button>
            <AnimatePresence>
                {view.open && (
                    <PreparationWindow key="shield" title="Escudo do Mestre" size="shield" attention={attention} close={() => set({ open: false })} layout={view.layout} onLayoutChange={(layout) => set({ layout })}>
                        <ShieldWindow campaign={campaign} paused={paused} view={view} set={set} queue={queue} openScript={openScript} openScenes={openScenes} />
                    </PreparationWindow>
                )}
            </AnimatePresence>
        </>
    )
}
