import type { JSONContent } from "@tiptap/core"
import { describe, expect, it } from "vitest"
import { bodyImages, hasHiddenMarker, revealedBlocks, setBlockRevealed, setTaskChecked, withBlockIds, withoutHiddenBlocks } from "@/features/campaigns/journal/blocks"
import { blockToMarkdown, docToMarkdown, markdownToDoc } from "@/features/campaigns/journal/markdown-doc"

const ID = "0123456789abcdef01234567"
const OTHER = "0123456789abcdef01234568"
const link = (label = "Bartolomeu") => `[${label}](#diario:npc:${ID})`

const samples: Record<string, string> = {
    vazio: "",
    "parágrafos e destaques": "Olá **mundo** e *itálico*, ~~fora~~ e `código`.\n\nOutro parágrafo\ncom quebra simples.\n",
    "marcadores alternativos": "* um\n* dois\n    * três\n\n+ outro\n\n1) a\n2) b\n",
    "títulos dos dois estilos": "Título\n======\n\n## Outro ##\ntexto colado\n",
    "links por referência e com título": `Veja [covil][c] e [site](https://exemplo.com "Site").\n\n[c]: #diario:npc:${ID} "Covil"\n`,
    "menções da campanha e do catálogo": `Fale com ${link()} sobre [Bola de Fogo](#mention:Magia:${OTHER}).`,
    "html cru": 'Texto <b>em html</b> solto.\n\n<div onclick="x()">\ncru\n</div>\n\nfim',
    "nota de rodapé": "Texto[^1].\n\n[^1]: nota",
    tabela: "|a|b|\n|:-|-:|\n|1|2|\n|só uma|\n\nfim",
    "listas aninhadas e soltas": "- a\n\n  segundo parágrafo\n\n- b\n  1. x\n  2. y\n",
    código: "```js title=x\nconst a = 1\n```\n\n    recuado\n    dois\n\n~~~\ntil\n~~~",
    tarefas: "- [ ] uma\n- [x] duas\n",
    "tarefa misturada com item comum": "- [ ] uma\n- comum\n",
    "imagem externa": "![mapa](https://exemplo.com/a.png)",
    blocos: `> [!leitura] Ao chegar\n> A névoa **cobre** tudo.\n\n> [!segredo]\n> ${link()} mente.\n\n> [!revelar:ab12cd34] O cofre\n>\n> Está vazio.\n\n> [!galeria] Mapas\n> ![Norte](#diario-imagem:${ID})\n> ![Sul](#diario-imagem:${OTHER})\n\n> [!cartoes]\n> - ${link()}\n\n> [!ficha]\n> ${link()}`,
    "espaços e linhas extras": "\n\nA\n\n\n\nB\n***\nC  \nD\n\n\n",
}

const blocksOf = (doc: JSONContent) => doc.content!.map((node) => node.type)

describe("Markdown ↔ documento do editor", () => {
    it.each(Object.entries(samples))("%s: texto não editado volta idêntico", (_name, text) => {
        expect(docToMarkdown(markdownToDoc(text))).toBe(text)
    })

    it.each(Object.entries(samples))("%s: reescrito do zero, mantém a mesma estrutura ao reabrir", (_name, text) => {
        const strip = (node: JSONContent): JSONContent => {
            const { md: _md, ...attrs } = node.attrs ?? {}
            return { ...node, ...(node.attrs ? { attrs } : {}), ...(node.content ? { content: node.content.map(strip) } : {}) }
        }
        const doc = strip(markdownToDoc(text))
        const rewritten = docToMarkdown(doc)
        expect(docToMarkdown(strip(markdownToDoc(rewritten)))).toBe(rewritten)
        if (!text.includes("[c]:")) expect(blocksOf(markdownToDoc(rewritten))).toEqual(blocksOf(doc))
    })

    it("editar um parágrafo não altera os demais", () => {
        const text = "* item\n* outro\n\nTexto antigo\n\n|a|\n|-|\n|1|\n"
        const doc = markdownToDoc(text)
        doc.content![1]!.content = [{ type: "text", text: "Texto novo" }]
        expect(docToMarkdown(doc)).toBe(text.replace("antigo", "novo"))
    })

    it("mudar o tipo de um bloco colado no vizinho não junta os dois", () => {
        const doc = markdownToDoc("# Título\ntexto")
        doc.content![0] = { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Título" }] }] }] }
        expect(docToMarkdown(doc)).toBe("- Título\n\ntexto")
    })

    it("apagar a definição não deixa a referência quebrada", () => {
        const doc = markdownToDoc(`Veja [o covil][c].\n\n[c]: #diario:npc:${ID}`)
        doc.content!.pop()
        expect(docToMarkdown(doc)).toBe(`Veja [o covil](#diario:npc:${ID}).`)
    })

    it("texto digitado que parece sintaxe continua texto", () => {
        const typed = { type: "paragraph", content: [{ type: "text", text: "# [x](y) *z* <b> [!segredo]" }] }
        const reopened = markdownToDoc(blockToMarkdown(typed)).content![0]!
        expect(reopened.type).toBe("paragraph")
        expect(reopened.content).toEqual(typed.content)
    })

    it("destaque com espaço na borda e marcas sobrepostas continua válido", () => {
        const bold = { type: "bold" }
        const italic = { type: "italic" }
        const text = blockToMarkdown({ type: "paragraph", content: [{ type: "text", text: "um ", marks: [bold] }, { type: "text", text: "dois", marks: [italic, bold] }, { type: "text", text: " três", marks: [italic] }] })
        const reopened = markdownToDoc(text).content![0]!
        expect(reopened.content!.map((node) => node.text).join("")).toBe("um dois três")
        expect(blockToMarkdown(reopened)).toBe(text)
    })

    it("lê os blocos com tipo, título, código e itens", () => {
        const [read, secret, reveal, gallery, cards, sheet] = markdownToDoc(samples.blocos!).content!
        expect(read).toMatchObject({ type: "journalCallout", attrs: { kind: "leitura", title: "Ao chegar" } })
        expect(secret).toMatchObject({ type: "journalCallout", attrs: { kind: "segredo", title: "" } })
        expect(reveal).toMatchObject({ attrs: { kind: "revelar", revealed: false, blockId: "ab12cd34", title: "O cofre" } })
        expect(gallery).toMatchObject({ type: "journalEmbed", attrs: { kind: "galeria", items: [{ ref: ID, label: "Norte" }, { ref: OTHER, label: "Sul" }] } })
        expect(cards).toMatchObject({ attrs: { kind: "cartoes", items: [{ ref: `#diario:npc:${ID}`, label: "Bartolomeu" }] } })
        expect(sheet).toMatchObject({ attrs: { kind: "ficha" } })
    })
})

describe("blocos privados e reveláveis no texto", () => {
    it.each([
        ["citação", "> [!segredo] Traição\n> O duque mente."],
        ["continuação sem marca", "> [!segredo] Traição\nO duque mente."],
        ["dentro de lista", "- item\n\n  > [!segredo]\n  > O duque mente."],
        ["dentro de outra citação", "> fora\n>\n> > [!revelar:ab12cd34] x\n> > O duque mente."],
        ["código malformado", "> [!revelar:??] x\n> O duque mente."],
        ["maiúsculas", "> [!SEGREDO] x\n> O duque mente."],
        ["entidade", "> &#91;!segredo] x\n> O duque mente."],
        ["marcador com definição", "> [!segredo]\n> O duque mente.\n\n[!segredo]: https://x.com"],
    ])("%s: sai inteiro", (_name, block) => {
        const text = withoutHiddenBlocks(`Antes.\n\n${block}\n\nDepois.`)
        expect(text).not.toContain("duque")
        expect(text).toContain("Antes.")
        expect(text).toContain("Depois.")
    })

    it("o que é público fica como está", () => {
        const text = "Texto.\n\n\n> [!leitura] Alto\n> ouçam\n\n> [!revelado:ab12cd34] Cofre\n> vazio\n"
        expect(withoutHiddenBlocks(text)).toBe(text)
        expect(hasHiddenMarker(text)).toBe(false)
    })

    it("marcador que sobrou é denunciado", () => {
        expect(hasHiddenMarker("```\n> [!segredo] x\n```")).toBe(true)
        expect(hasHiddenMarker("Texto &#91;!revelar:ab] x")).toBe(true)
        expect(hasHiddenMarker("\\[!segredo] x")).toBe(true)
        expect(hasHiddenMarker("Texto [&#33;segredo] x")).toBe(true)
    })

    it("revela e oculta só o bloco pedido", () => {
        const text = "> [!revelar:aaaa1111] A\n> um\n\n> [!revelar:bbbb2222] B\n> dois"
        const shown = setBlockRevealed(text, "bbbb2222", true)!
        expect(withoutHiddenBlocks(shown)).toBe("> [!revelado:bbbb2222] B\n> dois")
        expect(setBlockRevealed(shown, "bbbb2222", false)).toBe(text)
        expect(setBlockRevealed(text, "cccc3333", true)).toBeNull()
    })

    it("bloco sem código ou copiado recebe um código próprio", () => {
        let next = 0
        const text = withBlockIds("> [!revelar] A\n\n> [!revelar:aaaa1111] B\n\n> [!revelar:aaaa1111] C", () => `novo000${++next}`)
        expect(text).toBe("> [!revelar:novo0001] A\n\n> [!revelar:aaaa1111] B\n\n> [!revelar:novo0002] C")
    })

    it("marca a tarefa pela ordem do texto", () => {
        const text = "- [ ] a\n  - [ ] b\n\nfim\n\n1. [x] c"
        expect(setTaskChecked(text, 1, true)).toBe("- [ ] a\n  - [x] b\n\nfim\n\n1. [x] c")
        expect(setTaskChecked(text, 2, false)).toBe("- [ ] a\n  - [ ] b\n\nfim\n\n1. [ ] c")
        expect(setTaskChecked(text, 9, true)).toBeNull()
    })

    it("lista as imagens citadas", () => {
        expect(bodyImages(`![a](#diario-imagem:${ID}) ![b](#diario-imagem:${ID}) ![c](https://x.com/a.png)`)).toEqual([ID])
    })
})

describe("blocos revelados", () => {
    it.each(["> &#91;!revelado:ab12cd34&#93; Carta\n> texto", "> \\[!revelado:ab12cd34\\] Carta\n> texto"])("marcador escrito com escape ou entidade vale como o literal: %s", (text) => {
        expect(revealedBlocks(text).map((block) => block.id)).toEqual(["ab12cd34"])
        expect(withBlockIds(text)).toBe(text)
        expect(setBlockRevealed(text, "ab12cd34", false)).toBe("> [!revelar:ab12cd34] Carta\n> texto")
    })

    it("o conteúdo muda com o texto, o destino e o que o bloco cita, e só com isso", () => {
        const of = (text: string, id = "ab12cd34") => revealedBlocks(text).find((block) => block.id === id)!.content
        const note = "\n\n[^n]: O duque.\n\n[m]: #diario:npc:0123456789abcdef01234567"
        const base = `Antes.\n\n> [!revelado:ab12cd34] Carta\n> Veja [ali][m].[^n]${note}`
        expect(of(base.replace("Antes.", "Outro parágrafo."))).toBe(of(base))
        for (const [from, to] of [["Veja", "Leia"], ["Carta", "Bilhete"], ["O duque", "O conde"], ["#diario:npc:0", "#diario:npc:1"]]) expect(of(base.replace(from!, to!))).not.toBe(of(base))

        const nested = (inner: string) => `> [!revelado:ab12cd34] Fora\n> um\n>\n> > [!revelado:ef56ab78] Dentro\n> > ${inner}`
        expect(of(nested("dois"))).toBe(of(nested("três")))
        expect(of(nested("dois"), "ef56ab78")).not.toBe(of(nested("três"), "ef56ab78"))
    })

    it("nota de rodapé que cita a si mesma não trava", () => {
        expect(revealedBlocks("> [!revelado:ab12cd34] A\n> x[^n]\n\n[^n]: volta[^n]")).toHaveLength(1)
    })
})

describe("remoção de blocos ocultos", () => {
    it("marcador privado lido como definição não se perde, mesmo repetido", () => {
        const block = (text: string) => `> [!segredo]: x\n> ${text}`
        expect(withoutHiddenBlocks(`A cripta.\n\n${block("duque")}\n\n${block("cofre")}`)).toBe("A cripta.")
    })

    it("a definição do bloco não é trocada pela repetida do texto visível", () => {
        expect(withoutHiddenBlocks("> [!segredo] x\n>\n> [p]: https://a.com\n\nVeja [a planta][p].\n\n[P]: https://b.com")).toBe("Veja [a planta][p].")
    })
})
