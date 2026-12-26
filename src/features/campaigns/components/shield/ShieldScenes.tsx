"use client"

import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Undo2 } from "lucide-react"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { SCENE_MARK_LABELS, SCENE_MARKS, type SceneMark } from "../../play/constants"
import { rowText } from "../../play/pacing"
import { markScene, nextScene } from "../../play/rules"
import { blocksIn, sessionEnds } from "../../session-prep/view"
import { shortDate } from "../preparation/materials/materials-ui"
import { JournalBody } from "../journal/JournalBody"
import { SceneActions } from "./SceneActions"
import { SceneImprovisations } from "./SceneImprovisations"
import { PlayScene, useSceneOnTable } from "./SceneOnTable"
import { ShieldBlock } from "./ShieldBlock"
import { RouteModeBadge } from "../preparation/routes/routes-ui"
import { SceneRouteNote, useOut, useRouteScene } from "./ShieldRoute"
import { useShield } from "./shield-context"

const TONES: Record<SceneMark, string> = { done: "#34D399", postponed: "#FBBF24", skipped: "#9CA3AF" }
/** Dar a marca a uma cena; "Concluída" é o estado, "Concluir" o pedido. */
const MARK_ACTIONS: Record<SceneMark, string> = { done: "Concluir", postponed: "Adiar", skipped: "Pular" }

function SceneChips({ id }: { id: string }) {
    const { state, script, pacing } = useShield()
    const settings = state.pace?.settings
    const row = settings?.on ? pacing?.rows.find((item) => item.id === id) : undefined
    const time = row && rowText(row)
    const mark = state.scenes[id]?.mark
    const before = script.before[id]
    const route = useRouteScene(id)
    return (
        <>
            {state.current.sceneId === id && <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">Em jogo</span>}
            {mark && <RarityChip color={TONES[mark]}>{SCENE_MARK_LABELS[mark]}</RarityChip>}
            {route && route.mode !== "keep" && <RouteModeBadge mode={route.mode} className="px-2 py-0.5 text-[11px]" />}
            {!mark && before && (
                <span className="text-[11px] text-white/50">
                    {SCENE_MARK_LABELS[before.mark]} antes, em {shortDate(new Date(before.at).toISOString())}
                </span>
            )}
            {row && settings?.climax === id && <span className="rounded-full border border-primary/60 px-2 py-0.5 text-[11px] font-semibold text-white">Clímax</span>}
            {time && <span className="text-[11px] tabular-nums text-white/60">{time}</span>}
        </>
    )
}

export function ShieldScenes() {
    const { script, view } = useShield()
    const at = script.scenes.findIndex((scene) => scene.id === view.sceneId)
    return at < 0 ? <SceneList /> : <SceneReading at={at} />
}

function SceneList() {
    const { script, state, play, set, openScript } = useShield()
    const { end } = sessionEnds(script.blocks)
    const out = useOut()
    const sessionId = script.session.id
    if (sessionId === null) return <p className="rounded-xl border border-dashed border-white/15 p-4 text-sm text-white/70">Esta sessão não estava no plano, então não há roteiro para mostrar.</p>
    if (!script.scenes.length && !end.length)
        return (
            <div className="space-y-3 rounded-xl border border-dashed border-white/15 p-4 text-sm text-white/70">
                <p>Esta sessão ainda não tem cenas no roteiro. Você pode começar a partida assim mesmo e registrar o que acontecer.</p>
                <Button size="sm" variant="outline" onClick={() => openScript(sessionId)}>
                    Abrir na preparação
                </Button>
            </div>
        )
    const next = nextScene(state, script.scenes.map((scene) => scene.id), out)
    const rows = script.scenes.map((scene, index) => ({ scene, index }))
    const row = ({ scene, index }: (typeof rows)[number]) => (
        <li key={scene.id}>
            <button
                type="button"
                onClick={() => set({ sceneId: scene.id })}
                className={cn("flex min-h-11 w-full items-start gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary/60 motion-reduce:transition-none", state.current.sceneId === scene.id && "border-primary/60")}
            >
                <span className="mt-0.5 w-5 shrink-0 text-right text-xs tabular-nums text-white/50">{index + 1}</span>
                <span className="min-w-0 flex-1 space-y-1">
                    <span className="block break-words font-medium text-white">{scene.title}</span>
                    <span className="flex flex-wrap items-center gap-1.5 empty:hidden">
                        <SceneChips id={scene.id} />
                        {scene.id === next && state.current.revision > 0 && <span className="text-[11px] text-white/50">Próxima</span>}
                    </span>
                </span>
                <ChevronRight className="mt-0.5 size-4 shrink-0 text-white/40" aria-hidden />
            </button>
        </li>
    )
    return (
        <div className="space-y-3">
            <p className="text-xs text-white/60">Abra as cenas em qualquer ordem. Consultar não muda a partida nem a mesa; pôr em jogo leva o mapa junto.</p>
            {play?.play.status === "open" && <SceneImprovisations scene={null} />}
            <ol aria-label="Cenas do roteiro" className="space-y-1.5">
                {rows.filter(({ scene }) => !out.has(scene.id)).map(row)}
            </ol>
            {out.size > 0 && (
                <details>
                    <summary className="min-h-9 cursor-pointer rounded-md text-sm text-white/70 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-ring">Fora deste caminho ({out.size})</summary>
                    <ol aria-label="Cenas fora deste caminho" className="space-y-1.5 pt-2">
                        {rows.filter(({ scene }) => out.has(scene.id)).map(row)}
                    </ol>
                </details>
            )}
            {end.length > 0 && (
                <details className="group/end">
                    <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                        <span className="mr-auto">Fim da sessão</span>
                        <ChevronDown className="size-4 transition-transform group-open/end:rotate-180 motion-reduce:transition-none" aria-hidden />
                    </summary>
                    <div className="space-y-2 pt-2">
                        {end.map((block) => (
                            <ShieldBlock key={block.id} block={block} />
                        ))}
                    </div>
                </details>
            )}
        </div>
    )
}

function SceneReading({ at }: { at: number }) {
    const { campaign, script, state, play, running, set, send } = useShield()
    const scene = script.scenes[at]!
    const blocks = blocksIn(script.blocks, scene.id)
    const now = state.scenes[scene.id]
    const table = useSceneOnTable(scene)
    const { playing } = table
    const go = (to: number) => set({ sceneId: script.scenes[to]!.id })
    const mark = (value: SceneMark | null) => send(markScene(state, scene.id, value))
    return (
        <section aria-label={scene.title} className="space-y-3">
            <div className="flex items-center gap-1">
                <Button size="sm" variant="ghost" className="mr-auto" onClick={() => set({ sceneId: null })}>
                    <ArrowLeft aria-hidden /> Todas as cenas
                </Button>
                <Button size="icon" variant="ghost" className="size-9 pointer-coarse:size-11" disabled={at === 0} aria-label="Cena anterior" onClick={() => go(at - 1)}>
                    <ChevronLeft aria-hidden />
                </Button>
                <span className="text-xs tabular-nums text-white/60">
                    {at + 1} de {script.scenes.length}
                </span>
                <Button size="icon" variant="ghost" className="size-9 pointer-coarse:size-11" disabled={at === script.scenes.length - 1} aria-label="Próxima cena do roteiro" onClick={() => go(at + 1)}>
                    <ChevronRight aria-hidden />
                </Button>
            </div>
            <header className="space-y-1.5">
                <h3 className="break-words text-base font-semibold text-white">{scene.title}</h3>
                <p className="flex flex-wrap items-center gap-1.5 empty:hidden">
                    <SceneChips id={scene.id} />
                </p>
                {scene.summary && (
                    <div className="text-sm text-white/75">
                        <JournalBody campaignId={campaign.id} mentions={script.entries} images={script.images} catalogImages={script.catalogImages}>
                            {scene.summary}
                        </JournalBody>
                    </div>
                )}
            </header>
            <SceneRouteNote id={scene.id} />
            {running && (
                <div role="group" aria-label="Andamento da cena" className="flex flex-wrap gap-1.5 pointer-coarse:[&>button]:min-h-11">
                    {!playing && <PlayScene table={table} label={now?.mark ? "Retomar cena" : "Pôr em jogo"} />}
                    {SCENE_MARKS.filter((value) => value !== now?.mark).map((value) => (
                        <Button key={value} size="sm" variant={playing && value === "done" ? "default" : "outline"} onClick={() => mark(value)}>
                            {MARK_ACTIONS[value]}
                        </Button>
                    ))}
                    {now?.mark && (
                        <Button size="sm" variant="ghost" onClick={() => mark(null)}>
                            <Undo2 aria-hidden /> Tirar marca
                        </Button>
                    )}
                </div>
            )}
            {play?.play.status !== "closed" && <SceneActions key={scene.id} scene={scene} table={table} />}
            {play?.play.status !== "closed" && <SceneImprovisations key={`improvisations-${scene.id}`} scene={scene} />}
            {blocks.length ? blocks.map((block) => <ShieldBlock key={block.id} block={block} />) : <p className="text-sm text-white/60">Nada escrito para esta cena.</p>}
        </section>
    )
}
