import remarkGfm from "remark-gfm"
import remarkParse from "remark-parse"
import { unified } from "unified"
import { parseJournalImage } from "./links"

/**
 * Blocos do texto do diário (DND-125): citações comuns do Markdown com um marcador na primeira linha
 * (`> [!leitura] Título`). Onde o recurso não existe, aparecem como citação legível. Módulo puro: a tela, o editor e o
 * servidor leem os blocos pela mesma gramática (`remark-parse` + GFM, os do `react-markdown`).
 */
export const JOURNAL_BLOCK_KINDS = ["leitura", "segredo", "revelar", "revelado", "galeria", "cartoes", "ficha"] as const
export type JournalBlockKind = (typeof JOURNAL_BLOCK_KINDS)[number]

export const JOURNAL_BLOCK_LABELS: Record<JournalBlockKind, string> = {
    leitura: "Leitura em voz alta",
    segredo: "Só para o mestre",
    revelar: "Oculto dos jogadores",
    revelado: "Revelado aos jogadores",
    galeria: "Galeria",
    cartoes: "Cartões",
    ficha: "Ficha",
}

/** Nó da árvore do Markdown (mdast), só com o que o diário usa. */
export interface MdNode {
    type: string
    value?: string
    url?: string
    title?: string | null
    alt?: string | null
    identifier?: string
    depth?: number
    ordered?: boolean | null
    start?: number | null
    spread?: boolean | null
    checked?: boolean | null
    lang?: string | null
    meta?: string | null
    align?: (string | null)[] | null
    children?: MdNode[]
    data?: { hName?: string; hProperties?: Record<string, unknown> }
    position?: { start: { offset?: number }; end: { offset?: number } }
}

const parser = unified().use(remarkParse).use(remarkGfm)
export const parseMarkdown = (text: string) => parser.parse(text) as unknown as MdNode

export function nodesOf(root: MdNode): MdNode[] {
    const nodes: MdNode[] = []
    const walk = (node: MdNode) => {
        nodes.push(node)
        node.children?.forEach(walk)
    }
    walk(root)
    return nodes
}

export const textOf = (node: MdNode): string => node.value ?? (node.type === "break" ? "\n" : (node.children ?? []).map(textOf).join(""))

const MARKER = new RegExp(`^\\[!(${JOURNAL_BLOCK_KINDS.join("|")})(?::([a-z0-9]{4,32}))?\\][ \\t]*`, "i")
/** Mais frouxo que o marcador de propósito: um marcador privado malformado continua privado. */
const HIDDEN = /^\\?\[!\s*(?:segredo|revelar)(?![a-zà-ú])/i
const HIDDEN_ANYWHERE = /\[!\s*(?:segredo|revelar)(?![a-zà-ú])/i

export interface JournalBlock {
    kind: JournalBlockKind
    blockId: string | null
    title: string
    children: MdNode[]
}

/** Lê o marcador de uma citação; `null` = citação comum. */
export function readBlock(node: MdNode): JournalBlock | null {
    const [first, ...others] = node.children ?? []
    const lead = first?.type === "paragraph" ? first.children?.[0] : undefined
    const match = node.type === "blockquote" && lead?.type === "text" ? MARKER.exec(lead.value ?? "") : null
    if (!match || !first || !lead) return null
    const title: MdNode[] = []
    let rest: MdNode[] = []
    const inline = [{ ...lead, value: lead.value!.slice(match[0].length) }, ...first.children!.slice(1)]
    for (const [index, child] of inline.entries()) {
        const breakAt = child.type === "text" ? child.value!.indexOf("\n") : child.type === "break" ? 0 : -1
        if (breakAt < 0) {
            title.push(child)
            continue
        }
        if (child.type === "text") title.push({ type: "text", value: child.value!.slice(0, breakAt) })
        rest = [...(child.type === "text" ? [{ type: "text", value: child.value!.slice(breakAt + 1) }] : []), ...inline.slice(index + 1)]
        break
    }
    // Título com link, imagem ou destaque vira o primeiro parágrafo: a referência não se perde.
    const plain = title.every((child) => child.type === "text")
    const paragraphs = [plain ? [] : title, rest].filter((children) => children.some((child) => child.type !== "text" || child.value?.trim()))
    return {
        kind: match[1]!.toLowerCase() as JournalBlockKind,
        blockId: match[2]?.toLowerCase() ?? null,
        title: plain ? title.map(textOf).join("").trim() : "",
        children: [...paragraphs.map((children) => ({ type: "paragraph", children })), ...others],
    }
}

/** Trecho da primeira linha do bloco no texto original (depois do prefixo `>`). */
function leadOf(node: MdNode, source: string) {
    const start = node.children?.[0]?.position?.start.offset
    return start === undefined ? "" : source.slice(start, start + 80)
}

/** Bloco que o jogador não pode receber. Confere a árvore e o texto: um marcador disfarçado (escape, definição) também conta. */
function isHidden(node: MdNode, source: string) {
    if (node.type !== "blockquote") return false
    return HIDDEN.test(leadOf(node, source)) || HIDDEN.test(node.children?.[0] ? textOf(node.children[0]) : "")
}

const spanOf = (node: MdNode) => ({ start: node.position?.start.offset ?? 0, end: node.position?.end.offset ?? 0 })

function edited(source: string, edits: { start: number; end: number; value: string }[]) {
    let out = ""
    let last = 0
    for (const edit of edits.sort((a, b) => a.start - b.start)) {
        if (edit.start < last) continue
        out += source.slice(last, edit.start) + edit.value
        last = edit.end
    }
    return out + source.slice(last)
}

/** Blocos privados e ainda não revelados saem inteiros. */
export function withoutHiddenBlocks(source: string): string {
    let text = source
    for (let pass = 0; pass < 10 && text.includes(">"); pass++) {
        const hidden = nodesOf(parseMarkdown(text)).filter((node) => isHidden(node, text))
        if (!hidden.length) break
        text = edited(text, hidden.map((node) => ({ ...spanOf(node), value: "" })))
    }
    return text === source ? source : text.replace(/\n{3,}/g, "\n\n").trim()
}

/** Sobrou um marcador privado que a remoção não reconheceu: o texto não pode ir para os jogadores. */
export const hasHiddenMarker = (source: string) => source.includes("!") && (HIDDEN_ANYWHERE.test(source.replace(/\\/g, "")) || HIDDEN_ANYWHERE.test(textOf(parseMarkdown(source))))

const REVEAL_MARK = /^\[!(revelar|revelado)(?::([a-z0-9]{4,32}))?\]/i

function revealables(source: string) {
    return nodesOf(parseMarkdown(source)).flatMap((node) => {
        const match = node.type === "blockquote" ? REVEAL_MARK.exec(leadOf(node, source)) : null
        const start = node.children?.[0]?.position?.start.offset
        return match && start !== undefined ? [{ start, end: start + match[0].length, id: match[2]?.toLowerCase() ?? null, revealed: match[1]!.toLowerCase() === "revelado" }] : []
    })
}

export const newBlockId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 8)

/** Todo bloco revelável tem um código próprio; cópias coladas recebem outro, para revelar só um deles. */
export function withBlockIds(source: string, nextId: () => string = newBlockId): string {
    if (!/\[!revela/i.test(source)) return source
    const seen = new Set<string>()
    return edited(
        source,
        revealables(source).flatMap(({ start, end, id, revealed }) => {
            if (id && !seen.has(id)) {
                seen.add(id)
                return []
            }
            const fresh = nextId()
            seen.add(fresh)
            return [{ start, end, value: `[!${revealed ? "revelado" : "revelar"}:${fresh}]` }]
        }),
    )
}

/** Muda só o marcador do bloco pedido; `null` = o bloco não está neste texto. */
export function setBlockRevealed(source: string, blockId: string, revealed: boolean): string | null {
    const found = revealables(source).filter((block) => block.id === blockId)
    if (!found.length) return null
    return edited(source, found.map(({ start, end }) => ({ start, end, value: `[!${revealed ? "revelado" : "revelar"}:${blockId}]` })))
}

const TASK = /^((?:[-*+]|\d{1,9}[.)])[ \t]+)\[[ \txX]\]/

/** Marca a tarefa de número `index` (na ordem do texto); `null` = não existe. */
export function setTaskChecked(source: string, index: number, checked: boolean): string | null {
    const item = nodesOf(parseMarkdown(source)).filter((node) => node.type === "listItem" && typeof node.checked === "boolean")[index]
    if (!item) return null
    const { start } = spanOf(item)
    const match = TASK.exec(source.slice(start))
    if (!match) return null
    return edited(source, [{ start, end: start + match[0].length, value: `${match[1]}[${checked ? "x" : " "}]` }])
}

/** Imagens do diário citadas no texto (`#diario-imagem:<id>`), sem repetir. */
export function bodyImages(source: string): string[] {
    if (!source.includes("#diario-imagem")) return []
    return [...new Set(nodesOf(parseMarkdown(source)).flatMap((node) => parseJournalImage(node.url) ?? []))]
}

/** Plugin do `react-markdown`: entrega o bloco lido e o número de cada tarefa aos componentes da tela. */
export function remarkJournalBlocks() {
    return (tree: unknown) => {
        let task = 0
        for (const node of nodesOf(tree as MdNode)) {
            if (node.type === "listItem" && typeof node.checked === "boolean") node.data = { hProperties: { dataTask: String(task++), dataChecked: String(node.checked) } }
            const block = readBlock(node)
            if (!block) continue
            node.children = block.children
            node.data = { hProperties: { dataBlock: block.kind, dataBlockId: block.blockId ?? undefined, dataTitle: block.title || undefined } }
        }
    }
}
