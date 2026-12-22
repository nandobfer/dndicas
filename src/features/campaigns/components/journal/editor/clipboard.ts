import type { JSONContent } from "@tiptap/core"
import { Fragment, Slice, type Node as DocNode, type Schema } from "@tiptap/pm/model"
import { blockToMarkdown, markdownToDoc } from "../../../journal/markdown-doc"

/** Trecho copiado → Markdown, para colar em qualquer campo da campanha sem perder menções nem blocos. */
export function sliceToMarkdown(slice: Slice): string {
    const nodes: DocNode[] = []
    slice.content.forEach((node) => nodes.push(node))
    const only = nodes.length === 1 ? nodes[0]! : null
    // Parte de um código continua sendo só o texto dela.
    if (only?.type.spec.code && slice.openStart > 0) return only.textContent
    if (nodes[0]?.isInline) return blockToMarkdown({ type: "paragraph", content: nodes.map((node) => node.toJSON() as JSONContent) })
    return nodes
        .map((node) => blockToMarkdown(node.toJSON() as JSONContent))
        .filter(Boolean)
        .join("\n\n")
}

/** A origem no texto salvo vale só no lugar de onde veio. */
const withoutOrigin = (node: JSONContent): JSONContent => ({ ...node, attrs: { ...node.attrs, md: null } })

/** Markdown colado → conteúdo do editor. `literal` (Ctrl+Shift+V) mantém os símbolos como texto. */
export function markdownToSlice(schema: Schema, text: string, literal: boolean): Slice {
    if (!literal) {
        try {
            const nodes = (markdownToDoc(text).content ?? []).map((node) => schema.nodeFromJSON(withoutOrigin(node)))
            for (const node of nodes) node.check()
            const fragment = Fragment.from(nodes)
            return nodes.length === 1 && nodes[0]!.type.name === "paragraph" ? new Slice(fragment, 1, 1) : new Slice(fragment, 0, 0)
        } catch {
            // Algo que o editor não representa entra como texto.
        }
    }
    const lines = text.replace(/\r\n?/g, "\n").split(/\n+/)
    return new Slice(Fragment.from(lines.map((line) => schema.nodes.paragraph!.create(null, line ? schema.text(line) : null))), 1, 1)
}
