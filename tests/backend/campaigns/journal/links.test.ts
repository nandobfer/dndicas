import { describe, expect, it } from "vitest"
import { entryLink, journalHref, noteLink, parseJournalLink, parseJournalTab } from "@/features/campaigns/journal/links"
import { journalLinkTargets, rewriteJournalLinks, withoutJournalLinks } from "@/features/campaigns/server/journal/markdown"
import { accentInsensitivePattern, excerptAround, foldAccents } from "@/features/campaign-shared/journal/search"

const ID = "0123456789abcdef01234567"

describe("links do diário das campanhas", () => {
    it("aba desconhecida ou removida cai na aba padrão", () => {
        expect(parseJournalTab("npcs")).toBe("npcs")
        expect(parseJournalTab("memorias")).toBe("capitulos")
        expect(parseJournalTab(null)).toBe("capitulos")
    })

    it("monta e lê os links internos (entrada com tipo, sem tipo e nota)", () => {
        expect(parseJournalLink(entryLink("npc", ID))).toEqual({ entryId: ID, kind: "npc" })
        expect(parseJournalLink(`#diario:${ID}`)).toEqual({ entryId: ID, kind: null })
        expect(parseJournalLink(noteLink(ID))).toEqual({ noteId: ID })
        expect(parseJournalLink(`#diario:dragao:${ID}`)).toBeNull()
        expect(parseJournalLink("https://exemplo.com")).toBeNull()
    })

    it("o destino de cada alvo sai de um único lugar", () => {
        expect(journalHref("c1")).toBe("/campanhas/c1/diario")
        expect(journalHref("c1", { entryId: ID, kind: "npc" })).toBe(`/campanhas/c1/diario?aba=npcs#entrada-${ID}`)
        expect(journalHref("c1", { entryId: ID, kind: "event" })).toBe(`/campanhas/c1/diario?aba=anotacoes&tipo=event#entrada-${ID}`)
        expect(journalHref("c1", { noteId: ID })).toBe(`/campanhas/c1/diario?aba=notas#nota-${ID}`)
    })
})

describe("links internos no Markdown (mesma gramática da tela)", () => {
    const target = `#diario:npc:${ID}`
    it.each([
        ["simples", `Veja [o **covil**](${target}).`],
        ["título com aspas duplas", `Veja [o **covil**](${target} "Covil").`],
        ["título com aspas simples", `Veja [o **covil**](${target} 'Covil').`],
        ["título entre parênteses", `Veja [o **covil**](${target} (Covil)).`],
        ["destino entre <>", `Veja [o **covil**](<${target}>).`],
        ["espaços e quebra de linha", `Veja [o **covil**](  ${target}\n"Covil" ).`],
        ["escape", `Veja [o **covil**](\\${target}).`],
        ["entidade", `Veja [o **covil**](&#35;diario:npc:${ID}).`],
        ["percentual", `Veja [o **covil**](#diario%3Anpc:${ID}).`],
        ["maiúsculas", `Veja [o **covil**](${target.toUpperCase().replace("#DIARIO", "#diario")}).`],
    ])("%s: coleta, normaliza e remove o destino", (_form, text) => {
        expect(journalLinkTargets(text)).toContainEqual({ entryId: ID, kind: "npc" })
        expect(rewriteJournalLinks(text, () => target)).toBe(`Veja [o **covil**](${target}).`)
        expect(rewriteJournalLinks(text, () => null)).toBe("Veja o **covil**.")
        expect(withoutJournalLinks(text)).toBe("Veja o **covil**.")
    })

    it("referências, colchetes no rótulo, imagem, código e links aninhados não deixam o destino passar", () => {
        for (const text of [`[covil][c] e [c]\n\n[c]: ${target} "Covil"`, `[a [b] c](${target})`, `![covil](${target})`, `\`${target}\``, `[[a](${target})](${target} "x")`, `<a href="${target}">x</a>`]) {
            expect(journalLinkTargets(text)).toContainEqual({ entryId: ID, kind: "npc" })
            expect(rewriteJournalLinks(text, () => null)).not.toContain(ID)
        }
        expect(rewriteJournalLinks(`[covil][c]\n\n[c]: ${target}`, () => target).trim()).toBe(`[covil](${target})`)
    })

    it("imagem com destino do diário vira link, passa pela conferência do nome e não liga o que já estava oculto", () => {
        expect(rewriteJournalLinks(`Vi ![Corvo](${target} "Corvo").`, () => target)).toBe(`Vi [Corvo](${target}).`)
        expect(rewriteJournalLinks(`Vi ![Corvo](${target}).`, () => null)).toBe("Vi Corvo.")
        expect(rewriteJournalLinks(`Vi ![](${target}).`, () => target)).toBe("Vi .")
        expect(rewriteJournalLinks(`Vi ![Corvo](${target}).`, (_target, label) => (label === "Corvo" ? { label: "Barão", href: target } : target))).toBe(`Vi [Barão](${target}).`)
        // `[oculto]` é apelido secreto de quem escreve: o título do alvo no lugar dele diria quem é.
        expect(rewriteJournalLinks(`Vi ![[oculto]](${target}).`, () => ({ label: "Barão", href: target }))).toBe("Vi \\[oculto\\].")
        expect(rewriteJournalLinks("![Mapa](https://exemplo.com/#a)", () => null)).toBe("![Mapa](https://exemplo.com/#a)")
    })

    it("links externos e o restante do texto ficam como estão", () => {
        const text = "# Título\n\n- [site](https://exemplo.com \"Site\") e [ref][r]\n\n[r]: https://exemplo.com\n"
        expect(rewriteJournalLinks(text, () => null)).toBe(text)
    })
})

describe("busca sem acento (peças comuns)", () => {
    it("dobra acentos e casa sem diferença de maiúsculas", () => {
        expect(foldAccents("Dragão Ação")).toBe("dragao acao")
        expect(new RegExp(accentInsensitivePattern("acao"), "i").test("AÇÃO")).toBe(true)
        expect(excerptAround("Muito texto antes. O dragão dorme sob a ponte.", "dragao")).toContain("dragão")
    })
})
