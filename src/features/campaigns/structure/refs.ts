/**
 * Referências temporárias da estruturação (DND-128). A IA nunca vê nem escreve um id: recebe códigos curtos (`N1`, `K3`) e
 * responde com `[[N1]]` ou `[[N1|o duque]]`. O servidor confere cada um e só então monta o link real. Módulo puro.
 */

const PREFIXES = { npc: "N", character: "P", location: "L", faction: "F", item: "I", quest: "Q", chapter: "C", arc: "A", milestone: "K", catalog: "G", clue: "V", secret: "Z", encounter: "B", situation: "T", revelation: "R", session: "J", scene: "S", block: "X" } as const
export type RefKind = keyof typeof PREFIXES

export interface RefTarget {
    id: string
    kind: RefKind
    title: string
    /** Destino do link; nulo para o que não tem página própria (capítulo, arco, marco): vira só texto. */
    href: string | null
}

export interface RefBook {
    get(code: string): RefTarget | undefined
    codeOf(id: string): string | undefined
    /** `código | título`, na ordem recebida. */
    rows: { code: string; target: RefTarget }[]
}

/** Tipos que só as preparações de capítulos (DND-129) e de sessões (DND-130) usam. */
export const REF_LABELS = { character: "Personagem", catalog: "Catálogo", clue: "Pista", secret: "Segredo", encounter: "Encontro", situation: "Situação", revelation: "Descoberta", session: "Sessão", scene: "Cena", block: "Trecho" } as const satisfies Partial<Record<RefKind, string>>

export function refBook(targets: readonly RefTarget[]): RefBook {
    const byCode = new Map<string, RefTarget>()
    const byId = new Map<string, string>()
    const count = new Map<string, number>()
    for (const target of targets) {
        if (byId.has(target.id)) continue
        const prefix = PREFIXES[target.kind]
        const n = (count.get(prefix) ?? 0) + 1
        count.set(prefix, n)
        byCode.set(`${prefix}${n}`, target)
        byId.set(target.id, `${prefix}${n}`)
    }
    return { get: (code) => byCode.get(code.trim().toUpperCase()), codeOf: (id) => byId.get(id), rows: [...byCode].map(([code, target]) => ({ code, target })) }
}

const escapeLabel = (label: string) => label.replace(/[\\[\]]/g, "\\$&").replace(/\s+/g, " ").trim()

/** Link interno escrito pela própria IA: o destino não passou pela conferência, então fica só o texto. */
const FORGED_LINK = /!?\[([^\]\n]*)\]\(\s*<?#(?:diario|mention)[^)\n]*\)/gi
const FORGED_TARGET = /#(?:diario(?:-nota|-imagem)?|mention):[^\s)>\]]*/gi
const TOKEN = /\[\[([^[\]|\n]{1,140})(?:\|([^[\]\n]{1,140}))?\]\]/g

/** Texto com os links reais e os códigos que não existem (eles viram o rótulo, ou reticências sem rótulo). */
export function expandRefs(text: string, book: RefBook): { text: string; unknown: string[] } {
    const unknown: string[] = []
    const clean = text.replace(FORGED_LINK, "$1").replace(FORGED_TARGET, "")
    const expanded = clean.replace(TOKEN, (_, code: string, label?: string) => {
        const target = book.get(code)
        const shown = label?.trim()
        if (!target) {
            unknown.push(code.trim())
            // `[[Duque Varn]]` em vez de um código: o nome continua legível.
            return shown || (/^[A-Z]{1,2}\d+$/i.test(code.trim()) ? "…" : code.trim())
        }
        const name = escapeLabel(shown || target.title)
        return target.href ? `[${name}](${target.href})` : name
    })
    return { text: expanded.trim(), unknown }
}

/** O mesmo texto só com nomes, para os pedidos seguintes: um código só vale na lista do pedido em que foi dado. */
export const plainRefs = (text: string, book: RefBook): string =>
    expandRefs(text, {
        ...book,
        get: (code) => {
            const target = book.get(code)
            return target && { ...target, href: null }
        },
    }).text

/** Códigos de um campo estruturado, só dos tipos que ele aceita e sem repetir. */
export function pickRefs(codes: readonly string[], book: RefBook, kinds: readonly RefKind[]): { ids: string[]; unknown: string[] } {
    const ids = new Set<string>()
    const unknown: string[] = []
    for (const code of codes) {
        const target = book.get(code.replace(/^\[\[|(?:\|.*)?\]\]$/g, ""))
        if (target && kinds.includes(target.kind)) ids.add(target.id)
        else unknown.push(code)
    }
    return { ids: [...ids], unknown }
}
