/** Links dentro do texto que vai à IA (DND-134). Ela só vê códigos, e só o que já estava no trecho volta a ser link. Módulo puro. */
const LINK = /\]\(([^()\s]+)(\s+"[^"]*")?\)/g
const ENTRY = /#diario:(?:[a-z]+:)?([a-f0-9]{24})/gi

export const journalRefs = (text: string): string[] => [...text.matchAll(ENTRY)].map((match) => match[1]!.toLowerCase())

/** Troca cada destino por um código, somando os novos a `known`. */
export function hideLinks(text: string, known: string[]): string {
    return text.replace(LINK, (_, target: string) => {
        if (!known.includes(target)) known.push(target)
        return `](L${known.indexOf(target) + 1})`
    })
}
/** Devolve os destinos. Um que a IA inventou sai, e fica só o texto; o mesmo vale para um endereço do diário solto. */
export function showLinks(text: string, known: readonly string[]): string {
    const linked = text.replace(/(!?)\[([^\]]*)\]\(([^()\s]+)(?:\s+"[^"]*")?\)/g, (_, image: string, label: string, code: string) => {
        const target = known[Number(/^L(\d+)$/.exec(code)?.[1] ?? 0) - 1]
        return target ? `${image}[${label}](${target})` : label
    })
    return linked.replace(/(\]\()?#[a-z-]+:[^\s)]+/gi, (raw, open?: string) => (open && known.includes(raw.slice(2)) ? raw : (open ?? "")))
}
