"use client"

import { useRef } from "react"
import { Loader2, MonitorUp } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { useActivateScene, useActivationHeld, type ActivationTarget } from "../../hooks/useActivateScene"
import { useCampaignPlaces } from "../../hooks/useCampaignPlaces"
import { useCampaignScenes } from "../../hooks/useCampaignScenes"
import type { PlayScriptDto } from "../../play/dto"
import { goTo } from "../../play/rules"
import type { Library, Scene } from "../../scenes/schema"
import { isOnTable, problemText, shownAs } from "../../scenes/view"
import { ActivateSceneDialog } from "../scenes/ActivateSceneDialog"
import { useShield } from "./shield-context"

type ScriptScene = PlayScriptDto["scenes"][number]
type Situation = { at: "none" | "lost" | "checking" | "unavailable" } | { at: "blocked"; reason: string } | { at: "ready"; scene: Scene; library: Library }

function situationOf({ link, sceneId }: ScriptScene, list: { data?: Library; paused?: boolean; lost?: boolean }): Situation {
    if (link !== "linked") return { at: link }
    if (!list.data) return { at: list.paused || list.lost ? "unavailable" : "checking" }
    const { items, broken } = list.data
    if (broken.some((row) => row.id === sceneId)) return { at: "blocked", reason: problemText({ reason: "map", sceneId: sceneId! }) }
    const scene = items.find((row) => row.id === sceneId)
    if (!scene) return { at: "lost" }
    return !isOnTable(scene) && scene.missing.length ? { at: "blocked", reason: problemText(scene.missing[0]!) } : { at: "ready", scene, library: list.data }
}

/**
 * O mapa ligado a uma cena do roteiro (DND-159). Pôr em jogo leva os dois juntos, partida e mapa, e só com conexão. Sem mapa pronto ou sem
 * resposta, o mestre ainda conduz a cena: aí muda só a partida, pela fila de sempre.
 */
export function useSceneOnTable(scene: ScriptScene) {
    const { campaign, play, state, running, paused, unsent, send } = useShield()
    const linked = scene.link === "linked"
    const { list, locked } = useCampaignScenes(campaign, paused, { active: linked })
    const places = useCampaignPlaces(campaign, linked)
    const status = useRef<HTMLParagraphElement>(null)
    const isMine = (target: ActivationTarget) => (target.play ? target.play.command.sceneId === scene.id : target.sceneId === scene.sceneId)
    const activation = useActivateScene(campaign, {
        list,
        places,
        shows: isMine,
        onDone: () => {
            const at = document.activeElement
            // Quem já foi escrever uma anotação não perde o foco.
            if (!at?.matches("input, textarea, [contenteditable=true]")) status.current?.focus({ preventScroll: true })
        },
    })
    const situation = situationOf(scene, list)
    const command = goTo(state, scene.id)
    const { failure } = activation
    const unknown = !!failure?.unknown
    const held = useActivationHeld(campaign)
    return {
        scene,
        situation,
        activation,
        status,
        playing: state.current.sceneId === scene.id,
        sending: !!activation.sending && isMine(activation.sending),
        held,
        /** O pedido de agora parte do que está salvo: espera o que ainda está sendo enviado. */
        blocked: locked || !places.ready || unsent || held,
        /** Um pedido sem desfecho conhecido, desta cena ou de outra: antes de qualquer nova ação, o mestre confere. */
        unknown,
        failure: failure && (unknown || isMine(failure.target)) ? failure : undefined,
        start: () => {
            if (held) return
            if (situation.at === "none") send(command)
            else if (situation.at === "ready" && running && play) activation.activate({ sceneId: situation.scene.id, play: { id: play.play.id, command } })
        },
        show: () => scene.sceneId && activation.activate({ sceneId: scene.sceneId }),
        conduct: () => {
            if (held) return
            activation.dismiss()
            send(command)
        },
    }
}
export type SceneOnTableState = ReturnType<typeof useSceneOnTable>

function textOf({ situation, activation, sending }: SceneOnTableState): string {
    if (activation.sending && !sending) return "Outro mapa está indo para a mesa. Espere terminar."
    switch (situation.at) {
        case "none":
            return "Esta cena não tem mapa ligado. A mesa continua como está."
        case "lost":
            return "O mapa ligado a esta cena foi excluído."
        case "checking":
            return "Conferindo o mapa da mesa…"
        case "unavailable":
            return "Não foi possível conferir o mapa da mesa."
        case "blocked":
            return `O mapa desta cena ainda não pode ir para a mesa. ${situation.reason}`
    }
    const { scene, library } = situation
    if (sending) return `Levando “${scene.name}” para a mesa…`
    if (scene.state === "active") return `Os jogadores estão vendo “${shownAs(scene).name}”.`
    if (scene.state === "floor") return `“${shownAs(scene).name}” está na mesa${scene.floor ? `, no andar ${scene.floor}` : ""}.`
    return library.active ? `A mesa mostra “${library.active.name}”.` : "A mesa está sem mapa."
}

/** O que os jogadores veem agora em relação a esta cena, e o que fazer quando não é o mapa dela. */
export function SceneOnTable({ table }: { table: SceneOnTableState }) {
    const { running, paused, script, openScript, openScenes } = useShield()
    const { situation, activation, playing, sending, held, blocked, failure, unknown, status } = table
    const shown = situation.at === "ready" && isOnTable(situation.scene)
    const warning = ["lost", "blocked", "unavailable"].includes(situation.at) || (situation.at === "ready" && playing && !shown)
    const relink = failure?.code === "SCENE_LINK_LOST" || failure?.code === "SCENE_UNLINKED"
    const sessionId = script.session.id
    return (
        <div className="space-y-2 pointer-coarse:[&_button]:min-h-11">
            <p ref={status} role="status" tabIndex={-1} className={cn("break-words text-xs outline-none", shown ? "text-emerald-200" : warning ? "text-amber-200" : "text-white/60")}>
                {textOf(table)}
            </p>
            {situation.at === "blocked" && (
                <Button size="sm" variant="outline" onClick={openScenes}>
                    Resolver em Cenas
                </Button>
            )}
            {shown && situation.scene.pending && (
                <p className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                    <span className="mr-auto">Há alterações desta cena que os jogadores ainda não veem.</span>
                    <Button size="sm" variant="ghost" onClick={openScenes}>
                        Revisar em Cenas
                    </Button>
                </p>
            )}
            {situation.at === "ready" && !shown && (!running || playing) && (
                <Button size="sm" variant="outline" disabled={blocked} onClick={table.show}>
                    {sending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <MonitorUp aria-hidden />} Mostrar este mapa
                </Button>
            )}
            {failure && (
                <div role="alert" className="space-y-2 rounded-lg border border-rose-400/30 bg-rose-500/10 p-2 text-xs text-rose-100">
                    <p className="break-words">{failure.message}</p>
                    <div className="flex flex-wrap gap-1.5">
                        {unknown && (
                            <Button size="sm" variant="outline" disabled={!!activation.sending || paused} onClick={activation.check}>
                                Conferir a mesa
                            </Button>
                        )}
                        {!relink && !unknown && (
                            <Button size="sm" variant="outline" disabled={blocked} onClick={failure.target.play ? table.start : table.show}>
                                Tentar de novo
                            </Button>
                        )}
                        {failure.target.play && running && !playing && !held && (
                            <Button size="sm" variant="ghost" onClick={table.conduct}>
                                Conduzir sem trocar o mapa
                            </Button>
                        )}
                        {relink && sessionId !== null && (
                            <Button size="sm" variant="outline" onClick={() => openScript(sessionId)}>
                                Ligar mapa
                            </Button>
                        )}
                    </div>
                </div>
            )}
            {paused && situation.at === "ready" && running && !playing && !failure && <p className="text-xs text-white/60">Sem conexão com a mesa, o mapa não pode ser trocado agora.</p>}
            <ActivateSceneDialog activation={activation} />
        </div>
    )
}

/** Pôr em jogo ou retomar. Um toque troca partida e mapa; sem mapa pronto, conduz só a partida, e o botão diz isso. */
export function PlayScene({ table, label }: { table: SceneOnTableState; label: string }) {
    const { paused } = useShield()
    const { situation, sending, held, blocked, failure } = table
    const main = situation.at === "none" || situation.at === "checking" || situation.at === "ready"
    const alone = !held && (!main || (situation.at === "ready" && paused && !failure))
    return (
        <>
            {main && (
                <Button size="sm" disabled={held || situation.at === "checking" || (situation.at === "ready" && blocked)} aria-busy={sending} onClick={table.start}>
                    {sending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <MonitorUp aria-hidden />} {label}
                </Button>
            )}
            {alone && (
                <Button size="sm" variant={main ? "outline" : "default"} onClick={table.conduct}>
                    Conduzir sem trocar o mapa
                </Button>
            )}
        </>
    )
}
