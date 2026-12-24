import remarkGfm from "remark-gfm"
import remarkParse from "remark-parse"
import { unified } from "unified"
import { JOURNAL_BLOCK_KINDS, textOf } from "../../journal/blocks"
import { parseMentionHref } from "@/features/opex-agent/mentions"
import { HIDDEN_ALIAS } from "../../journal/aliases"
import { parseJournalLink } from "../../journal/links"

/**
 * Links internos do diário no Markdown (DND-102), lidos com a mesma gramática da tela (`remark-parse` + GFM, os do
 * `react-markdown`): título opcional, `<destino>`, referência com definição, escapes e entidades contam como link. Quem
 * coleta, filtra ou remove destinos no servidor usa este módulo; uma expressão regular deixaria passar formas válidas.
 */

export type JournalLinkTarget = NonNullable<ReturnType<typeof parseJournalLink>>

interface MdNode {
    type: string
    value?: string
    url?: string
    alt?: string | null
    identifier?: string
    children?: MdNode[]
    position?: { start: { offset?: number }; end: { offset?: number } }
}

const parser = unified().use(remarkParse).use(remarkGfm)
/** Destino solto no texto (código, HTML, texto comum): não vira link na tela, mas o id também não pode sair. */
const RAW_TARGET = /#diario(?:-nota)?:(?:[a-z]+:)?[a-f0-9]{24}/gi
const MAX_PASSES = 10

/** Alvo de um destino: `undefined` = não é do diário; `null` = é do diário, mas inválido. */
function targetOf(url: string | undefined): JournalLinkTarget | null | undefined {
    let href = url ?? ""
    try {
        href = decodeURIComponent(href)
    } catch {
        // Percentual malformado: vale o texto como está.
    }
    return /^#diario(?:-nota)?:/i.test(href) ? parseJournalLink(href.toLowerCase()) : undefined
}

function nodesOf(text: string): { nodes: MdNode[]; urlOf: (node: MdNode) => string | undefined } {
    const nodes: MdNode[] = []
    const walk = (node: MdNode) => {
        nodes.push(node)
        node.children?.forEach(walk)
    }
    // Todo link em Markdown que aceita um fragmento precisa de `[`.
    if (text.includes("[")) walk(parser.parse(text) as unknown as MdNode)
    const definitions = new Map<string, string>()
    for (const node of nodes) if (node.type === "definition" && node.identifier && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url ?? "")
    return { nodes, urlOf: (node) => (node.type.endsWith("Reference") ? definitions.get(node.identifier ?? "") : node.url) }
}

export function journalLinkTargets(text: string): JournalLinkTarget[] {
    const { nodes, urlOf } = nodesOf(text)
    return [...nodes.map(urlOf), ...(text.match(RAW_TARGET) ?? [])].flatMap((url) => targetOf(url) ?? [])
}

/** Destino do link, `null` para deixar só o texto, ou o rótulo que entra no lugar do atual. */
type Resolve = (target: JournalLinkTarget, label: string) => string | null | { label: string; href: string | null }

const escapeLabel = (label: string) => label.replace(/[\\[\]]/g, "\\$&").replace(/\s+/g, " ")

function applied(text: string, edits: { start: number; end: number; value: string }[]) {
    let out = ""
    let last = 0
    for (const edit of edits.sort((a, b) => a.start - b.start || b.end - a.end)) {
        // Dentro de um trecho já trocado.
        if (edit.start < last) continue
        out += text.slice(last, edit.start) + edit.value
        last = edit.end
    }
    return out + text.slice(last)
}

function rewriteOnce(text: string, resolve: Resolve): string {
    const { nodes, urlOf } = nodesOf(text)
    const edits: { start: number; end: number; value: string }[] = []
    for (const node of nodes) {
        const target = targetOf(urlOf(node))
        const start = node.position?.start.offset
        const end = node.position?.end.offset
        if (start === undefined || end === undefined) continue
        if (node.type === "image" || node.type === "imageReference") {
            const alt = node.alt ?? ""
            // O texto alternativo pode embutir outro link, que o Markdown descarta: o nome conta para os alvos de todos.
            const inner = text.slice(start, end).includes("#") ? journalLinkTargets(text.slice(start + 1, end)) : []
            const [own, ...others] = [target ?? null, ...inner].map((item) => item && resolve(item, alt))
            const masked = [own, ...others].find((item) => item && typeof item === "object")
            if (target === undefined && !masked) continue
            // Imagem do diário não existe: vira um link comum, e quem ler depois ainda sabe de quem é o nome. O que já estava oculto no
            // texto alternativo é apelido da própria entrada: ligá-lo ao alvo diria quem é.
            const { label, href } = masked && typeof masked === "object" ? masked : { label: alt, href: typeof own === "string" ? own : null }
            if (alt.includes(HIDDEN_ALIAS)) edits.push({ start, end, value: masked ? escapeLabel(HIDDEN_ALIAS) : alt })
            else edits.push({ start, end, value: href && label ? `[${escapeLabel(label)}](${href})` : masked ? escapeLabel(label) : alt })
            continue
        }
        if (target === undefined) continue
        if (node.type === "link" || node.type === "linkReference") {
            const found = target && resolve(target, textOf(node))
            if (found && typeof found === "object") {
                const label = escapeLabel(found.label)
                edits.push({ start, end, value: found.href ? `[${label}](${found.href})` : label })
                continue
            }
            const href = found
            const labelEnd = node.children?.at(-1)?.position?.end.offset ?? start + 1
            edits.push({ start, end: start + 1, value: href ? "[" : "" }, { start: labelEnd, end, value: href ? `](${href})` : "" })
        } else {
            // A definição já foi levada para dentro dos links.
            edits.push({ start, end, value: "" })
        }
    }
    return applied(text, edits).replace(RAW_TARGET, (raw) => {
        const target = targetOf(raw)
        const found = target && resolve(target, "")
        return found && (typeof found === "string" || found.href) ? raw : ""
    })
}

/** Troca cada link do diário pelo destino resolvido, em `[texto](destino)`; `null` deixa só o texto. */
export function rewriteJournalLinks(text: string, resolve: Resolve): string {
    // Tirar um link pode fazer o texto em volta virar outro (colchetes aninhados): repete até estabilizar.
    for (let pass = 0; pass < MAX_PASSES; pass++) {
        const next = rewriteOnce(text, resolve)
        if (next === text) break
        text = next
    }
    return text
}

export interface CatalogRef {
    type: string
    id: string
}

/** Entidades do catálogo citadas no texto (`#mention:Tipo:id`), com a mesma leitura da tela. */
export function catalogRefs(text: string): CatalogRef[] {
    const { nodes, urlOf } = nodesOf(text)
    return nodes.flatMap((node) => (node.type === "link" || node.type === "linkReference" ? (parseMentionHref(urlOf(node)) ?? []) : []))
}

/** Confere cada menção do catálogo: `null` deixa só o texto; um rótulo diferente do atual entra no lugar dele. */
export function rewriteCatalogRefs(text: string, resolve: (ref: CatalogRef, label: string) => string | null): string {
    for (let pass = 0; pass < MAX_PASSES; pass++) {
        const { nodes, urlOf } = nodesOf(text)
        const edits = nodes.flatMap((node) => {
            const href = urlOf(node)
            const ref = node.type === "link" || node.type === "linkReference" ? parseMentionHref(href) : null
            const start = node.position?.start.offset
            const end = node.position?.end.offset
            if (!ref || start === undefined || end === undefined) return []
            const label = textOf(node)
            const next = resolve(ref, label)
            if (next === label) return []
            return [{ start, end, value: next === null ? escapeLabel(label) : `[${escapeLabel(next)}](${href})` }]
        })
        if (!edits.length) break
        text = applied(text, edits)
    }
    return text
}

/** Tira o link (da campanha, do catálogo ou externo) e deixa o texto quando o rótulo atende à condição. */
export function unlinkLabels(text: string, matches: (label: string) => boolean): string {
    for (let pass = 0; pass < MAX_PASSES; pass++) {
        const edits = nodesOf(text).nodes.flatMap((node) => {
            const start = node.position?.start.offset
            const end = node.position?.end.offset
            if ((node.type !== "link" && node.type !== "linkReference") || start === undefined || end === undefined || !matches(textOf(node))) return []
            const first = node.children?.[0]?.position?.start.offset ?? end
            return [{ start, end: first, value: "" }, { start: node.children?.at(-1)?.position?.end.offset ?? end, end, value: "" }]
        })
        if (!edits.length) break
        text = applied(text, edits)
    }
    return text
}

const BLOCK_MARKER = new RegExp(`\\[!(?:${JOURNAL_BLOCK_KINDS.join("|")})(?::[a-z0-9]+)?\\][ \\t]*`, "gi")

/** Texto para busca e trechos: links internos e imagens viram só o rótulo, sem destinos (`#diario…`) nem marcadores de bloco. */
export const withoutJournalLinks = (text: string) =>
    rewriteJournalLinks(text, () => null)
        .replace(/!\[([^\]]*)\]\(#diario-imagem:[^)]*\)/gi, "$1")
        .replace(/#diario(?:-nota|-imagem)?:[a-z0-9:]*/gi, "")
        .replace(BLOCK_MARKER, "")

/** O mesmo, para um campo que não é Markdown na tela: o `[oculto]` no lugar de um rótulo vai sem as barras de escape. */
export const plainJournalText = (text: string) => withoutJournalLinks(text).replaceAll(escapeLabel(HIDDEN_ALIAS), HIDDEN_ALIAS)
