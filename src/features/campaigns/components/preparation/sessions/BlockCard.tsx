"use client"

import { useId } from "react"
import { ArrowDown, ArrowUp, FolderInput, History, Loader2, Lock, LockOpen, MoreHorizontal, PencilLine, RefreshCw, Save, Shuffle, Sparkles, Swords, Trash2, Undo2, ZoomIn } from "lucide-react"
import { DropdownMenuSeparator } from "@radix-ui/react-dropdown-menu"
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuTrigger } from "@/components/ui/glass-dropdown-menu"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { ALOUD_BLOCKS, PREP_BLOCK_LABELS, SCENE_BLOCKS, type PrepBlockKind } from "../../../session-prep/constants"
import type { PrepBlockDto } from "../../../session-prep/dto"
import { sameContent } from "../../../session-prep/merge"
import type { PrepSuggestion } from "../../../session-prep/types"
import { changedTraces } from "../../../session-prep/view"
import { Segments } from "../structure/ProposalText"
import { BlockFields, type Learned } from "./BlockFields"
import { BlockAlerts, BlockText } from "./BlockText"
import { BLOCK_ICONS } from "./block-icons"
import { useScript, type ScriptDraft } from "./script-context"
import { SortableItem } from "./sortable"
import { MARKED } from "../../../hooks/useMarkedPlace"
import { markOf } from "../../../world/links"

const chip = "inline-flex items-center gap-1 rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-white/70"
const SUGGESTION_TITLES: Record<PrepSuggestion["reason"], string> = { update: "Versão nova da IA", redo: "Versão refeita", deepen: "Versão aprofundada", alternative: "Alternativa" }

export const blockTitle = ({ content }: Pick<PrepBlockDto, "content">) => content.title.trim() || PREP_BLOCK_LABELS[content.kind]

interface Move {
    /** Posição no grupo que se vê. */
    index: number
    count: number
    to: (index: number) => void
}

/** Um trecho do roteiro: para ler, para editar no lugar e com a sugestão da IA ao lado do que o mestre escreveu. */
export function BlockCard({ block, played, move }: { block: PrepBlockDto; played: boolean; move: Move }) {
    const { dto, editable, drafts, setDraft, openEncounter } = useScript()
    const heading = useId()
    const draft = drafts.get(block.id)
    const title = blockTitle(block)
    const own = editable && !played
    const { kind } = block.content
    const was = block.edited ? changedTraces(block.content, block.trace) : []
    const edit = () => setDraft(block.id, { sessionId: dto.session.id, sceneId: block.sceneId, title, content: block.content, base: block.content, revision: block.revision, picked: [], names: {} })
    return (
        <SortableItem id={block.id} title={title} disabled={!own || Boolean(draft)}>
            {(handle) => (
                <article
                    id={`script-${block.id}`}
                    data-mark={markOf("target", block.id)}
                    tabIndex={-1}
                    aria-labelledby={heading}
                    data-testid="script-block"
                    data-kind={kind}
                    className={cn(MARKED, "space-y-3 rounded-xl border border-white/10 bg-zinc-950/60 p-3 focus-visible:ring-2 focus-visible:ring-primary/60", ALOUD_BLOCKS.has(kind) && "border-l-4 border-l-amber-300/60", kind === "notes" && "border-dashed")}
                >
                    <header className="flex items-start gap-1">
                        {handle}
                        <div className="min-w-0 flex-1 pt-1">
                            <BlockHeading id={heading} kind={kind} title={block.content.title} />
                            {(block.locked || block.edited) && (
                                <p className="mt-1 flex flex-wrap gap-1">
                                    {block.locked && (
                                        <span className={chip}>
                                            <Lock className="size-3" aria-hidden /> Bloqueado
                                        </span>
                                    )}
                                    {block.edited && <span className={chip}>Editado por você</span>}
                                </p>
                            )}
                        </div>
                        {own && !draft && (
                            <Button size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label={`Editar ${title}`} onClick={edit}>
                                <PencilLine aria-hidden />
                            </Button>
                        )}
                        <BlockMenu block={block} title={title} own={own} editing={Boolean(draft)} move={move} onEdit={edit} />
                    </header>
                    {draft && own ? <BlockEditor id={block.id} draft={draft} current={block} /> : <BlockText content={block.content} trace={block.trace} known={dto} />}
                    {!draft && <BlockAlerts alerts={block.alerts} />}
                    {!draft && kind === "encounter" && (
                        <Button size="sm" variant="outline" aria-label={`Preparar o encontro: ${title}`} onClick={() => openEncounter(block.id)}>
                            <Swords aria-hidden /> Preparar encontro
                        </Button>
                    )}
                    {!draft && was.length > 0 && (
                        <details className="text-xs text-white/60">
                            <summary className="cursor-pointer rounded outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">O que a IA havia escrito</summary>
                            <div className="pt-2">
                                <Segments segments={was} />
                            </div>
                        </details>
                    )}
                    {block.suggestion && <Suggestion block={block} suggestion={block.suggestion} own={own} waiting={Boolean(draft)} title={title} />}
                </article>
            )}
        </SortableItem>
    )
}

export function BlockHeading({ id, kind, title }: { id?: string; kind: PrepBlockKind; title: string }) {
    const Icon = BLOCK_ICONS[kind]
    return (
        <h5 id={id} className="flex min-w-0 items-start gap-1.5 text-sm font-semibold text-white">
            <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 break-words">
                {PREP_BLOCK_LABELS[kind]}
                {title.trim() && <span className="font-normal text-white/80">: {title}</span>}
            </span>
        </h5>
    )
}

function BlockMenu({ block, title, own, editing, move, onEdit }: { block: PrepBlockDto; title: string; own: boolean; editing: boolean; move: Move; onEdit: () => void }) {
    const { dto, available, actions, ask } = useScript()
    const target = { type: "block", id: block.id } as const
    const rewrite = (mode: "redo" | "deepen" | "alternative") => ask({ type: "rewrite", mode, target, title })
    const blocked = !available || block.locked || editing
    const elsewhere = block.sceneId ? dto.scenes.some((scene) => scene.id !== block.sceneId && !scene.played) : (SCENE_BLOCKS as readonly PrepBlockKind[]).includes(block.content.kind) && dto.scenes.some((scene) => !scene.played)
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <Button size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label={`Ações de ${title}`}>
                    <MoreHorizontal aria-hidden />
                </Button>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end" collisionPadding={8} className="min-w-56 pointer-coarse:[&_[role=menuitem]]:py-2.5">
                {own && (
                    <>
                        <GlassDropdownMenuItem disabled={editing} onSelect={onEdit}>
                            <PencilLine aria-hidden /> Editar
                        </GlassDropdownMenuItem>
                        <DropdownMenuSeparator className="my-1 h-px bg-white/10" />
                        <GlassDropdownMenuItem disabled={blocked} onSelect={() => rewrite("deepen")}>
                            <ZoomIn aria-hidden /> Aprofundar…
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem disabled={blocked} onSelect={() => rewrite("alternative")}>
                            <Shuffle aria-hidden /> Pedir alternativa…
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem disabled={blocked} onSelect={() => rewrite("redo")}>
                            <RefreshCw aria-hidden /> Refazer…
                        </GlassDropdownMenuItem>
                        <DropdownMenuSeparator className="my-1 h-px bg-white/10" />
                        <GlassDropdownMenuItem onSelect={() => void actions.block(dto.session.id, block, { type: "lock", locked: !block.locked })}>
                            {block.locked ? <LockOpen aria-hidden /> : <Lock aria-hidden />} {block.locked ? "Desbloquear" : "Bloquear para a IA"}
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem disabled={move.index === 0} onSelect={() => move.to(move.index - 1)}>
                            <ArrowUp aria-hidden /> Mover para cima
                        </GlassDropdownMenuItem>
                        <GlassDropdownMenuItem disabled={move.index === move.count - 1} onSelect={() => move.to(move.index + 1)}>
                            <ArrowDown aria-hidden /> Mover para baixo
                        </GlassDropdownMenuItem>
                        {elsewhere && (
                            <GlassDropdownMenuItem disabled={editing} onSelect={() => ask({ type: "place", id: block.id })}>
                                <FolderInput aria-hidden /> Levar para outra cena…
                            </GlassDropdownMenuItem>
                        )}
                    </>
                )}
                <GlassDropdownMenuItem onSelect={() => ask({ type: "versions", blockId: block.id })}>
                    <History aria-hidden /> Histórico
                </GlassDropdownMenuItem>
                {own && (
                    <GlassDropdownMenuItem className="text-red-300 focus:text-red-200" onSelect={() => ask({ type: "remove-block", id: block.id })}>
                        <Trash2 aria-hidden /> Remover…
                    </GlassDropdownMenuItem>
                )}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}

/** Trecho em edição. O texto só vale depois de Salvar e fica guardado enquanto o mestre anda pela preparação. */
export function BlockEditor({ id, draft, current }: { id: string; draft: ScriptDraft; current?: PrepBlockDto }) {
    const { dto, setDraft, sending, save, errors } = useScript()
    const known = { ...dto, entries: [...dto.entries, ...draft.picked.filter((entry) => !dto.entries.some((row) => row.id === entry.id))], catalog: { ...dto.catalog, ...draft.names } }
    const change = (content: ScriptDraft["content"], learned?: Learned) =>
        setDraft(id, { ...draft, content, picked: learned?.entry ? [...draft.picked, learned.entry] : draft.picked, names: learned?.name ? { ...draft.names, [learned.name.key]: learned.name.name } : draft.names })
    const conflict = current && draft.base && !sameContent(current.content, draft.base)
    const error = errors.get(id)
    const saving = sending === id
    return (
        <form
            className="space-y-4"
            onSubmit={(event) => {
                event.preventDefault()
                if (!conflict) save(id)
            }}
        >
            {conflict && (
                <div role="alert" className="space-y-2 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                    <p>Este trecho mudou enquanto você escrevia. Seu texto continua aqui: confira o que está salvo antes de escolher qual fica.</p>
                    <details>
                        <summary className="cursor-pointer">Ver o que está salvo</summary>
                        <div className="pt-2">
                            <BlockText content={current.content} trace={current.trace} known={dto} />
                        </div>
                    </details>
                </div>
            )}
            <BlockFields id={id} content={draft.content} known={known} onChange={change} onMention={(entry) => setDraft(id, (now) => ({ ...now, picked: [...now.picked, entry] }))} />
            {error && (
                <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-sm text-amber-100">
                    {error}
                </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(id, null)}>
                    <Undo2 aria-hidden /> Descartar
                </Button>
                <Button type={conflict ? "button" : "submit"} size="sm" disabled={saving} onClick={conflict ? () => save(id, current) : undefined}>
                    {saving ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Save aria-hidden />} {conflict ? "Salvar por cima" : "Salvar"}
                </Button>
            </div>
        </form>
    )
}

/** O que a IA propõe no lugar do texto do mestre, que só muda se ele quiser. */
function Suggestion({ block, suggestion, own, waiting, title }: { block: PrepBlockDto; suggestion: PrepSuggestion; own: boolean; waiting: boolean; title: string }) {
    const { dto, actions } = useScript()
    const decide = (use: boolean) => void actions.block(dto.session.id, block, { type: "suggestion", use })
    return (
        <section aria-label={`${SUGGESTION_TITLES[suggestion.reason]} de ${title}`} data-testid="script-suggestion" className="space-y-3 rounded-xl border border-violet-400/40 bg-violet-500/10 p-3">
            <h6 className="flex items-center gap-1.5 text-xs font-semibold text-violet-100">
                <Sparkles className="size-3.5" aria-hidden /> {SUGGESTION_TITLES[suggestion.reason]}
            </h6>
            {suggestion.content.title && suggestion.content.title !== block.content.title && <p className="text-sm font-medium text-white">{suggestion.content.title}</p>}
            <BlockText content={suggestion.content} trace={suggestion.trace} known={dto} />
            <BlockAlerts alerts={suggestion.alerts} />
            {suggestion.more?.map((row, i) => (
                <div key={i} className="space-y-2 border-t border-violet-400/20 pt-3">
                    {row.content.title && <p className="text-sm font-medium text-white">{row.content.title}</p>}
                    <BlockText content={row.content} trace={row.trace} known={dto} />
                    <BlockAlerts alerts={row.alerts} />
                </div>
            ))}
            {Boolean(suggestion.more?.length) && <p className="text-xs text-white/60">O texto não cabe num trecho só: ao usar esta versão, o restante entra logo depois dele.</p>}
            {own && (
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={actions.busy || waiting} onClick={() => decide(true)}>
                        Usar esta versão
                    </Button>
                    <Button size="sm" variant="ghost" disabled={actions.busy} onClick={() => decide(false)}>
                        Manter a minha
                    </Button>
                    {waiting && <p className="self-center text-xs text-white/60">Salve ou descarte seu texto antes de trocar.</p>}
                </div>
            )}
        </section>
    )
}
