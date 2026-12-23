"use client"

import { useEffect, useRef, useState } from "react"
import { ImagePlay, Loader2, MonitorUp, Presentation, Swords } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalTitle } from "@/components/ui/glass-modal"
import { apiErrorCode, apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { requestOpenCombat } from "../../combat/open-combat"
import { base, readMedia } from "../../hooks/useCampaignMedia"
import { useCampaignPlaces } from "../../hooks/useCampaignPlaces"
import { useCampaignScenes, type Command } from "../../hooks/useCampaignScenes"
import type { Material } from "../../media/schema"
import type { PlayScriptDto } from "../../play/dto"
import { hasEncounter } from "../../play/view"
import type { Place } from "../../floors/schema"
import { publicationOf, publishText } from "../../scenes/publish"
import type { Library } from "../../scenes/schema"
import { MasterOnlyCheck } from "../preparation/scene-prep/MasterOnlyCheck"
import { MediaShareDialog } from "../media/MediaShareDialog"
import { WindowSection } from "../window"
import { EncounterActions } from "./EncounterActions"
import { useShield } from "./shield-context"

type Scene = PlayScriptDto["scenes"][number]

/**
 * O que esta cena leva para a mesa. Cada ação é um pedido do mestre feito na hora: nada acontece ao abrir a cena, ao pôr em jogo nem
 * quando a conexão volta. O servidor confere cada uma pelas regras de sempre.
 */
export function SceneActions({ scene }: { scene: Scene }) {
    const { campaign, script, paused, openScript } = useShield()
    const encounter = hasEncounter(script.blocks, scene.id)
    const sessionId = script.session.id
    const prepare = sessionId !== null && (!scene.sceneId || !scene.imageId)
    return (
        <WindowSection title="Na mesa" Icon={Presentation}>
            <div className="flex flex-wrap items-center gap-1.5">
                {scene.sceneId && <PublishScene sceneId={scene.sceneId} />}
                {scene.imageId && <ShowImage imageId={scene.imageId} />}
                {encounter && (
                    <Button size="sm" variant="outline" disabled={paused} onClick={() => requestOpenCombat(campaign.id) || toast.info("O combate precisa de uma cena publicada na mesa.")}>
                        <Swords aria-hidden /> Abrir combate
                    </Button>
                )}
                {prepare && (
                    <Button size="sm" variant="ghost" onClick={() => openScript(sessionId)}>
                        {scene.sceneId ? "Ligar imagem" : scene.imageId ? "Ligar cena da mesa" : "Ligar cena ou imagem"}
                    </Button>
                )}
            </div>
            {encounter && <p className="text-xs text-white/60">“Abrir combate” só mostra a janela. “Iniciar encontro” leva as criaturas preparadas para a cena e monta a ordem.</p>}
            {sessionId !== null && script.blocks.map((block) => block.sceneId === scene.id && block.content.kind === "encounter" && <EncounterActions key={block.id} sessionId={sessionId} blockId={block.id} />)}
        </WindowSection>
    )
}

function PublishScene({ sceneId }: { sceneId: string }) {
    const { campaign, paused } = useShield()
    const { list, save, locked, busy } = useCampaignScenes(campaign, paused)
    const places = useCampaignPlaces(campaign, true)
    /** O que a janela mostrou ao abrir: a confirmação vale para isso. `error`: algo mudou, e ela pergunta de novo. */
    const [confirm, ask] = useState<{ cmd: Command; description: string; secret: string[]; error?: string }>()
    const [allowed, allow] = useState(false)
    const scene = list.data?.items.find((item) => item.id === sceneId)
    const active = list.data?.active
    if (!list.data) return list.lost ? null : <Loader2 className="size-4 animate-spin text-white/50 motion-reduce:animate-none" aria-label="Conferindo a cena da mesa" />
    if (!scene) return null
    const current = active?.id === scene.id
    const confirmation = (library: Library, rows: Place[], error?: string) => {
        const now = library.items.find((item) => item.id === sceneId)
        if (!now) return undefined
        const place = rows.find((row) => row.floors.some((floor) => floor.sceneId === sceneId))
        const { stamp, secret } = publicationOf(now, place, library.items)
        return { cmd: { scene: now, action: "activate" as const, operation: randomId(), version: library.version, publication: stamp }, description: publishText(library.active, place), secret, error }
    }
    const askAgain = async (asked: Command, error: string) => {
        allow(false)
        ask((prev) => prev && { ...prev, error })
        const [library, rows] = await Promise.all([list.refetch(), places.refetch()])
        if (library.data && rows.data) ask((prev) => (prev?.cmd === asked ? confirmation(library.data, rows.data, error) : prev))
    }
    if (current && active.revision === scene.revision) return <span className="rounded-full border border-emerald-400/40 px-2.5 py-1 text-xs text-emerald-200">Os jogadores estão vendo “{scene.name}”</span>
    return (
        <>
            <Button
                size="sm"
                variant="outline"
                disabled={locked || !places.ready}
                onClick={() => {
                    allow(false)
                    ask(confirmation(list.data!, places.items))
                }}
            >
                <MonitorUp aria-hidden /> {current ? "Publicar alterações" : "Publicar na mesa"}
            </Button>
            <ConfirmDialog
                open={Boolean(confirm)}
                onOpenChange={(open) => !open && ask(undefined)}
                title={`Publicar “${scene.name}” na mesa?`}
                description={confirm?.description}
                confirmLabel="Publicar"
                pending={busy}
                confirmDisabled={!!confirm?.secret.length && !allowed}
                onConfirm={() => {
                    if (!confirm) return
                    save({ ...confirm.cmd, confirmed: allowed }).then(
                        () => {
                            ask(undefined)
                            toast.success("Cena publicada na mesa.")
                        },
                        (error) => {
                            if (apiErrorCode(error) === "PUBLICATION_CHANGED") return void askAgain(confirm.cmd, apiErrorMessage(error, "O que vai para a mesa mudou. Confira de novo."))
                            ask(undefined)
                            toast.error(apiErrorMessage(error, "Não foi possível publicar a cena. Confira a mesa e tente de novo."))
                        },
                    )
                }}
            >
                <MasterOnlyCheck names={confirm?.secret ?? []} checked={allowed} onChange={allow} />
                {confirm?.error && (
                    <p role="alert" className="text-sm text-amber-200">
                        {confirm.error}
                    </p>
                )}
            </ConfirmDialog>
        </>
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
