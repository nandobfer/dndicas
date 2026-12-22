import { describe, expect, it } from "vitest"
import { entryLink, journalHref, noteLink, parseJournalLink, parseJournalTab } from "@/features/campaigns/journal/links"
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

describe("busca sem acento (peças comuns)", () => {
    it("dobra acentos e casa sem diferença de maiúsculas", () => {
        expect(foldAccents("Dragão Ação")).toBe("dragao acao")
        expect(new RegExp(accentInsensitivePattern("acao"), "i").test("AÇÃO")).toBe(true)
        expect(excerptAround("Muito texto antes. O dragão dorme sob a ponte.", "dragao")).toContain("dragão")
    })
})
