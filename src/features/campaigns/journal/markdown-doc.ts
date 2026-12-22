import type { JSONContent } from "@tiptap/core"
import remarkGfm from "remark-gfm"
import remarkStringify from "remark-stringify"
import { unified } from "unified"
import { parseMentionHref } from "@/features/opex-agent/mentions"
import { nodesOf, parseMarkdown, readBlock, textOf, type MdNode } from "./blocks"
import { imageLink, parseJournalImage, parseJournalLink } from "./links"

/**
 * Conversor entre o Markdown salvo e o documento do editor visual (DND-125). Cada bloco de primeiro nível guarda o
 * trecho original: o que o mestre não editou volta idêntico, e o que o editor não entende (HTML, notas de rodapé) vira um
 * bloco preservado, editável como texto e nunca interpretado.
 */
export type EmbedKind = "imagem" | "galeria" | "cartoes" | "ficha"
export interface EmbedItem {
    /** Destino completo (`#diario:npc:<id>`, `#mention:Magia:<id>`) ou, nas imagens, o id do asset. */
    ref: string
    label: string
}

/** Origem de um bloco de primeiro nível no texto salvo (atributo `md` do nó). */
export interface BlockOrigin {
    index: number
    raw: string
    canon: string
    before: string
    after: string
    /** Definições de referência (`[x]: url`) do texto: quem as usa depende de todas continuarem lá. */
    definitions: number
    isDefinition: boolean
    usesDefinitions: boolean
}

class Unsupported extends Error {}
type Definitions = Map<string, string>

/** Link que o editor mostra como menção (entidade da campanha, nota ou catálogo). */
export const isMentionHref = (href: string | undefined) => !!parseJournalLink(href) || !!parseMentionHref(href)

const paragraph = (content: JSONContent[] = []): JSONContent => (content.length ? { type: "paragraph", content } : { type: "paragraph" })

function inline(nodes: MdNode[], definitions: Definitions, marks: NonNullable<JSONContent["marks"]> = []): JSONContent[] {
    const withMarks = (node: JSONContent): JSONContent => (marks.length ? { ...node, marks } : node)
    return nodes.flatMap((node): JSONContent[] => {
        if (node.type === "text" || node.type === "inlineCode") {
            const text = (node.value ?? "").replace(/[ \t]*\n[ \t]*/g, " ")
            const all = node.type === "inlineCode" ? [...marks, { type: "code" }] : marks
            return text ? [{ type: "text", text, ...(all.length ? { marks: all } : {}) }] : []
        }
        if (node.type === "break") return [withMarks({ type: "hardBreak" })]
        const mark = { strong: "bold", emphasis: "italic", delete: "strike" }[node.type]
        if (mark) return inline(node.children ?? [], definitions, [...marks, { type: mark }])
        if (node.type === "link" || node.type === "linkReference") {
            const href = node.type === "link" ? node.url : definitions.get(node.identifier ?? "")
            if (!href) throw new Unsupported()
            if (isMentionHref(href)) return [withMarks({ type: "journalMention", attrs: { href, label: textOf(node) } })]
            return inline(node.children ?? [], definitions, [...marks, { type: "link", attrs: { href } }])
        }
        throw new Unsupported()
    })
}

/** Imagens do diário de um parágrafo que só tem imagens; `null` = há outra coisa nele. */
function imagesOf(node: MdNode): EmbedItem[] | null {
    if (node.type !== "paragraph") return null
    const items: EmbedItem[] = []
    for (const child of node.children ?? []) {
        if (child.type === "text" && !child.value?.trim()) continue
        const asset = child.type === "image" ? parseJournalImage(child.url) : null
        if (!asset) return null
        items.push({ ref: asset, label: child.alt ?? "" })
    }
    return items
}

/** Menções de um bloco que só tem menções (em lista ou soltas); `null` = há outra coisa nele. */
function mentionsOf(nodes: MdNode[]): EmbedItem[] | null {
    const items: EmbedItem[] = []
    for (const node of nodes) {
        if (node.type === "text" && !node.value?.trim()) continue
        if (node.type === "link" && isMentionHref(node.url)) {
            items.push({ ref: node.url!, label: textOf(node) })
            continue
        }
        const inner = ["paragraph", "list", "listItem"].includes(node.type) ? mentionsOf(node.children ?? []) : null
        if (!inner) return null
        items.push(...inner)
    }
    return items
}

const embed = (kind: EmbedKind, title: string, items: EmbedItem[]): JSONContent => ({ type: "journalEmbed", attrs: { kind, title, items } })

function quote(node: MdNode, definitions: Definitions): JSONContent {
    const found = readBlock(node)
    if (!found) return { type: "blockquote", content: blocks(node.children ?? [], definitions) }
    if (found.kind === "galeria" || found.kind === "cartoes" || found.kind === "ficha") {
        const lists = found.kind === "galeria" ? found.children.map(imagesOf) : [mentionsOf(found.children)]
        if (lists.some((list) => !list)) throw new Unsupported()
        return embed(found.kind, found.title, lists.flatMap((list) => list!))
    }
    const reveal = found.kind === "revelar" || found.kind === "revelado"
    return {
        type: "journalCallout",
        attrs: { kind: reveal ? "revelar" : found.kind, revealed: found.kind === "revelado", blockId: found.blockId, title: found.title },
        content: blocks(found.children, definitions),
    }
}

function listOf(node: MdNode, definitions: Definitions): JSONContent {
    const items = node.children ?? []
    const tasks = items.filter((item) => typeof item.checked === "boolean").length
    if (tasks && (tasks !== items.length || node.ordered)) throw new Unsupported()
    return {
        type: tasks ? "taskList" : node.ordered ? "orderedList" : "bulletList",
        ...(node.ordered ? { attrs: { start: node.start ?? 1 } } : {}),
        content: items.map((item) => {
            const content = blocks(item.children ?? [], definitions)
            if (content[0]!.type !== "paragraph") throw new Unsupported()
            return { type: tasks ? "taskItem" : "listItem", ...(tasks ? { attrs: { checked: !!item.checked } } : {}), content }
        }),
    }
}

function tableOf(node: MdNode, definitions: Definitions): JSONContent {
    const rows = node.children ?? []
    const width = rows[0]?.children?.length ?? 0
    if (!width || rows.some((row) => (row.children?.length ?? 0) > width)) throw new Unsupported()
    return {
        type: "table",
        attrs: { align: node.align ?? [] },
        content: rows.map((row, index) => ({
            type: "tableRow",
            content: Array.from({ length: width }, (_, column) => ({
                type: index ? "tableCell" : "tableHeader",
                content: [paragraph(inline(row.children?.[column]?.children ?? [], definitions))],
            })),
        })),
    }
}

function block(node: MdNode, definitions: Definitions): JSONContent {
    switch (node.type) {
        case "paragraph": {
            const images = imagesOf(node)
            if (images?.length) return embed(images.length > 1 ? "galeria" : "imagem", "", images)
            return paragraph(inline(node.children ?? [], definitions))
        }
        case "heading":
            return { type: "heading", attrs: { level: node.depth ?? 1 }, content: inline(node.children ?? [], definitions) }
        case "blockquote":
            return quote(node, definitions)
        case "list":
            return listOf(node, definitions)
        case "table":
            return tableOf(node, definitions)
        case "thematicBreak":
            return { type: "horizontalRule" }
        case "code":
            if (node.meta) throw new Unsupported()
            return { type: "codeBlock", attrs: { language: node.lang ?? null }, ...(node.value ? { content: [{ type: "text", text: node.value }] } : {}) }
        default:
            throw new Unsupported()
    }
}

function blocks(nodes: MdNode[], definitions: Definitions): JSONContent[] {
    return nodes.length ? nodes.map((node) => block(node, definitions)) : [paragraph()]
}

/** Markdown salvo → documento do editor. */
export function markdownToDoc(markdown: string): JSONContent {
    const root = parseMarkdown(markdown)
    const all = nodesOf(root)
    const definitions: Definitions = new Map()
    for (const node of all) if (node.type === "definition" && node.identifier && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url ?? "")
    const count = root.children?.filter((node) => node.type === "definition").length ?? 0
    let last = 0
    const nodes = root.children ?? []
    const content = nodes.map((node, index): JSONContent => {
        const from = markdown.lastIndexOf("\n", (node.position?.start.offset ?? 0) - 1) + 1
        const start = Math.max(last, from)
        const end = node.position?.end.offset ?? start
        const raw = markdown.slice(start, end)
        const before = markdown.slice(last, start)
        last = end
        let converted: JSONContent
        try {
            converted = block(node, definitions)
        } catch (error) {
            if (!(error instanceof Unsupported)) throw error
            converted = { type: "journalPreserved", content: [{ type: "text", text: raw }] }
        }
        const origin: BlockOrigin = {
            index,
            raw,
            canon: blockToMarkdown(converted),
            before,
            after: index === nodes.length - 1 ? markdown.slice(end) : "",
            definitions: count,
            isDefinition: node.type === "definition",
            usesDefinitions: nodesOf(node).some((child) => child.type.endsWith("Reference")),
        }
        return { ...converted, attrs: { ...converted.attrs, md: origin } }
    })
    return { type: "doc", content: content.length ? content : [paragraph()] }
}

const writer = unified()
    .use(remarkGfm, { tablePipeAlign: false })
    .use(remarkStringify, { bullet: "-", emphasis: "*", rule: "-", fences: true, listItemIndent: "one", resourceLink: true })
const stringify = (node: MdNode) => (writer.stringify({ type: "root", children: [node] } as unknown as Parameters<typeof writer.stringify>[0]) as string).replace(/\n+$/, "")

type Mark = NonNullable<JSONContent["marks"]>[number]
const MARK_ORDER = ["link", "bold", "italic", "strike"]
const MARK_NODES: Record<string, string> = { bold: "strong", italic: "emphasis", strike: "delete" }
const sameMark = (a: Mark, b: Mark) => a.type === b.type && a.attrs?.href === b.attrs?.href

/** Junta os trechos vizinhos com a mesma marca, da mais longa para a mais curta, sem depender da ordem das marcas. */
function phrasing(nodes: JSONContent[], done: Mark[] = []): MdNode[] {
    const out: MdNode[] = []
    for (let index = 0; index < nodes.length; ) {
        const node = nodes[index]!
        const open = (node.marks ?? []).filter((mark) => MARK_ORDER.includes(mark.type) && !done.some((other) => sameMark(mark, other)))
        if (!open.length) {
            out.push(leaf(node))
            index++
            continue
        }
        const runs = open.map((mark) => {
            let end = index
            while (end < nodes.length && nodes[end]!.marks?.some((other) => sameMark(mark, other))) end++
            return { mark, end }
        })
        const { mark, end } = runs.sort((a, b) => b.end - a.end || MARK_ORDER.indexOf(a.mark.type) - MARK_ORDER.indexOf(b.mark.type))[0]!
        const children = phrasing(nodes.slice(index, end), [...done, mark])
        index = end
        if (mark.type === "link") out.push({ type: "link", url: String(mark.attrs?.href ?? ""), children })
        else out.push(...hoisted(MARK_NODES[mark.type]!, children))
    }
    return out
}

/** Espaço na borda de um destaque (`**texto **`) não é Markdown válido: vai para fora dele. */
function hoisted(type: string, children: MdNode[]): MdNode[] {
    const first = children[0]
    const last = children.at(-1)
    const lead = first?.type === "text" ? /^\s*/.exec(first.value!)![0] : ""
    if (lead) first!.value = first!.value!.slice(lead.length)
    const tail = last?.type === "text" ? /\s*$/.exec(last.value!)![0] : ""
    if (tail) last!.value = last!.value!.slice(0, -tail.length)
    const inner = children.filter((child) => child.type !== "text" || child.value)
    return [...(lead ? [{ type: "text", value: lead }] : []), ...(inner.length ? [{ type, children: inner }] : []), ...(tail ? [{ type: "text", value: tail }] : [])]
}

function leaf(node: JSONContent): MdNode {
    if (node.type === "hardBreak") return { type: "break" }
    if (node.type === "journalMention") return { type: "link", url: String(node.attrs?.href ?? ""), children: [{ type: "text", value: String(node.attrs?.label ?? "") }] }
    const code = node.marks?.some((mark) => mark.type === "code")
    return { type: code ? "inlineCode" : "text", value: node.text ?? "" }
}

function inlineToMd(content: JSONContent[] = []): MdNode[] {
    const nodes = phrasing(content)
    const first = nodes[0]
    if (first?.type === "text") first.value = first.value!.trimStart()
    const last = nodes.at(-1)
    if (last?.type === "text") last.value = last.value!.trimEnd()
    while (nodes.at(-1)?.type === "break") nodes.pop()
    return nodes.filter((node) => node.type !== "text" || node.value)
}

/** Linha do marcador: `html` sai sem escape; o título é texto comum. */
const marker = (name: string, title: string): MdNode => ({
    type: "paragraph",
    children: [{ type: "html", value: `[!${name}]` }, ...(title.trim() ? [{ type: "text", value: ` ${title.replace(/\s+/g, " ").trim()}` }] : [])],
})
const mentionNode = (item: EmbedItem): MdNode => ({ type: "paragraph", children: [{ type: "link", url: item.ref, children: [{ type: "text", value: item.label }] }] })

function embedToMd({ kind, title, items }: { kind: EmbedKind; title: string; items: EmbedItem[] }): MdNode | null {
    const images = items.flatMap((item, index): MdNode[] => [...(index ? [{ type: "text", value: "\n" }] : []), { type: "image", url: imageLink(item.ref), alt: item.label }])
    if (kind === "imagem") return items.length ? { type: "paragraph", children: images } : null
    const body: MdNode[] = !items.length
        ? []
        : kind === "galeria"
          ? [{ type: "paragraph", children: images }]
          : kind === "ficha"
            ? [mentionNode(items[0]!)]
            : [{ type: "list", ordered: false, spread: false, children: items.map((item) => ({ type: "listItem", spread: false, children: [mentionNode(item)] })) }]
    return { type: "blockquote", children: [marker(kind, title), ...body] }
}

const childrenToMd = (nodes: JSONContent[] = []) => nodes.flatMap((node) => blockToMd(node) ?? [])

function blockToMd(node: JSONContent): MdNode | null {
    const attrs = node.attrs ?? {}
    switch (node.type) {
        case "paragraph": {
            const children = inlineToMd(node.content)
            return children.length ? { type: "paragraph", children } : null
        }
        case "heading": {
            const children = inlineToMd(node.content)
            return children.length ? { type: "heading", depth: Number(attrs.level ?? 1), children } : null
        }
        case "blockquote": {
            const children = childrenToMd(node.content)
            return children.length ? { type: "blockquote", children } : null
        }
        case "journalCallout": {
            const name = attrs.kind === "revelar" ? `${attrs.revealed ? "revelado" : "revelar"}${attrs.blockId ? `:${attrs.blockId}` : ""}` : String(attrs.kind)
            return { type: "blockquote", children: [marker(name, String(attrs.title ?? "")), ...childrenToMd(node.content)] }
        }
        case "journalEmbed":
            return embedToMd(attrs as { kind: EmbedKind; title: string; items: EmbedItem[] })
        case "bulletList":
        case "orderedList":
        case "taskList": {
            const items = (node.content ?? []).map((item): MdNode => ({ type: "listItem", spread: false, checked: node.type === "taskList" ? !!item.attrs?.checked : null, children: childrenToMd(item.content) }))
            // "- [ ]" sem texto deixa de ser tarefa ao reabrir.
            const kept = node.type === "taskList" ? items.filter((item) => item.children?.length) : items
            return kept.length ? { type: "list", ordered: node.type === "orderedList", start: node.type === "orderedList" ? Number(attrs.start ?? 1) : null, spread: false, children: kept } : null
        }
        case "table": {
            const width = node.content?.[0]?.content?.length ?? 0
            const align = Array.isArray(attrs.align) ? (attrs.align as (string | null)[]) : []
            return {
                type: "table",
                align: Array.from({ length: width }, (_, index) => align[index] ?? null),
                children: (node.content ?? []).map((row) => ({
                    type: "tableRow",
                    children: (row.content ?? []).map((cell) => ({
                        type: "tableCell",
                        children: inlineToMd((cell.content ?? []).flatMap((part, index) => [...(index ? [{ type: "text", text: " " }] : []), ...(part.content ?? [])])),
                    })),
                })),
            }
        }
        case "codeBlock":
            return { type: "code", lang: (attrs.language as string | null) || null, value: (node.content ?? []).map((part) => part.text ?? "").join("") }
        case "horizontalRule":
            return { type: "thematicBreak" }
        case "journalPreserved":
            return { type: "html", value: (node.content ?? []).map((part) => part.text ?? "").join("") }
        default:
            return childrenToMd(node.content)[0] ?? null
    }
}

export function blockToMarkdown(node: JSONContent): string {
    const md = blockToMd(node)
    return md ? stringify(md) : ""
}

export interface DocBlock {
    origin: BlockOrigin | null
    canon: string
}

const listMarker = (text: string) => /^(?:([-*+])|\d+([.)]))(?:\s|$)/.exec(text)?.slice(1).find(Boolean) ?? null
/** Duas listas vizinhas com o mesmo marcador virariam uma só: a segunda troca o marcador dos seus itens. */
const otherMarker = (canon: string, marker: string) =>
    canon.replace(/^(?:-|(\d+)[.)])(?=\s|$)/gm, (_all, number: string | undefined) => (number ? `${number}${marker === "." ? ")" : "."}` : marker === "-" ? "*" : "-"))

/** Monta o texto a partir dos blocos: o que não mudou sai com o trecho e os espaços originais. */
export function joinBlocks(all: DocBlock[]): string {
    const kept = (item: DocBlock) => !!item.origin && item.origin.canon === item.canon
    const definitions = all.filter((item) => item.origin?.isDefinition && kept(item)).length
    let out = ""
    let previous = null as DocBlock | null
    let marker: string | null = null
    for (const item of all) {
        if (!item.canon.trim()) continue
        const { origin } = item
        const neighbor: boolean = !!origin && !!previous?.origin && previous.origin.index === origin.index - 1 && kept(previous)
        // Código recuado e referências só valem no contexto original.
        const inPlace: boolean = kept(item) && (neighbor || !/^(?: {4}|\t)/.test(origin!.raw)) && (!origin!.usesDefinitions || definitions >= origin!.definitions)
        if (previous) out += inPlace && neighbor ? origin!.before : "\n\n"
        else if (inPlace && origin!.index === 0) out += origin!.before
        let text = inPlace ? origin!.raw : item.canon
        const own = listMarker(text)
        if (own && own === marker && !(inPlace && neighbor)) text = otherMarker(item.canon, own)
        marker = listMarker(text)
        out += text
        previous = inPlace ? item : { origin: origin && { ...origin, canon: "\0" }, canon: item.canon }
    }
    return out + (previous?.origin && kept(previous) ? previous.origin.after : "")
}

export const originOf = (attrs: Record<string, unknown> | undefined) => (attrs?.md as BlockOrigin | null | undefined) ?? null

/** Documento do editor → Markdown salvo. */
export const docToMarkdown = (doc: JSONContent) => joinBlocks((doc.content ?? []).map((node) => ({ origin: originOf(node.attrs), canon: blockToMarkdown(node) })))
