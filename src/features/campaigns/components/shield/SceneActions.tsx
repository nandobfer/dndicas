"use client"

import { useEffect, useRef, useState } from "react"
import { ImagePlay, Loader2, Presentation, Swords } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalTitle } from "@/components/ui/glass-modal"
import { requestOpenCombat } from "../../combat/open-combat"
import { base, readMedia } from "../../hooks/useCampaignMedia"
import type { Material } from "../../media/schema"
import type { PlayScriptDto } from "../../play/dto"
import { hasEncounter } from "../../play/view"
import { MediaShareDialog } from "../media/MediaShareDialog"
import { WindowSection } from "../window"
import { EncounterActions } from "./EncounterActions"
import { SceneOnTable, type SceneOnTableState } from "./SceneOnTable"
import { useShield } from "./shield-context"

type Scene = PlayScriptDto["scenes"][number]

/**
 * O que esta cena leva para a mesa. Cada ação é um pedido do mestre feito na hora: nada acontece ao abrir a cena nem quando a conexão
 * volta. O servidor confere cada uma pelas regras de sempre.
 */
export function SceneActions({ scene, table }: { scene: Scene; table: SceneOnTableState }) {
    const { campaign, script, paused, openScript } = useShield()
    const encounter = hasEncounter(script.blocks, scene.id)
    const sessionId = script.session.id
    const prepare = sessionId !== null && (!scene.sceneId || !scene.imageId)
    return (
        <WindowSection title="Na mesa" Icon={Presentation}>
            <SceneOnTable table={table} />
            <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
                {scene.imageId && <ShowImage imageId={scene.imageId} />}
                {encounter && (
                    <Button size="sm" variant="outline" disabled={paused} onClick={() => requestOpenCombat(campaign.id) || toast.info("O combate precisa de uma cena ativa na mesa.")}>
                        <Swords aria-hidden /> Abrir combate
                    </Button>
                )}
                {prepare && (
                    <Button size="sm" variant="ghost" onClick={() => openScript(sessionId)}>
                        {scene.sceneId ? "Ligar imagem" : scene.imageId ? "Ligar mapa" : "Ligar mapa ou imagem"}
                    </Button>
                )}
            </div>
            {encounter && <p className="text-xs text-white/60">“Abrir combate” só mostra a janela. “Iniciar encontro” leva as criaturas preparadas para a cena e monta a ordem.</p>}
            {sessionId !== null && script.blocks.map((block) => block.sceneId === scene.id && block.content.kind === "encounter" && <EncounterActions key={block.id} sessionId={sessionId} blockId={block.id} />)}
        </WindowSection>
    )
}

function ShowImage({ imageId }: { imageId: string }) {
    const { campaign, paused } = useShield()
    const [item, show] = useState<Material>()
    const [busy, wait] = useState(false)
    const alive = useRef(true)
    useEffect(() => {
        alive.current = true
        return () => void (alive.current = false)
    }, [])
    async function open() {
        wait(true)
        try {
            const image = await readMedia<Material>(`${base(campaign)}/${imageId}`)
            // Já apresentada antes: quem recebe e a revisão são os do compartilhamento.
            const found = image.shareId ? await readMedia<Material>(`${base(campaign)}/shares/${image.shareId}`) : image
            if (alive.current) show(found)
        } catch {
            if (alive.current) toast.error("Não foi possível abrir a imagem. Tente de novo.")
        } finally {
            if (alive.current) wait(false)
        }
    }
    return (
        <>
            <Button size="sm" variant="outline" disabled={paused || busy} onClick={() => void open()}>
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <ImagePlay aria-hidden />} Apresentar imagem
            </Button>
            <GlassModal open={Boolean(item)} onOpenChange={(next) => !next && show(undefined)}>
                <GlassModalContent size="md">
                    <GlassModalTitle>Apresentar imagem</GlassModalTitle>
                    <GlassModalDescription>Os jogadores só veem depois que você confirmar.</GlassModalDescription>
                    {item && <MediaShareDialog campaign={campaign} item={item} close={() => show(undefined)} changed={() => undefined} />}
                </GlassModalContent>
            </GlassModal>
        </>
    )
}
