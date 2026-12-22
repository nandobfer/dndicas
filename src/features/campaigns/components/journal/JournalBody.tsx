"use client"

import { createContext, useContext, useMemo, useState, type ComponentProps, type ReactNode } from "react"
import { BookAudio, Eye, EyeOff, Images, LayoutGrid, Lock, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import type { Components } from "react-markdown"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Markdown } from "@/components/ui/opex/markdown"
import { MarkdownMedia } from "@/components/ui/opex/markdown-media"
import { MarkdownLinkContext, type MarkdownLinkResolver } from "@/components/ui/opex/markdown-links"
import { Checkbox } from "@/core/ui/checkbox"
import { EntityPreviewPanel } from "@/features/rules/components/entity-preview-tooltip"
import { parseMentionHref } from "@/features/opex-agent/mentions"
import { cn } from "@/lib/utils"
import { JOURNAL_BLOCK_LABELS, remarkJournalBlocks, type JournalBlockKind } from "../../journal/blocks"
import { parseJournalImage, parseJournalLink } from "../../journal/links"
import type { JournalAttachmentDto, JournalEntryDto, JournalMentionDto } from "../../journal/types"
import { toastJournalConflict } from "../../hooks/useCampaignJournal"
import { useJournalBlockAction } from "../../hooks/useJournalMentions"
import { CampaignJournalTargetLink } from "./journal-navigation"
import { CatalogMentionBadge } from "./entity/CatalogMentionBadge"
import { InsidePreviewContext, JournalMentionsProvider, useJournalMentions } from "./entity/entity-context"
import { JournalEntityPreview } from "./entity/JournalEntityPreview"
import { JournalMentionBadge, MentionCardsContext } from "./entity/JournalMentionBadge"
import { useJournalMaster } from "./journal-master"

const NONE: never[] = []
const PLUGINS = [remarkJournalBlocks]

const labelOf = (children: ReactNode): string => (typeof children === "string" || typeof children === "number" ? String(children) : Array.isArray(children) ? children.map(labelOf).join("") : typeof children === "object" && children && "props" in children ? labelOf((children.props as { children?: ReactNode }).children) : "")

/** Links do diário no Markdown viram badges; notas continuam links. O servidor já trocou por texto o que o leitor não vê. */
export function JournalLinks({ campaignId, mentions, images = NONE, catalogImages, children }: { campaignId: string; mentions: readonly JournalMentionDto[]; images?: readonly JournalAttachmentDto[]; catalogImages?: Record<string, string>; children: ReactNode }) {
    const resolver = useMemo<MarkdownLinkResolver>(
        () => ({
            render: (href, label) => {
                const catalog = parseMentionHref(href)
                if (catalog) return <CatalogMentionBadge id={catalog.id} type={catalog.type} label={labelOf(label)} />
                const target = parseJournalLink(href)
                if (!target) return null
                if ("noteId" in target) {
                    return (
                        <CampaignJournalTargetLink campaignId={campaignId} target={target} className="text-primary underline underline-offset-2 hover:text-primary/80" data-testid="journal-internal-link">
                            {label}
                        </CampaignJournalTargetLink>
                    )
                }
                return <JournalMentionBadge campaignId={campaignId} id={target.entryId} kind={target.kind} label={labelOf(label)} />
            },
        }),
        [campaignId],
    )
    return (
        <JournalMentionsProvider mentions={mentions} images={images} catalogImages={catalogImages}>
            <MarkdownLinkContext.Provider value={resolver}>{children}</MarkdownLinkContext.Provider>
        </JournalMentionsProvider>
    )
}

interface BodyActions {
    reveal: (blockId: string, revealed: boolean) => void
    task: (index: number, checked: boolean) => void
    busy: boolean
}
const BodyActionsContext = createContext<BodyActions | null>(null)
const CampaignContext = createContext("")
const TaskContext = createContext<{ index: number; label: string } | null>(null)

export const BLOCK_ICONS: Record<JournalBlockKind, LucideIcon> = { leitura: BookAudio, segredo: Lock, revelar: EyeOff, revelado: Eye, galeria: Images, cartoes: LayoutGrid, ficha: LayoutGrid }
export const BLOCK_TONES: Record<JournalBlockKind, string> = {
    leitura: "border-primary/40 bg-primary/10",
    segredo: "border-dashed border-amber-400/40 bg-amber-500/10",
    revelar: "border-dashed border-amber-400/40 bg-amber-500/10",
    revelado: "border-emerald-400/30 bg-emerald-500/10",
    galeria: "border-white/10 bg-white/[0.03]",
    cartoes: "border-white/10 bg-white/[0.03]",
    ficha: "border-white/10 bg-white/[0.03]",
}

interface Hast {
    properties?: { href?: unknown }
    children?: Hast[]
}
const firstHref = (node: Hast | undefined): string => (typeof node?.properties?.href === "string" ? node.properties.href : (node?.children ?? []).map(firstHref).find(Boolean) ?? "")

function SheetBlock({ href, children }: { href: string; children: ReactNode }) {
    const campaignId = useContext(CampaignContext)
    const mentions = useJournalMentions()
    const inside = useContext(InsidePreviewContext)
    const entry = parseJournalLink(href)
    const catalog = parseMentionHref(href)
    if (inside) return <>{children}</>
    if (entry && "entryId" in entry && !mentions?.missing(entry.entryId)) return <JournalEntityPreview campaignId={campaignId} id={entry.entryId} kind={entry.kind ?? "reference"} />
    if (catalog) return <EntityPreviewPanel entityId={catalog.id} entityType={catalog.type} />
    return <>{children}</>
}

type BlockProps = ComponentProps<"blockquote"> & { node?: unknown; "data-block"?: string; "data-block-id"?: string; "data-title"?: string }

function Block({ node, children, ...props }: BlockProps) {
    const kind = props["data-block"] as JournalBlockKind | undefined
    const actions = useContext(BodyActionsContext)
    const master = useContext(MasterReader)
    if (!kind) return <blockquote className="mb-2 border-l-2 border-md-quote/60 pl-3 text-muted-foreground">{children}</blockquote>
    const Icon = BLOCK_ICONS[kind]
    const blockId = props["data-block-id"]
    const reveals = kind === "revelar" || kind === "revelado"
    // Para o jogador, um trecho revelado é só mais um trecho.
    const label = kind === "revelado" && !master ? null : JOURNAL_BLOCK_LABELS[kind]
    const title = props["data-title"]
    return (
        <figure className={cn("mb-2 rounded-xl border p-3 last:mb-0", BLOCK_TONES[kind])} data-testid={`journal-block-${kind}`}>
            {(label || title) && (
                <figcaption className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                    {label && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-white/60">
                            <Icon className="size-3.5" aria-hidden /> {label}
                        </span>
                    )}
                    {title && <span className="font-semibold text-white">{title}</span>}
                    {reveals && blockId && actions && (
                        <Button size="sm" variant="outline" className="ml-auto" disabled={actions.busy} onClick={() => actions.reveal(blockId, kind === "revelar")}>
                            {kind === "revelar" ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
                            {kind === "revelar" ? "Revelar" : "Ocultar de novo"}
                        </Button>
                    )}
                </figcaption>
            )}
            {kind === "cartoes" ? (
                <MentionCardsContext.Provider value={true}>
                    <div className="[&_li]:min-w-0 [&_ul]:grid [&_ul]:list-none [&_ul]:grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] [&_ul]:gap-2 [&_ul]:space-y-0 [&_ul]:p-0">{children}</div>
                </MentionCardsContext.Provider>
            ) : kind === "ficha" ? (
                <SheetBlock href={firstHref(node as Hast)}>{children}</SheetBlock>
            ) : (
                <div className={cn(kind === "leitura" && "text-base leading-relaxed [&_p]:text-base", kind === "galeria" && "[&_p]:grid [&_p]:grid-cols-2 [&_p]:gap-2 sm:[&_p]:grid-cols-3")}>{children}</div>
            )}
        </figure>
    )
}

function BodyImage({ node: _node, src, alt, ...props }: ComponentProps<"img"> & { node?: unknown }) {
    const mentions = useJournalMentions()
    const id = typeof src === "string" ? parseJournalImage(src) : null
    if (!id) return <MarkdownMedia src={src} alt={alt} {...props} />
    const file = mentions?.image(id)
    if (!file) return <span className="grid min-h-20 place-items-center rounded-lg border border-dashed border-white/15 p-2 text-center text-xs text-white/50">Imagem indisponível</span>
    return (
        <a href={file.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-white/10 outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={file.url} alt={alt || file.name} loading="lazy" className="max-h-[60dvh] w-full object-contain" />
            {alt && <span className="block px-2 py-1 text-xs text-white/70">{alt}</span>}
        </a>
    )
}

function BodyItem({ node: _node, children, className: _className, ...props }: ComponentProps<"li"> & { node?: unknown; "data-task"?: string }) {
    const { "data-task": task } = props
    if (task === undefined) return <li className="leading-relaxed">{children}</li>
    return (
        <TaskContext.Provider value={{ index: Number(task), label: labelOf(children).trim() }}>
            <li className="-ml-5 list-none leading-relaxed [&>p]:inline">{children}</li>
        </TaskContext.Provider>
    )
}

function BodyTask({ node: _node, checked, ...props }: ComponentProps<"input"> & { node?: unknown }) {
    const task = useContext(TaskContext)
    const actions = useContext(BodyActionsContext)
    if (props.type !== "checkbox" || !task) return null
    return (
        <span className="mr-1.5 inline-flex align-[-3px]">
            <Checkbox checked={Boolean(checked)} disabled={!actions || actions.busy} onCheckedChange={(value) => actions?.task(task.index, value)} aria-label={task.label || "Tarefa"} />
        </span>
    )
}

const COMPONENTS: Components = { blockquote: Block, img: BodyImage, li: BodyItem, input: BodyTask }

/** O leitor é o mestre: os blocos dizem o que os jogadores veem. */
const MasterReader = createContext(false)

/**
 * Texto do diário: Markdown com menções, imagens e blocos. Com `entry` e as ações do mestre, os blocos reveláveis e as
 * tarefas mudam direto na leitura.
 */
export function JournalBody({ campaignId, mentions, images, catalogImages, entry, children }: { campaignId: string; mentions: readonly JournalMentionDto[]; images?: readonly JournalAttachmentDto[]; catalogImages?: Record<string, string>; entry?: JournalEntryDto; children: string }) {
    const master = useJournalMaster()
    const change = useJournalBlockAction(campaignId)
    const [revealing, setRevealing] = useState<string | null>(null)
    const revision = entry?.master?.revision
    const enabled = Boolean(master && entry && revision !== undefined)
    const { mutate, isPending } = change
    const actions = useMemo<BodyActions | null>(() => {
        if (!enabled || !entry) return null
        const run = (action: Parameters<typeof mutate>[0]["action"]) => mutate({ id: entry.id, revision: revision!, action }, { onError: toastJournalConflict })
        return {
            busy: isPending,
            reveal: (blockId, revealed) => (revealed ? setRevealing(blockId) : run({ action: "hide", blockId })),
            task: (index, checked) => run({ action: "task", index, checked }),
        }
    }, [enabled, entry, isPending, mutate, revision])
    if (!children.trim()) return null
    return (
        <CampaignContext.Provider value={campaignId}>
            <MasterReader.Provider value={Boolean(entry?.master)}>
                <BodyActionsContext.Provider value={actions}>
                    <JournalLinks campaignId={campaignId} mentions={mentions} images={images} catalogImages={catalogImages}>
                        <Markdown lineAction={null} components={COMPONENTS} remarkPlugins={PLUGINS}>
                            {children}
                        </Markdown>
                    </JournalLinks>
                </BodyActionsContext.Provider>
            </MasterReader.Provider>
            {entry && revealing && (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => !open && setRevealing(null)}
                    title="Revelar este trecho?"
                    description={entry.master?.published ? "Quem já lê esta entrada passa a ver o trecho agora. As outras edições do rascunho continuam só com você." : "A entrada ainda não foi publicada: o trecho aparece para o grupo quando você publicar."}
                    confirmLabel="Revelar"
                    pending={isPending}
                    onConfirm={() =>
                        mutate(
                            { id: entry.id, revision: revision!, action: { action: "reveal", blockId: revealing } },
                            {
                                onSuccess: (result) => {
                                    if (entry.master?.published && !result.published) toast.info("O trecho ainda não está na versão publicada. Publique a correção para o grupo ver.")
                                    else toast.success("Trecho revelado.")
                                },
                                onError: toastJournalConflict,
                                onSettled: () => setRevealing(null),
                            },
                        )
                    }
                />
            )}
        </CampaignContext.Provider>
    )
}
