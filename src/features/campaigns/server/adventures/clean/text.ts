import { revealedBlocks, setBlockRevealed, setTaskChecked, withBlockIds } from "../../../journal/blocks"
import { entryLink, ENTRY_LINK_PREFIX } from "../../../journal/links"
import { idsIn } from "../../../adventures/refs"
import { rewriteJournalLinks } from "../../journal/markdown"
import type { CleanContext } from "./common"

/** Textos em Markdown: o link de quem não vai vira só o nome, e o que foi revelado ao grupo volta a ser segredo. */

const IMAGE = /!\[([^\]]*)\]\(#diario-imagem:([a-f0-9]{24})\)/gi
const isId = (text: string) => idsIn(text)[0]?.length === text.length

export function cleanText(source: string, ctx: CleanContext): string {
    if (!source || isId(source)) return source
    let text = source
    if (text.includes("#diario")) {
        text = text.replace(IMAGE, (image, caption: string, id: string) => (ctx.has(id.toLowerCase()) ? image : caption))
        text = rewriteJournalLinks(text, (target) => {
            // Notas são sempre de uma pessoa.
            if ("noteId" in target || !ctx.has(target.entryId)) return null
            return target.kind ? entryLink(target.kind, target.entryId) : `${ENTRY_LINK_PREFIX}${target.entryId}`
        })
    }
    // Endereço copiado da tela, ou link escrito fora do Markdown: o id de algo que não vai não segue escondido no texto.
    for (const id of new Set(idsIn(text))) if (ctx.foreign(id)) text = text.replace(new RegExp(id, "gi"), "")
    return text
}

/** `[!revelado]` volta a `[!revelar]`, e as tarefas marcadas durante o jogo ficam por fazer. */
export function unplayedText(source: string): string {
    if (!/\[|&#/.test(source)) return source
    let text = withBlockIds(source)
    for (const { id } of revealedBlocks(text)) text = setBlockRevealed(text, id, false) ?? text
    if (!/\[[xX]\]/.test(text)) return text
    for (let index = 0; ; index++) {
        const next = setTaskChecked(text, index, false)
        if (next === null) return text
        text = next
    }
}

const isPlain = (value: object) => {
    const proto: unknown = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}
/** Limpa todo texto do valor e tira das listas `sources` os pontos de materiais que não vão. */
export function cleanTexts<T>(value: T, ctx: CleanContext): T {
    const visit = (item: unknown, key = ""): unknown => {
        if (typeof item === "string") return cleanText(item, ctx)
        if (!item || typeof item !== "object") return item
        if (Array.isArray(item)) {
            const rows = key === "sources" ? item.filter((row: { materialId?: string } | null) => !row?.materialId || ctx.has(row.materialId)) : item
            return rows.map((row) => visit(row))
        }
        return isPlain(item) ? Object.fromEntries(Object.entries(item).map(([name, inner]) => [name, visit(inner, name)])) : item
    }
    return visit(value) as T
}
