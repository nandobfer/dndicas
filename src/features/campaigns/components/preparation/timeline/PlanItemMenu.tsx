"use client"

import { useRef } from "react"
import { createPortal } from "react-dom"
import { usePortalHost } from "@/components/ui/portal-host"
import { ArrowDown, ArrowUp, CircleCheck, CircleDashed, FolderInput, ClipboardList, FlaskConical, GitBranch, GitMerge, MapPin, MapPinOff, PanelRight, Scissors, Sparkles, Trash2 } from "lucide-react"
import { DropdownMenuSeparator } from "@radix-ui/react-dropdown-menu"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { childKindsOf, PLAN_KIND_LABELS } from "../../../plan/constants"
import { canPrepare, runNotice } from "../../../chapters/view"
import { usePreparationNavigation } from "../preparation-navigation"
import { useTimeline, useTimelineActions, useTimelineChapters } from "./timeline-context"
import { PLAN_ICONS } from "./timeline-ui"

export interface MenuState {
    id: string
    x: number
    y: number
}

const Separator = () => <DropdownMenuSeparator className="my-1 h-px bg-white/10" />

/** Tudo o que o arraste faz no mapa também está aqui, para toque, teclado e lista. */
export function PlanItemMenu({ state, onClose }: { state: MenuState; onClose: () => void }) {
    const { tree, content, facts } = useTimeline()
    const host = usePortalHost()
    const { editable, open, add, branch, ask, run } = useTimelineActions()
    const chapters = useTimelineChapters()
    const navigation = usePreparationNavigation()
    const origin = useRef<Element | null>(typeof document === "undefined" ? null : document.activeElement)
    // O menu prende o foco enquanto está aberto: o que leva o foco a outro lugar espera ele fechar.
    const after = useRef<(() => void) | null>(null)
    const later = (action: () => void) => {
        after.current = action
    }
    const node = tree.byId.get(state.id)
    if (!node) return null
    const { id } = node
    const siblings = tree.childrenOf(node.parentId)
    const current = content.currentNodeId === id
    const prepared = node.status === "prepared"
    const preparation = chapters?.runs.get(id)
    const move = (index: number) => void run([{ type: "move", id, parentId: node.parentId, index }])
    return (
        <GlassDropdownMenu open onOpenChange={(next) => !next && onClose()}>
            {createPortal(
                <GlassDropdownMenuTrigger asChild>
                    <span aria-hidden tabIndex={-1} className="pointer-events-none fixed size-0" style={{ left: state.x, top: state.y }} />
                </GlassDropdownMenuTrigger>,
                host ?? document.body,
            )}
            <GlassDropdownMenuContent
                align="start"
                collisionPadding={8}
                aria-label={`Ações de ${node.title}`}
                className="max-h-(--radix-dropdown-menu-content-available-height) min-w-56 overflow-y-auto pointer-coarse:[&_[role=menuitem]]:py-2.5"
                onCloseAutoFocus={(event) => {
                    event.preventDefault()
                    if (origin.current instanceof HTMLElement && origin.current.isConnected) origin.current.focus({ preventScroll: true })
                    after.current?.()
                }}
            >
                <GlassDropdownMenuItem onSelect={() => later(() => open(id))}>
                    <PanelRight aria-hidden /> Abrir detalhes
                </GlassDropdownMenuItem>
                {node.kind === "session" && navigation && (
                    <GlassDropdownMenuItem onSelect={() => later(() => navigation.go({ area: "sessoes", script: id }))}>
                        <ClipboardList aria-hidden /> Abrir roteiro
                    </GlassDropdownMenuItem>
                )}
                {(node.kind === "scene" || node.kind === "session") && navigation && (
                    <GlassDropdownMenuItem onSelect={() => later(() => navigation.go({ simulate: id }))}>
                        <FlaskConical aria-hidden /> E se…
                    </GlassDropdownMenuItem>
                )}
                {preparation && (
                    <GlassDropdownMenuItem onSelect={() => later(() => chapters!.review(id))}>
                        <Sparkles aria-hidden /> {runNotice(preparation) === "ready" ? "Revisar preparação" : "Abrir preparação"}
                    </GlassDropdownMenuItem>
                )}
                {chapters?.editable && canPrepare(node, facts) && preparation?.state !== "running" && (
                    <GlassDropdownMenuItem onSelect={() => later(() => chapters.prepare([id]))}>
                        <Sparkles aria-hidden /> {preparation ? "Preparar de novo…" : "Preparar capítulo…"}
                    </GlassDropdownMenuItem>
                )}
                {editable && (
                    <>
                        {childKindsOf(node.kind).length > 0 && <Separator />}
                        {childKindsOf(node.kind).map((kind) => {
                            const Icon = PLAN_ICONS[kind]
                            return (
                                <GlassDropdownMenuItem key={kind} onSelect={() => later(() => add(kind, id))}>
                                    <Icon aria-hidden /> Adicionar {PLAN_KIND_LABELS[kind].toLowerCase()}
                                </GlassDropdownMenuItem>
                            )
                        })}
                        <Separator />
                        <GlassDropdownMenuItem disabled={node.order === 0} onSelect={() => move(node.order - 1)}>
                            <ArrowUp aria-hidden /> Mover antes
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem disabled={node.order === siblings.length - 1} onSelect={() => move(node.order + 1)}>
                            <ArrowDown aria-hidden /> Mover depois
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem onSelect={() => later(() => ask({ type: "move", id }))}>
                            <FolderInput aria-hidden /> Mover para…
                        </GlassDropdownMenuItem>
                        <Separator />
                        <GlassDropdownMenuItem onSelect={() => later(() => branch(id))}>
                            <GitBranch aria-hidden /> Abrir outra rota
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem onSelect={() => later(() => ask({ type: "connect", id }))}>
                            <GitMerge aria-hidden /> Reunir em…
                        </GlassDropdownMenuItem>
                        {node.kind === "chapter" && tree.childrenOf(id).length > 1 && (
                            <GlassDropdownMenuItem onSelect={() => later(() => ask({ type: "split", id }))}>
                                <Scissors aria-hidden /> Dividir capítulo…
                            </GlassDropdownMenuItem>
                        )}
                        <Separator />
                        <GlassDropdownMenuItem onSelect={() => void run([{ type: "set-current", id: current ? null : id }])}>
                            {current ? <MapPinOff aria-hidden /> : <MapPin aria-hidden />} {current ? "Tirar o momento atual" : "Marcar como momento atual"}
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem onSelect={() => void run([{ type: "update", id, changes: { status: prepared ? "suggested" : "prepared" } }])}>
                            {prepared ? <CircleDashed aria-hidden /> : <CircleCheck aria-hidden />} {prepared ? "Voltar a sugerido" : "Marcar como preparado"}
                        </GlassDropdownMenuItem>
                        <Separator />
                        <GlassDropdownMenuItem className="text-red-300 focus:text-red-200" onSelect={() => later(() => ask({ type: "remove", id }))}>
                            <Trash2 aria-hidden /> Excluir…
                        </GlassDropdownMenuItem>
                    </>
                )}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}
