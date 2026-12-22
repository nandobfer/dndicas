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

const DEFINITIONS: Record<string, string> = { definition: "link", footnoteDefinition: "note" }
const REFERENCES: Record<string, string> = { linkReference: "link", imageReference: "link", footnoteReference: "note" }

/** Chaves das definições (links, imagens e notas de rodapé) citadas por algo que aparece no texto. */
function usedDefinitions(root: MdNode): Set<string> {
    const notes = new Map(nodesOf(root).flatMap((node) => (node.type === "footnoteDefinition" ? [[node.identifier, node] as const] : [])))
    const used = new Set<string>()
    const walk = (node: MdNode) => {
        const kind = REFERENCES[node.type]
        const key = `${kind}:${node.identifier}`
        if (kind && !used.has(key)) {
            used.add(key)
            if (kind === "note") notes.get(node.identifier)?.children?.forEach(walk)
        }
        // A nota de rodapé só aparece se algo visível a cita.
        node.children?.forEach((child) => child.type !== "footnoteDefinition" && walk(child))
    }
    walk(root)
    return used
}

/** Definições que nada cita não aparecem na tela, mas o conteúdo delas (destino, título, nota) seguiria no texto. */
export function withoutUnusedDefinitions(source: string): string {
    if (!source.includes("]:")) return source
    const root = parseMarkdown(source)
    const used = usedDefinitions(root)
    const unused = nodesOf(root).filter((node) => {
        // Só a primeira definição de cada nome vale: ao passar por ela, a chave sai e as repetidas contam como sem uso.
        const kind = DEFINITIONS[node.type]
        return kind && !used.delete(`${kind}:${node.identifier}`)
    })
    return unused.length ? tidy(edited(source, unused.map((node) => ({ ...spanOf(node), value: "" })))) : source
}

const tidy = (text: string) => text.replace(/\n{3,}/g, "\n\n").trim()

/**
 * Separa os blocos privados e ainda não revelados do resto do texto. `hidden` traz o trecho de cada um, os destinos que ele cita,
 * lidos com as definições do texto original, e o trecho das definições e notas de rodapé que só eles citavam.
 */
function splitHidden(source: string): { visible: string; hidden: string[] } {
    let text = source
    const hidden: string[] = []
    const definitions = new Map<string, { node: MdNode; content: string }>()
    const cited = new Set<string>()
    // Trecho cru e tudo o que o parser leu nele, já sem escapes e entidades: texto, título, texto alternativo, rótulo.
    const contentOf = (node: MdNode) => {
        const fields = nodesOf(node).flatMap((child) => Object.values(child).filter((value) => typeof value === "string"))
        return [text.slice(spanOf(node).start, spanOf(node).end), textOf(node), ...fields].join("\n")
    }
    const cite = (node: MdNode) => {
        for (const { type, identifier, url } of nodesOf(node)) {
            if (url) hidden.push(url, unescaped(url))
            const key = `${REFERENCES[type]}:${identifier}`
            const definition = REFERENCES[type] && !cited.has(key) ? definitions.get(key) : undefined
            if (!definition) continue
            cited.add(key)
            cite(definition.node)
        }
    }
    for (let pass = 0; pass < 10 && text.includes(">"); pass++) {
        const nodes = nodesOf(parseMarkdown(text))
        const blocks = nodes.filter((node) => isHidden(node, text))
        if (!blocks.length) break
        const seen = new Set<string>()
        // A definição repetida sai na mesma passada: sem a primeira, que pode estar no bloco, ela passaria a valer no texto visível.
        const repeated = nodes.filter((node) => {
            const key = `${DEFINITIONS[node.type]}:${node.identifier}`
            if (!DEFINITIONS[node.type]) return false
            if (!definitions.has(key)) definitions.set(key, { node, content: contentOf(node) })
            return seen.has(key) || !seen.add(key)
        })
        for (const block of blocks) {
            hidden.push(contentOf(block))
            cite(block)
        }
        text = edited(text, [...blocks, ...repeated].map((node) => ({ ...spanOf(node), value: "" })))
    }
    const visible = withoutUnusedDefinitions(text === source ? source : tidy(text))
    if (cited.size) {
        // A definição que continua no texto visível não é do bloco: o que está escrito nela segue aberto.
        const open = new Set(nodesOf(parseMarkdown(visible)).map((node) => `${DEFINITIONS[node.type]}:${node.identifier}`))
        for (const key of cited) if (!open.has(key)) hidden.push(definitions.get(key)!.content)
    }
    return { visible, hidden }
}

/** Blocos privados e ainda não revelados saem inteiros, com as definições que só eles citavam. */
export const withoutHiddenBlocks = (source: string): string => splitHidden(source).visible

/** Confere se um bloco oculto cita um arquivo de algum jeito: no texto dele e das notas que só ele cita, ou nos destinos lidos (escapes, entidades e `%`). */
export function hiddenCitations(source: string): (assetId: string) => boolean {
    const text = splitHidden(source).hidden.join("\n").toLowerCase()
    return (assetId) => text.includes(assetId.toLowerCase())
}

/** Sobrou um marcador privado que a remoção não reconheceu: o texto não pode ir para os jogadores. */
export const hasHiddenMarker = (source: string) => /[!&]/.test(source) && (HIDDEN_ANYWHERE.test(source.replace(/\\/g, "")) || HIDDEN_ANYWHERE.test(textOf(parseMarkdown(source))))

const REVEAL_MARK = /^\[!(revelar|revelado)(?::([a-z0-9]{4,32}))?\]/i

/** Fim, no texto original, dos `length` primeiros caracteres lidos a partir de `start`: escape e entidade valem um só. */
function sourceEnd(source: string, start: number, length: number) {
    const char = /\\[!-/:-@[-`{-~]|&[^;\s]{1,32};|[\s\S]/y
    char.lastIndex = start
    for (let index = 0; index < length; index++) char.exec(source)
    return char.lastIndex
}

function revealables(source: string, root = source.includes(">") ? parseMarkdown(source) : null) {
    return (root ? nodesOf(root) : []).flatMap((node) => {
        const start = node.children?.[0]?.position?.start.offset
        if (node.type !== "blockquote" || start === undefined) return []
        // O marcador vale como a tela o lê, mesmo escrito com escapes ou entidades.
        const literal = REVEAL_MARK.exec(leadOf(node, source))
        const match = literal ?? REVEAL_MARK.exec(textOf(node.children![0]!))
        return match ? [{ node, start, end: literal ? start + match[0].length : sourceEnd(source, start, match[0].length), id: match[2]?.toLowerCase() ?? null, revealed: match[1]!.toLowerCase() === "revelado" }] : []
    })
}

export const hasRevealable = (source: string) => revealables(source).length > 0

export const newBlockId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 8)

/** Todo bloco revelável tem um código próprio; cópias coladas recebem outro, para revelar só um deles. */
export function withBlockIds(source: string, nextId: () => string = newBlockId): string {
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

/**
 * Blocos revelados do texto e o conteúdo de cada um, para saber se ainda é o mesmo. Conta o que o bloco mostra: definições e notas
 * de rodapé que ele cita entram; outro bloco revelado dentro dele é conferido à parte.
 */
export function revealedBlocks(source: string): { id: string; content: string }[] {
    const root = parseMarkdown(source)
    const blocks = revealables(source, root).flatMap(({ node, id, revealed }) => (revealed && id ? [{ node, id }] : []))
    if (!blocks.length) return []
    const inner = new Set(blocks.map((block) => block.node))
    const definitions = new Map<string, MdNode>()
    for (const node of nodesOf(root)) {
        const key = `${DEFINITIONS[node.type]}:${node.identifier}`
        if (DEFINITIONS[node.type] && !definitions.has(key)) definitions.set(key, node)
    }
    return blocks.map(({ node: block, id }) => {
        const cited = new Set<string>()
        const shown = ({ position: _position, data: _data, children, ...node }: MdNode): unknown => {
            const key = `${REFERENCES[node.type]}:${node.identifier}`
            const definition = REFERENCES[node.type] && !cited.has(key) ? definitions.get(key) : undefined
            if (definition) cited.add(key)
            return { ...node, children: children?.filter((child) => !inner.has(child)).map(shown), definition: definition && shown(definition) }
        }
        return { id, content: JSON.stringify(shown(block)) }
    })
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

/** Imagens do diário que aparecem no texto (`#diario-imagem:<id>`), sem repetir. Definição que nenhuma imagem usa não conta. */
export function bodyImages(source: string): string[] {
    if (!source.includes("![")) return []
    const nodes = nodesOf(parseMarkdown(source))
    const definitions = new Map<string | undefined, string | undefined>()
    for (const node of nodes) if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url)
    return [...new Set(nodes.flatMap((node) => parseJournalImage(node.type === "image" ? node.url : node.type === "imageReference" ? definitions.get(node.identifier) : null) ?? []))]
}

function unescaped(url: string) {
    try {
        return decodeURIComponent(url)
    } catch {
        return url
    }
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
