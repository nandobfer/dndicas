import { Extension, getSchema, Node, type Editor, type Extensions, type JSONContent, type Range } from "@tiptap/core"
import { TaskItem, TaskList } from "@tiptap/extension-list"
import Placeholder from "@tiptap/extension-placeholder"
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table"
import type { Node as DocNode } from "@tiptap/pm/model"
import { NodeSelection, PluginKey } from "@tiptap/pm/state"
import { ReactNodeViewRenderer } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import Suggestion from "@tiptap/suggestion"
import { MENTION_HREF_PREFIX } from "@/features/opex-agent/mentions"
import { findMentionSuggestionMatch } from "@/features/rules/utils/mention-interaction-surface"
import { imageLink, parseJournalImage } from "../../../journal/links"
import { blockToMarkdown, isMentionHref, joinBlocks, originOf, type DocBlock, type EmbedItem, type EmbedKind } from "../../../journal/markdown-doc"
import { CalloutView, EmbedView, MentionView, TaskView } from "./BlockNodes"

export interface MentionQuery {
    query: string
    range: Range
    rect: () => DOMRect | null
}

/** Liga o `@` do ProseMirror à lista em React: o plugin avisa o termo e a lista responde às teclas. */
export function createSuggestionBridge() {
    let change: (state: MentionQuery | null) => void = () => {}
    let key: (event: KeyboardEvent) => boolean = () => false
    return {
        onChange: (listener: typeof change) => {
            change = listener
        },
        onKey: (listener: typeof key) => {
            key = listener
        },
        change: (state: MentionQuery | null) => change(state),
        key: (event: KeyboardEvent) => key(event),
    }
}
export type SuggestionBridge = ReturnType<typeof createSuggestionBridge>
export const MENTION_KEY = new PluginKey("journal-mention")

/** Marca o lugar de uma menção já inserida no texto lido pelo `@`. */
const LEAF = "\ufffc"
const QUERY_MAX = 60

const MentionTrigger = (bridge: SuggestionBridge) =>
    Extension.create({
        name: "journalMentionTrigger",
        addProseMirrorPlugins() {
            return [
                Suggestion({
                    editor: this.editor,
                    pluginKey: MENTION_KEY,
                    char: "@",
                    items: () => [],
                    allow: ({ state, range }) => !!state.doc.resolve(range.from).parent.type.contentMatch.matchType(state.schema.nodes.journalMention!),
                    findSuggestionMatch: ({ $position }) => {
                        const { parent, parentOffset, pos } = $position
                        const text = parent.textBetween(0, parent.content.size, undefined, LEAF)
                        // Só o trecho desde a última menção conta; as posições continuam as do parágrafo.
                        const start = text.lastIndexOf(LEAF, parentOffset - 1) + 1
                        const match = findMentionSuggestionMatch({ text: text.slice(start).split(LEAF)[0]!, parentOffset: parentOffset - start, position: pos })
                        if (!match || match.query.length > QUERY_MAX) return null
                        const before = text[match.range.from - (pos - parentOffset) - 1]
                        // "ana@exemplo.com" não é uma menção.
                        return before && /[\p{L}\p{N}._-]/u.test(before) ? null : match
                    },
                    render: () => {
                        const show = (props: { query: string; range: Range; clientRect?: (() => DOMRect | null) | null }) => bridge.change({ query: props.query, range: props.range, rect: () => props.clientRect?.() ?? null })
                        return { onStart: show, onUpdate: show, onKeyDown: ({ event }) => bridge.key(event), onExit: () => bridge.change(null) }
                    },
                }),
            ]
        },
    })

/** Origem de cada bloco no texto salvo; nunca vai para o HTML copiado. */
const BlockOrigins = Extension.create({
    name: "journalBlockOrigin",
    addGlobalAttributes() {
        return [
            {
                types: ["paragraph", "heading", "blockquote", "bulletList", "orderedList", "taskList", "table", "horizontalRule", "codeBlock", "journalCallout", "journalEmbed", "journalPreserved"],
                attributes: { md: { default: null, rendered: false, keepOnSplit: false } },
            },
        ]
    },
})

/** Âncora do badge selecionado: as teclas do texto agem sobre ela. */
function selectedMention(editor: Editor): HTMLElement | null {
    const { selection } = editor.state
    if (!(selection instanceof NodeSelection) || selection.node.type.name !== "journalMention") return null
    const dom = editor.view.nodeDOM(selection.from)
    return dom instanceof HTMLElement ? dom.querySelector<HTMLElement>("[data-entity-trigger]") : null
}

const JournalMention = Node.create({
    name: "journalMention",
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    priority: 1100,
    addAttributes: () => ({ href: { default: "", rendered: false }, label: { default: "", rendered: false } }),
    parseHTML() {
        const read = (href: string | null, label: string | null) => (href && isMentionHref(href) && label?.trim() ? { href, label: label.trim() } : false)
        return [
            { tag: "a[href]", priority: 70, getAttrs: (element) => read(element.dataset.mentionHref ?? element.getAttribute("href"), element.dataset.mentionLabel ?? element.textContent) },
            {
                // Menções dos editores do catálogo, copiadas em HTML.
                tag: 'span[data-type="mention"]',
                priority: 70,
                getAttrs: ({ dataset, textContent }) => (dataset.id ? read(`${MENTION_HREF_PREFIX}${encodeURIComponent(dataset.entityType || "Regra")}:${encodeURIComponent(dataset.id)}`, dataset.label ?? textContent) : false),
            },
        ]
    },
    renderHTML: ({ node }) => ["a", { href: node.attrs.href, "data-mention-href": node.attrs.href, "data-mention-label": node.attrs.label }, String(node.attrs.label)],
    renderText: ({ node }) => String(node.attrs.label),
    addKeyboardShortcuts() {
        // O badge responde à tecla como fora do editor. O foco que voltaria a ele volta ao texto, com a menção ainda selecionada.
        const press = (init: KeyboardEventInit) => () => {
            const anchor = selectedMention(this.editor)
            if (!anchor) return false
            anchor.addEventListener("focus", () => this.editor.view.focus(), { once: true })
            anchor.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true }))
            return true
        }
        const menu = press({ key: "F10", shiftKey: true })
        return {
            Enter: () => {
                const anchor = selectedMention(this.editor)
                anchor?.click()
                return Boolean(anchor)
            },
            ArrowDown: press({ key: "ArrowDown" }),
            "Shift-F10": menu,
            ContextMenu: menu,
        }
    },
    addNodeView: () =>
        ReactNodeViewRenderer(MentionView, {
            // O arraste e as teclas do badge são dele; o resto continua com o editor.
            stopEvent: ({ event }) => event.type === "dragstart" || event.type === "dragend" || event.type.startsWith("key"),
        }),
})

const JournalCallout = Node.create({
    name: "journalCallout",
    group: "block",
    content: "block+",
    defining: true,
    addAttributes: () => ({ kind: { default: "leitura", rendered: false }, revealed: { default: false, rendered: false }, blockId: { default: null, rendered: false }, title: { default: "", rendered: false } }),
    parseHTML: () => [
        {
            tag: "div[data-journal-callout]",
            getAttrs: ({ dataset }) =>
                ["leitura", "segredo", "revelar"].includes(dataset.journalCallout ?? "") && { kind: dataset.journalCallout, revealed: dataset.revealed === "true", blockId: dataset.blockId || null, title: dataset.title ?? "" },
        },
    ],
    renderHTML: ({ node }) => ["div", { "data-journal-callout": node.attrs.kind, "data-revealed": String(node.attrs.revealed), "data-block-id": node.attrs.blockId ?? "", "data-title": node.attrs.title }, 0],
    addNodeView: () => ReactNodeViewRenderer(CalloutView),
})

const EMBED_KINDS: readonly EmbedKind[] = ["imagem", "galeria", "cartoes", "ficha"]

/** HTML colado não é confiável: só passam referências que o diário reconhece. */
function readEmbed(value: string | undefined) {
    try {
        const { kind, title, items } = JSON.parse(value ?? "") as { kind: EmbedKind; title: unknown; items: EmbedItem[] }
        const images = kind === "imagem" || kind === "galeria"
        const valid = EMBED_KINDS.includes(kind) && items.every(({ ref, label }) => typeof label === "string" && (images ? parseJournalImage(imageLink(ref)) : isMentionHref(ref)))
        return valid && { kind, title: String(title ?? ""), items: items.map(({ ref, label }) => ({ ref, label })) }
    } catch {
        return false
    }
}

const JournalEmbed = Node.create({
    name: "journalEmbed",
    group: "block",
    atom: true,
    addAttributes: () => ({ kind: { default: "galeria", rendered: false }, title: { default: "", rendered: false }, items: { default: [], rendered: false } }),
    parseHTML: () => [{ tag: "div[data-journal-embed]", getAttrs: (element) => readEmbed(element.dataset.journalEmbed) }],
    renderHTML: ({ node }) => ["div", { "data-journal-embed": JSON.stringify({ kind: node.attrs.kind, title: node.attrs.title, items: node.attrs.items }) }, (node.attrs.items as EmbedItem[]).map((item) => item.label).join(", ")],
    addNodeView: () => ReactNodeViewRenderer(EmbedView),
})

const JournalPreserved = Node.create({
    name: "journalPreserved",
    group: "block",
    content: "text*",
    marks: "",
    code: true,
    defining: true,
    parseHTML: () => [{ tag: "div[data-journal-preserved]", preserveWhitespace: "full", contentElement: "pre" }],
    renderHTML: () => [
        "div",
        { "data-journal-preserved": "", class: "my-2 rounded-lg border border-dashed border-white/20 bg-black/20 p-2" },
        ["span", { contenteditable: "false", class: "mb-1 block select-none text-[11px] text-white/50" }, "Trecho mantido como texto"],
        ["pre", { class: "whitespace-pre-wrap break-words font-mono text-xs" }, 0],
    ],
})

export const journalExtensions = ({ bridge, placeholder }: { bridge: SuggestionBridge; placeholder: string }): Extensions => [
    StarterKit.configure({ underline: false, link: { openOnClick: false, defaultProtocol: "https", HTMLAttributes: { class: "text-primary underline underline-offset-2" } } }),
    Placeholder.configure({ placeholder }),
    TaskList,
    TaskItem.extend({ addNodeView: () => ReactNodeViewRenderer(TaskView) }).configure({ nested: true }),
    // Uma célula do Markdown é uma linha só.
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader.extend({ content: "paragraph" }),
    TableCell.extend({ content: "paragraph" }),
    JournalMention,
    JournalCallout,
    JournalEmbed,
    JournalPreserved,
    BlockOrigins,
    MentionTrigger(bridge),
]

/** O editor descarta em silêncio o que não cabe no esquema: nesse caso o texto fica no campo simples. */
export function fitsEditor(extensions: Extensions, content: JSONContent): boolean {
    try {
        getSchema(extensions).nodeFromJSON(content).check()
        return true
    } catch {
        return false
    }
}

/** Os nós do documento não mudam: só o bloco editado é convertido de novo a cada tecla. */
const canons = new WeakMap<DocNode, string>()

export function serializeDoc(doc: DocNode): string {
    const all: DocBlock[] = []
    doc.forEach((node) => {
        let canon = canons.get(node)
        if (canon === undefined) {
            canon = blockToMarkdown(node.toJSON() as JSONContent)
            canons.set(node, canon)
        }
        all.push({ origin: originOf(node.attrs), canon })
    })
    return joinBlocks(all)
}
