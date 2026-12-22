"use client"

import { createContext, useContext, useMemo, type DragEvent } from "react"
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react"
import { ImagePlus, Pencil, Plus, Trash2, Ungroup } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Checkbox } from "@/core/ui/checkbox"
import { parseMentionHref } from "@/features/opex-agent/mentions"
import { MentionChip } from "@/features/rules/components/mention-badge"
import { cn } from "@/lib/utils"
import { JOURNAL_BLOCK_LABELS, type JournalBlockKind } from "../../../journal/blocks"
import { MENTION_DRAG_TYPE, mentionMarkdown } from "../../../journal/entity-visuals"
import { parseJournalLink } from "../../../journal/links"
import { blockToMarkdown, type EmbedItem, type EmbedKind } from "../../../journal/markdown-doc"
import type { JournalAttachmentDto, JournalMentionDto } from "../../../journal/types"
import { CatalogMentionBadge } from "../entity/CatalogMentionBadge"
import { JournalMentionBadge } from "../entity/JournalMentionBadge"
import { BLOCK_ICONS, BLOCK_TONES, JournalBody } from "../JournalBody"

export interface EmbedValue {
    kind: EmbedKind
    title: string
    items: EmbedItem[]
}

/** O que os blocos do editor precisam saber da tela em volta. */
export interface EditorUi {
    campaignId: string
    mentions: readonly JournalMentionDto[]
    images: readonly JournalAttachmentDto[]
    /** Entradas que já não existiam quando o texto foi aberto. */
    missing: ReadonlySet<string>
    editEmbed: (value: EmbedValue, apply: (value: EmbedValue) => void) => void
    /** Posição da menção em arraste, para movê-la em vez de copiar; nulo quando o arraste termina. */
    onMentionDrag: (pos: number | null) => void
}
export const EditorUiContext = createContext<EditorUi | null>(null)
function useEditorUi() {
    const ui = useContext(EditorUiContext)
    if (!ui) throw new Error("Os blocos do diário só funcionam dentro do editor")
    return ui
}

/** Imagem recém-escolhida: o endereço da biblioteca serve até o texto ser salvo. */
export const libraryImage = (campaignId: string, id: string): JournalAttachmentDto => ({ id, name: "", mime: "image/*", url: `/api/campaigns/${campaignId}/media/${id}/thumbnail`, thumbnailUrl: null })

export function MentionView({ node, selected, getPos }: NodeViewProps) {
    const ui = useEditorUi()
    const { href, label } = node.attrs as { href: string; label: string }
    const entry = parseJournalLink(href)
    const catalog = parseMentionHref(href)
    const start = (event: DragEvent<HTMLElement>) => {
        ui.onMentionDrag(getPos() ?? null)
        if (entry && "entryId" in entry) return
        event.dataTransfer.setData(MENTION_DRAG_TYPE, JSON.stringify({ href, label }))
        event.dataTransfer.setData("text/plain", mentionMarkdown({ href, label }))
    }
    return (
        <NodeViewWrapper as="span" className={cn("inline", selected && "rounded-md ring-2 ring-primary/70")}>
            <span draggable={!entry || "noteId" in entry} onDragStart={start} onDragEnd={() => ui.onMentionDrag(null)}>
                {entry && "entryId" in entry ? <JournalMentionBadge campaignId={ui.campaignId} id={entry.entryId} kind={entry.kind} label={label} focusable={false} /> : catalog ? <CatalogMentionBadge id={catalog.id} type={catalog.type} label={label} focusable={false} /> : <MentionChip label={label} type="Nota" />}
            </span>
        </NodeViewWrapper>
    )
}

export function TaskView({ node, updateAttributes, editor }: NodeViewProps) {
    return (
        <NodeViewWrapper as="li" className="flex list-none items-start gap-2">
            <span contentEditable={false} className="mt-1 inline-flex shrink-0">
                <Checkbox checked={Boolean(node.attrs.checked)} disabled={!editor.isEditable} onCheckedChange={(checked) => updateAttributes({ checked })} aria-label={node.firstChild?.textContent || "Tarefa"} />
            </span>
            <NodeViewContent className="min-w-0 flex-1" />
        </NodeViewWrapper>
    )
}

const CALLOUT_HINTS: Partial<Record<JournalBlockKind, string>> = {
    leitura: "Texto para ler aos jogadores.",
    segredo: "Nunca é publicado: só você lê.",
    revelar: "Fica com você até escolher “Revelar” na entrada publicada.",
    revelado: "Os jogadores já veem este trecho.",
}

export function CalloutView({ node, editor, getPos, updateAttributes }: NodeViewProps) {
    const kind: JournalBlockKind = node.attrs.kind === "revelar" && node.attrs.revealed ? "revelado" : node.attrs.kind
    const Icon = BLOCK_ICONS[kind]
    const unwrap = () => {
        const pos = getPos()
        if (pos === undefined) return
        editor
            .chain()
            .command(({ tr }) => {
                tr.replaceWith(pos, pos + node.nodeSize, node.content)
                return true
            })
            .focus()
            .run()
    }
    return (
        <NodeViewWrapper className={cn("my-2 rounded-xl border p-3", BLOCK_TONES[kind])} data-testid={`journal-editor-${kind}`}>
            <div contentEditable={false} className="mb-2 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-white/60" title={CALLOUT_HINTS[kind]}>
                    <Icon className="size-3.5" aria-hidden /> {JOURNAL_BLOCK_LABELS[kind]}
                </span>
                <Input
                    className="h-8 min-w-32 flex-1"
                    value={node.attrs.title}
                    maxLength={120}
                    placeholder="Título (opcional)"
                    aria-label={`Título do bloco ${JOURNAL_BLOCK_LABELS[kind]}`}
                    onChange={(event) => updateAttributes({ title: event.target.value })}
                    onKeyDown={(event) => {
                        const pos = getPos()
                        if (event.key !== "Enter" || pos === undefined) return
                        event.preventDefault()
                        editor.commands.focus(pos + 2)
                    }}
                />
                <Button type="button" size="icon" variant="ghost" onClick={unwrap} aria-label="Desfazer o bloco e manter o texto" title="Desfazer o bloco e manter o texto">
                    <Ungroup aria-hidden />
                </Button>
            </div>
            <NodeViewContent className={cn(kind === "leitura" && "text-base leading-relaxed")} />
            {CALLOUT_HINTS[kind] && (
                <p contentEditable={false} className="mt-2 select-none text-[11px] text-white/50">
                    {CALLOUT_HINTS[kind]}
                </p>
            )}
        </NodeViewWrapper>
    )
}

export function EmbedView({ node, selected, updateAttributes, deleteNode }: NodeViewProps) {
    const ui = useEditorUi()
    const { kind, title, items } = node.attrs as EmbedValue
    const images = kind === "imagem" || kind === "galeria"
    const name = JOURNAL_BLOCK_LABELS[kind === "imagem" ? "galeria" : kind]
    const edit = () => ui.editEmbed({ kind, title, items }, (value) => updateAttributes(value))
    const files = useMemo(() => {
        if (!images) return ui.images
        const known = new Set(ui.images.map((image) => image.id))
        return [...ui.images, ...items.filter((item) => !known.has(item.ref)).map((item) => libraryImage(ui.campaignId, item.ref))]
    }, [images, items, ui.campaignId, ui.images])
    // Menção colada de outro texto: ainda sem dados do servidor, mas não é uma entrada apagada.
    const mentions = useMemo(() => {
        const known = new Set(ui.mentions.map((mention) => mention.id))
        const fresh = items.flatMap((item): JournalMentionDto[] => {
            const target = parseJournalLink(item.ref)
            if (!target || "noteId" in target || known.has(target.entryId) || ui.missing.has(target.entryId)) return []
            return [{ id: target.entryId, kind: target.kind ?? "reference", title: item.label, status: null, portraitUrl: null }]
        })
        return fresh.length ? [...ui.mentions, ...fresh] : ui.mentions
    }, [items, ui.mentions, ui.missing])
    return (
        <NodeViewWrapper contentEditable={false} className={cn("group/embed relative my-2 rounded-xl", selected && "ring-2 ring-primary/70")} data-testid={`journal-editor-${kind}`}>
            {items.length ? (
                <JournalBody campaignId={ui.campaignId} mentions={mentions} images={files}>
                    {blockToMarkdown({ type: "journalEmbed", attrs: { kind, title, items } })}
                </JournalBody>
            ) : (
                <button type="button" onClick={edit} className="flex min-h-20 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 text-sm text-white/60 hover:bg-white/5">
                    {images ? <ImagePlus className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />} Preencher {name.toLowerCase()}
                </button>
            )}
            <div className="mt-1 flex justify-end gap-1">
                <Button type="button" size="sm" variant="ghost" onClick={edit} aria-label={`Editar ${name.toLowerCase()}`}>
                    <Pencil aria-hidden /> Editar
                </Button>
                <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={deleteNode} aria-label={`Remover ${name.toLowerCase()}`}>
                    <Trash2 aria-hidden /> Remover
                </Button>
            </div>
        </NodeViewWrapper>
    )
}
