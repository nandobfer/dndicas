"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { TextSelection } from "@tiptap/pm/state"
import type { EditorView } from "@tiptap/pm/view"
import { EditorContent, useEditor } from "@tiptap/react"
import { toast } from "sonner"
import { TableBubbleMenu } from "@/features/rules/components/table-bubble-menu"
import { readCarried } from "../../../journal/entity-visuals"
import { isMentionHref, markdownToDoc } from "../../../journal/markdown-doc"
import type { JournalAttachmentDto, JournalMentionDto } from "../../../journal/types"
import { JournalMentionsProvider } from "../entity/entity-context"
import { EditorUiContext, type EditorUi, type EmbedValue } from "./BlockNodes"
import { markdownToSlice, sliceToMarkdown } from "./clipboard"
import { EditorToolbar } from "./EditorToolbar"
import { EmbedDialog } from "./EmbedDialog"
import { createSuggestionBridge, fitsEditor, journalExtensions, serializeDoc } from "./extensions"
import { MentionSuggestion } from "./MentionSuggestion"

export interface VisualEditorProps {
    campaignId: string
    id: string
    label: string
    /** Lido só ao abrir: depois disso o editor é a fonte do texto. */
    value: string
    onChange: (value: string) => void
    mentions: readonly JournalMentionDto[]
    missing: ReadonlySet<string>
    images: readonly JournalAttachmentDto[]
    catalogImages: Record<string, string>
    entryBlocks: boolean | "images"
    /** Campo curto (situação atual): menos altura vazia. */
    compact: boolean
    canCreate: boolean
    onMention: (mention: JournalMentionDto) => void
    /** Miniatura de uma entidade do catálogo recém-escolhida. */
    onCatalogImage: (href: string, image: string) => void
    /** O texto tem algo que o editor não representa sem perda. */
    onUnfit: () => void
    /** Texto novo vindo de fora (links aplicados): entra como uma edição, que o desfazer reverte. */
    incoming: { text: string } | null
    onPasteText: (text: string) => void
}

function prepare(value: string) {
    const bridge = createSuggestionBridge()
    const extensions = journalExtensions({ bridge, placeholder: "Escreva aqui. Digite @ para mencionar alguém, um lugar ou uma magia." })
    const content = markdownToDoc(value)
    return fitsEditor(extensions, content) ? { bridge, extensions, content } : null
}

export default function VisualEditor(props: VisualEditorProps) {
    const [setup] = useState(() => prepare(props.value))
    const { onUnfit } = props
    useEffect(() => {
        if (!setup) onUnfit()
    }, [setup, onUnfit])
    return setup && <Surface {...props} setup={setup} />
}

const PROSE =
    "max-h-[50dvh] overflow-y-auto p-3 text-sm leading-relaxed outline-none glass-scrollbar [&_h1]:mb-2 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:font-semibold [&_p]:mb-2 [&_ul]:mb-2 [&_ul:not([data-type=taskList])]:list-disc [&_ul]:pl-5 [&_ul[data-type=taskList]]:pl-0 [&_ol]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_blockquote]:mb-2 [&_blockquote]:border-l-2 [&_blockquote]:border-md-quote/60 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_hr]:my-3 [&_hr]:border-white/15 [&_.tableWrapper]:my-2 [&_.tableWrapper]:overflow-x-auto [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-white/15 [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-white/15 [&_th]:bg-white/5 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_:is(td,th)_p]:mb-0 [&_.selectedCell]:bg-primary/20 [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1 [&_pre]:mb-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-black/30 [&_pre]:p-2 [&_pre_code]:bg-transparent [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-white/40 [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]"

function Surface({ campaignId, id, label, value, onChange, mentions, missing, images, catalogImages, entryBlocks, compact, canCreate, onMention, onCatalogImage, onUnfit, incoming, onPasteText, setup }: VisualEditorProps & { setup: NonNullable<ReturnType<typeof prepare>> }) {
    const { bridge } = setup
    const [embed, setEmbed] = useState<{ value: EmbedValue; apply: (value: EmbedValue) => void } | null>(null)
    const container = useRef<HTMLDivElement>(null)
    const dragging = useRef<number | null>(null)
    // O editor é criado uma vez: os retornos sempre chamam a versão atual das propriedades.
    const latest = useRef({ onChange, onMention, onPasteText, text: value })
    useEffect(() => {
        latest.current.onChange = onChange
        latest.current.onMention = onMention
        latest.current.onPasteText = onPasteText
    })

    /** Solta uma menção no texto: a que já estava nele muda de lugar; a de fora entra como cópia. */
    const dropMention = (view: EditorView, event: DragEvent) => {
        const carried = readCarried(event.dataTransfer)
        if (!carried || !isMentionHref(carried.href)) return false
        event.preventDefault()
        const from = dragging.current
        dragging.current = null
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
        if (!at) return true
        const { doc, schema, tr } = view.state
        const type = schema.nodes.journalMention!
        if (!doc.resolve(at.pos).parent.type.contentMatch.matchType(type)) {
            toast.info("Solte a menção dentro de um parágrafo.")
            return true
        }
        const moved = from === null ? null : doc.nodeAt(from)
        if (from !== null && moved) tr.delete(from, from + moved.nodeSize)
        const target = tr.mapping.map(at.pos)
        tr.insert(target, moved ?? type.create({ href: carried.href, label: carried.label }))
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, target + 1)))
        view.focus()
        if (carried.entry) latest.current.onMention({ ...carried.entry, status: null, portraitUrl: null })
        return true
    }

    const editor = useEditor({
        extensions: setup.extensions,
        content: setup.content,
        shouldRerenderOnTransaction: false,
        editorProps: {
            attributes: { id, role: "textbox", "aria-multiline": "true", "aria-label": label, class: `${PROSE} ${compact ? "min-h-20" : "min-h-48"}` },
            clipboardTextSerializer: sliceToMarkdown,
            clipboardTextParser: (text, $context, plain) => markdownToSlice($context.doc.type.schema, text, plain),
            handleDrop: (view, event) => dropMention(view, event),
            handlePaste: (_view, event) => {
                latest.current.onPasteText(event.clipboardData?.getData("text/plain") ?? "")
                return false
            },
        },
        onUpdate: ({ editor: current }) => {
            const text = serializeDoc(current.state.doc)
            if (text === latest.current.text) return
            latest.current.text = text
            latest.current.onChange(text)
        },
    })
    const received = useRef(incoming)
    useEffect(() => {
        if (!editor || !incoming || incoming === received.current) return
        received.current = incoming
        const content = markdownToDoc(incoming.text)
        if (fitsEditor(setup.extensions, content)) editor.commands.setContent(content, { emitUpdate: true })
        else onUnfit()
    }, [editor, incoming, onUnfit, setup.extensions])
    const ui = useMemo<EditorUi>(() => ({ campaignId, mentions, missing, images, onMentionDrag: (pos) => void (dragging.current = pos), editEmbed: (current, apply) => setEmbed({ value: current, apply }) }), [campaignId, mentions, missing, images])
    if (!editor) return null
    return (
        <EditorUiContext.Provider value={ui}>
            <JournalMentionsProvider mentions={mentions} images={images} catalogImages={catalogImages} missing={missing}>
                <div ref={container} className="relative rounded-lg border border-white/10 bg-white/[0.03] transition-colors focus-within:border-primary/50 motion-reduce:transition-none" data-testid="journal-visual-editor">
                    <EditorToolbar editor={editor} entryBlocks={entryBlocks} onEmbed={(current) => setEmbed({ value: current, apply: (next) => editor.chain().focus().insertContent({ type: "journalEmbed", attrs: next }).run() })} />
                    <EditorContent editor={editor} />
                    <TableBubbleMenu editor={editor} containerRef={container} />
                    <MentionSuggestion campaignId={campaignId} editor={editor} bridge={bridge} canCreate={canCreate} onMention={onMention} onCatalogImage={onCatalogImage} />
                </div>
            </JournalMentionsProvider>
            {embed && <EmbedDialog campaignId={campaignId} value={embed.value} onApply={embed.apply} onMention={onMention} onCatalogImage={onCatalogImage} onClose={() => setEmbed(null)} />}
        </EditorUiContext.Provider>
    )
}
