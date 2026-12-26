"use client"

import { ArrowDown, ArrowUp, Check, CircleDashed, ExternalLink, Link2, Link2Off, MapPinned, Minus, MoreHorizontal, PencilLine, RefreshCw, Trash2, type LucideIcon } from "lucide-react"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { SCENE_BLOCKS, SCENE_TYPE_LABELS } from "../../../session-prep/constants"
import type { PrepSceneDto } from "../../../session-prep/dto"
import { readiness, RESOURCE_KIND_LABELS, RESOURCE_STATE_LABELS, type PrepResource, type ResourceState } from "../../../session-prep/resources"
import { timeText } from "../../../session-prep/timing"
import { blocksIn } from "../../../session-prep/view"
import { usePreparationNavigation } from "../preparation-navigation"
import { RouteModeBadge } from "../routes/routes-ui"
import { PlaceBadge } from "../scene-prep/PlaceBadge"
import { BlockList } from "./BlockList"
import { useScript } from "./script-context"

const chip = "rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-white/70"

/** Uma cena do roteiro. Nome, resumo e ordem são os do plano: a linha do tempo mostra os mesmos. */
export function SceneSection({ scene, index }: { scene: PrepSceneDto; index: number }) {
    const { dto, editable, available, actions, ask, running } = useScript()
    const blocks = blocksIn(dto.blocks, scene.id)
    const pace = blocks.flatMap(({ content }) => (content.kind === "pace" ? [content] : []))[0]
    const route = dto.route?.scenes.find((row) => row.id === scene.id)
    const own = editable && !scene.played
    const move = (to: number) => void actions.scene(dto.session.id, dto.planRevision, { type: "move", id: scene.id, index: to })
    const redoing = running && dto.run?.rewriting?.id === scene.id
    return (
        <section id={`script-${scene.id}`} tabIndex={-1} aria-labelledby={`scene-title-${scene.id}`} aria-busy={redoing || undefined} data-testid="script-scene" className={cn("scroll-mt-28 space-y-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4 outline-none focus-visible:ring-2 focus-visible:ring-primary/60", redoing && "animate-pulse motion-reduce:animate-none")}>
            <header className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                    <h4 id={`scene-title-${scene.id}`} className="break-words text-base font-semibold text-white">
                        <span className="text-white/50">{index + 1}.</span> {scene.title}
                    </h4>
                    <p className="flex flex-wrap gap-1.5">
                        {pace && (
                            <>
                                <span className={chip}>{SCENE_TYPE_LABELS[pace.type]}</span>
                                <span className={cn(chip, !pace.required && "border-dashed")}>{pace.required ? "Obrigatória" : "Opcional"}</span>
                                {pace.minutes !== null && <span className={chip}>{timeText(pace.minutes)}</span>}
                            </>
                        )}
                        {route && (route.mode !== "keep" || route.out) && <RouteModeBadge mode={route.mode} className="px-2 py-0.5 text-[11px]" />}
                        {route && !route.out && route.minutes !== null && route.minutes !== (pace?.minutes ?? null) && <span className={chip}>{timeText(route.minutes)} neste caminho</span>}
                        {scene.played && <span className={cn(chip, "border-emerald-400/35 text-emerald-100")}>Já jogada</span>}
                    </p>
                    {scene.summary && <p className="whitespace-pre-line break-words text-sm text-white/70">{scene.summary}</p>}
                </div>
                {own && (
                    <GlassDropdownMenu>
                        <GlassDropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label={`Ações da cena ${scene.title}`}>
                                <MoreHorizontal aria-hidden />
                            </Button>
                        </GlassDropdownMenuTrigger>
                        <GlassDropdownMenuContent align="end" collisionPadding={8} className="min-w-52 pointer-coarse:[&_[role=menuitem]]:py-2.5">
                            <GlassDropdownMenuItem onSelect={() => ask({ type: "scene", id: scene.id })}>
                                <PencilLine aria-hidden /> Nome e resumo…
                            </GlassDropdownMenuItem>
                            <GlassDropdownMenuItem disabled={!available} onSelect={() => ask({ type: "rewrite", mode: "redo", target: { type: "scene", id: scene.id }, title: scene.title })}>
                                <RefreshCw aria-hidden /> Refazer a cena…
                            </GlassDropdownMenuItem>
                            <GlassDropdownMenuItem disabled={index === 0} onSelect={() => move(index - 1)}>
                                <ArrowUp aria-hidden /> Mover para cima
                            </GlassDropdownMenuItem>
                            <GlassDropdownMenuItem disabled={index === dto.scenes.length - 1} onSelect={() => move(index + 1)}>
                                <ArrowDown aria-hidden /> Mover para baixo
                            </GlassDropdownMenuItem>
                            <GlassDropdownMenuItem className="text-red-300 focus:text-red-200" onSelect={() => ask({ type: "remove-scene", id: scene.id })}>
                                <Trash2 aria-hidden /> Remover…
                            </GlassDropdownMenuItem>
                        </GlassDropdownMenuContent>
                    </GlassDropdownMenu>
                )}
            </header>
            <BlockList sceneId={scene.id} blocks={blocks} kinds={SCENE_BLOCKS} label={scene.title} played={scene.played} />
            <ScenePlace scene={scene} own={own} />
            <SceneResources scene={scene} own={own} />
        </section>
    )
}

/** O lugar da cena: mapa, ambientação e o que os jogadores podem ver. */
function ScenePlace({ scene, own }: { scene: PrepSceneDto; own: boolean }) {
    const { places, openPlace } = useScript()
    const place = places.get(scene.id)
    if (!place || (!own && !place.run && !place.linked)) return null
    return (
        <div className="flex flex-wrap items-center gap-2">
            <PlaceBadge place={place} className="min-w-0 flex-1 basis-40" />
            <Button size="sm" variant="outline" aria-label={`${own ? "Preparar" : "Ver"} o lugar de ${scene.title}`} onClick={() => openPlace(scene.id)}>
                <MapPinned aria-hidden /> {own ? "Preparar lugar" : "Ver lugar"}
            </Button>
        </div>
    )
}

const STATE_ICONS: Record<ResourceState, LucideIcon> = { linked: Check, available: Link2, pending: CircleDashed, none: Minus }
const STATE_TONES: Record<ResourceState, string> = { linked: "text-emerald-200", available: "text-sky-200", pending: "text-amber-200", none: "text-white/40" }

/** O que a mesa já tem para esta cena. Ligar aqui não ativa nem mostra nada aos jogadores. */
function SceneResources({ scene, own }: { scene: PrepSceneDto; own: boolean }) {
    const { ready, total } = readiness(scene.resources)
    if (!scene.resources.length) return null
    return (
        <details className="rounded-xl border border-white/10 p-3 text-sm">
            <summary className="cursor-pointer rounded text-xs font-semibold text-white/80 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">
                Mesa: {total ? `${ready} de ${total} ${total === 1 ? "recurso" : "recursos"}` : "nada a preparar"}
            </summary>
            <ul className="space-y-2 pt-3">
                {scene.resources.map((resource) => (
                    <Resource key={resource.key} resource={resource} scene={scene} own={own} />
                ))}
            </ul>
        </details>
    )
}

function Resource({ resource: { kind, label, state, note, options }, scene, own }: { resource: PrepResource; scene: PrepSceneDto; own: boolean }) {
    const { dto, actions } = useScript()
    const navigation = usePreparationNavigation()
    const Icon = STATE_ICONS[state]
    const visual = kind === "scene" || kind === "image" ? kind : null
    const link = (id: string | null) => void actions.link(dto.session.id, dto.planRevision, scene.id, { kind: visual!, id })
    return (
        <li className="flex flex-wrap items-center gap-2">
            <Icon className={cn("size-4 shrink-0", STATE_TONES[state])} aria-hidden />
            <span className="min-w-0 flex-1 basis-40 break-words text-white/85">
                {label !== RESOURCE_KIND_LABELS[kind] && <span className="text-white/50">{RESOURCE_KIND_LABELS[kind]}: </span>}
                {label}
                <span className="text-xs text-white/50"> · {note || RESOURCE_STATE_LABELS[state]}</span>
            </span>
            {own && visual && state === "linked" && (
                <Button size="sm" variant="ghost" disabled={actions.busy} aria-label={`Desligar ${label}`} onClick={() => link(null)}>
                    <Link2Off aria-hidden /> Desligar
                </Button>
            )}
            {own &&
                visual &&
                options.map((option) => (
                    <Button key={option.id} size="sm" variant="outline" disabled={actions.busy} onClick={() => link(option.id)}>
                        <Link2 aria-hidden /> Ligar “{option.name}”
                    </Button>
                ))}
            {own && visual && state === "pending" && navigation && (
                <Button size="sm" variant="ghost" onClick={() => navigation.go({ area: visual === "scene" ? "cenas" : "biblioteca" })}>
                    <ExternalLink aria-hidden /> {visual === "scene" ? "Abrir Cenas" : "Abrir Biblioteca"}
                </Button>
            )}
        </li>
    )
}
