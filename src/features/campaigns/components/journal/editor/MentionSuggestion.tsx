"use client"

import { useEffect, useId, useLayoutEffect, useMemo, useState } from "react"
import type { Editor, Range } from "@tiptap/core"
import { exitSuggestion } from "@tiptap/suggestion"
import { Plus } from "lucide-react"
import { GlassPopover, GlassPopoverAnchor, GlassPopoverContent } from "@/components/ui/glass-popover"
import { Skeleton } from "@/core/ui/skeleton"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_LIMITS } from "../../../journal/constants"
import { KIND_ICONS } from "../../../journal/entity-visuals"
import { entryLink } from "../../../journal/links"
import { journalEntryInputSchema } from "../../../journal/schema"
import type { JournalMentionDto } from "../../../journal/types"
import { useCampaignJournalActions } from "../../../hooks/useCampaignJournal"
import { WORLD_KINDS, type WorldKind } from "../../../world/constants"
import { MENTION_KEY, type MentionQuery, type SuggestionBridge } from "./extensions"
import { useMentionChoices, type MentionChoice } from "./mention-choices"
import { MentionOption, OPTION, SearchFailure } from "./MentionOption"

const CREATE_MIN = 2

/** Troca o trecho pela menção; o cursor de quem está digitando em outro ponto não sai do lugar. */
export function insertMention(editor: Editor, range: Range, { href, label }: Pick<MentionChoice, "href" | "label">) {
    const { schema, doc, tr } = editor.state
    const from = Math.min(range.from, doc.content.size)
    const to = Math.min(Math.max(range.to, from), doc.content.size)
    const spaced = /^\s/.test(doc.textBetween(to, Math.min(to + 1, doc.content.size)))
    editor.view.dispatch(tr.replaceWith(from, to, [schema.nodes.journalMention!.create({ href, label }), ...(spaced ? [] : [schema.text(" ")])]).scrollIntoView())
}

/** `stale`: a opção ainda é a do termo anterior e não pode ser escolhida. */
type Row = { type: "choice"; choice: MentionChoice; stale: boolean } | { type: "create" } | { type: "kind"; kind: WorldKind }

function MentionList({ campaignId, editor, bridge, state, canCreate, onPick, onCreate }: { campaignId: string; editor: Editor; bridge: SuggestionBridge; state: MentionQuery; canCreate: boolean; onPick: (choice: MentionChoice) => void; onCreate: (title: string, kind: WorldKind) => void }) {
    const listId = useId()
    const title = state.query.replace(/\s+/g, " ").trim()
    const { campaign, catalog, query } = useMentionChoices(campaignId, title)
    const [creating, setCreating] = useState<string | null>(null)
    const [active, setActive] = useState<{ scope: string; index: number } | null>(null)
    const choosing = creating === title
    const creatable = canCreate && title.length >= CREATE_MIN && title.length <= JOURNAL_LIMITS.title
    const rows: Row[] = choosing
        ? WORLD_KINDS.map((kind) => ({ type: "kind", kind }))
        : [...[campaign, catalog].flatMap(({ choices, stale }) => choices.map((choice): Row => ({ type: "choice", choice, stale }))), ...(creatable ? [{ type: "create" } as const] : [])]
    const scope = `${choosing}:${title}`
    // "Criar" nunca é a escolha automática: Enter depois de um "@" solto continua quebrando a linha.
    const index = active?.scope === scope ? Math.min(active.index, rows.length - 1) : rows[0] && rows[0].type !== "create" ? 0 : -1
    const activeId = index < 0 ? null : `${listId}-${index}`
    const select = (row: Row) => {
        if (row.type === "choice") {
            if (!row.stale) onPick(row.choice)
        } else if (row.type === "create") setCreating(title)
        else onCreate(title, row.kind)
    }
    // Junto com a tela: num efeito adiado, um Enter rápido ainda escolheria a opção do termo anterior.
    useLayoutEffect(() => {
        bridge.onKey((event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                if (!rows.length) return false
                const step = event.key === "ArrowDown" ? 1 : -1
                setActive({ scope, index: (index + step + rows.length) % rows.length })
                return true
            }
            if (event.key !== "Enter" && event.key !== "Tab") return false
            const row = rows[index]
            if (!row) return false
            select(row)
            return true
        })
        return () => bridge.onKey(() => false)
    })
    useEffect(() => {
        const dom = editor.view.dom
        dom.setAttribute("aria-controls", listId)
        if (activeId) dom.setAttribute("aria-activedescendant", activeId)
        else dom.removeAttribute("aria-activedescendant")
        if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" })
        return () => {
            dom.removeAttribute("aria-controls")
            dom.removeAttribute("aria-activedescendant")
        }
    }, [activeId, editor, listId])

    const option = (row: Row, position: number) => (
        <div
            key={position}
            id={`${listId}-${position}`}
            role="option"
            aria-selected={position === index}
            aria-disabled={(row.type === "choice" && row.stale) || undefined}
            className={cn(OPTION, position === index ? "bg-white/15" : "hover:bg-white/[0.07]", row.type === "choice" && row.stale && "cursor-progress opacity-50")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => select(row)}
        >
            {row.type === "choice" ? (
                <MentionOption choice={row.choice} />
            ) : row.type === "create" ? (
                <>
                    <Plus className="size-4 shrink-0 text-primary" aria-hidden /> <span className="min-w-0 break-words">Criar “{title}”</span>
                </>
            ) : (
                <KindLabel kind={row.kind} />
            )}
        </div>
    )
    const count = campaign.choices.length
    const heading = "px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-white/50"
    return (
        <div id={listId} role="listbox" aria-label={choosing ? `Tipo de “${title}”` : "Menções"} data-testid="journal-mention-list">
            {choosing ? (
                <>
                    <p className={heading}>O que é “{title}”?</p>
                    {rows.map(option)}
                </>
            ) : (
                <>
                    <div role="group" aria-label="Campanha">
                        <p className={heading}>Campanha</p>
                        {campaign.loading && <Skeletons />}
                        {campaign.error && <SearchFailure onRetry={campaign.retry}>A busca na campanha falhou.</SearchFailure>}
                        {rows.slice(0, count).map(option)}
                        {!campaign.loading && !campaign.error && !count && <p className="px-2 py-1.5 text-xs text-white/50">{query ? "Nada com este nome na campanha." : "Nenhum registro ainda."}</p>}
                    </div>
                    <div role="group" aria-label="Catálogo">
                        <p className={heading}>Catálogo</p>
                        {catalog.loading && <Skeletons />}
                        {catalog.error && <SearchFailure onRetry={catalog.retry}>A busca no catálogo falhou.</SearchFailure>}
                        {rows.slice(count, count + catalog.choices.length).map((row, position) => option(row, count + position))}
                        {!catalog.loading && !catalog.error && !catalog.choices.length && <p className="px-2 py-1.5 text-xs text-white/50">{query ? "Nada com este nome no catálogo." : "Digite para buscar magias, itens, monstros…"}</p>}
                    </div>
                    {creatable && <div className="mt-1 border-t border-white/10 pt-1">{option({ type: "create" }, rows.length - 1)}</div>}
                </>
            )}
        </div>
    )
}

const Skeletons = () => (
    <div className="space-y-1.5 px-2 py-1 motion-reduce:[&_*]:animate-none" role="status">
        <span className="sr-only">Buscando…</span>
        {[0, 1].map((key) => (
            <div key={key} className="flex items-center gap-2">
                <Skeleton className="size-8 rounded-md" />
                <Skeleton className="h-3 w-40" />
            </div>
        ))}
    </div>
)

function KindLabel({ kind }: { kind: WorldKind }) {
    const Icon = KIND_ICONS[kind]
    return (
        <>
            <Icon className="size-4 shrink-0 text-white/70" aria-hidden /> {JOURNAL_ENTRY_KIND_LABELS[kind]}
        </>
    )
}

/** Lista do `@`: o foco nunca sai do texto; a criação guarda o lugar enquanto o mestre continua escrevendo. */
export function MentionSuggestion({ campaignId, editor, bridge, canCreate, onMention, onCatalogImage }: { campaignId: string; editor: Editor; bridge: SuggestionBridge; canCreate: boolean; onMention: (mention: JournalMentionDto) => void; onCatalogImage: (href: string, image: string) => void }) {
    const [state, setState] = useState<MentionQuery | null>(null)
    const { createEntry } = useCampaignJournalActions(campaignId)
    useEffect(() => {
        bridge.onChange(setState)
        return () => bridge.onChange(() => {})
    }, [bridge])
    const anchor = useMemo(() => ({ current: { getBoundingClientRect: () => state?.rect() ?? new DOMRect() } }), [state])
    const exit = () => {
        if (!editor.isDestroyed) exitSuggestion(editor.view, MENTION_KEY)
    }
    const pick = (choice: MentionChoice) => {
        if (!state) return
        if (choice.mention) onMention(choice.mention)
        if (choice.image) onCatalogImage(choice.href, choice.image)
        insertMention(editor, state.range, choice)
    }
    const create = (title: string, kind: WorldKind) => {
        if (!state) return
        const spot = { ...state.range }
        const track = ({ transaction }: { transaction: { mapping: { map: (pos: number, assoc?: number) => number } } }) => {
            spot.from = transaction.mapping.map(spot.from, 1)
            spot.to = transaction.mapping.map(spot.to, -1)
        }
        exit()
        editor.on("transaction", track)
        createEntry
            .mutateAsync(journalEntryInputSchema.parse({ kind, title }))
            .then((entry) => {
                if (editor.isDestroyed) return
                onMention({ id: entry.id, kind, title: entry.title, status: null, portraitUrl: null })
                insertMention(editor, spot, { href: entryLink(kind, entry.id), label: entry.title })
            })
            // O aviso já saiu pela própria ação; o nome digitado continua no texto.
            .catch(() => {})
            .finally(() => editor.off("transaction", track))
    }
    return (
        <GlassPopover open={Boolean(state)} onOpenChange={(open) => !open && exit()}>
            <GlassPopoverAnchor virtualRef={anchor} />
            {state && (
                <GlassPopoverContent
                    align="start"
                    side="bottom"
                    collisionPadding={8}
                    className="z-[110] max-h-[min(20rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto glass-scrollbar pointer-events-auto motion-reduce:animate-none [&>div]:p-1.5"
                    onOpenAutoFocus={(event) => event.preventDefault()}
                    onCloseAutoFocus={(event) => event.preventDefault()}
                    // O Tiptap devolve o foco ao texto no quadro seguinte, às vezes com a lista já aberta: o texto não é "fora" dela.
                    onFocusOutside={(event) => editor.view.dom.contains(event.target as Node) && event.preventDefault()}
                    onWheel={(event) => event.stopPropagation()}
                    onTouchMove={(event) => event.stopPropagation()}
                >
                    <MentionList campaignId={campaignId} editor={editor} bridge={bridge} state={state} canCreate={canCreate} onPick={pick} onCreate={create} />
                </GlassPopoverContent>
            )}
        </GlassPopover>
    )
}
