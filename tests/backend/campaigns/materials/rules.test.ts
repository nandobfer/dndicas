import { describe, expect, it } from "vitest"
import { SIMILAR, similarity, sketchOf } from "@/features/campaigns/materials/compare"
import { detectFormat, incompatibleHint } from "@/features/campaigns/materials/formats"
import { formatPlace, parsePlace } from "@/features/campaigns/materials/references"
import { buildMarks, findStatBlocks, numberOf, printedPages, type StructurePart } from "@/features/campaigns/materials/structure"
import { findMatches, foldText, locateQuote, snippet, titleLines } from "@/features/campaigns/materials/text"

const page = (n: number, text: string, over: Partial<StructurePart> = {}): StructurePart => ({ n, text, label: `Página ${n}`, kind: "page", ...over })
const bytes = (...values: (number | string)[]) => new Uint8Array(values.flatMap((value) => (typeof value === "string" ? [...Buffer.from(value, "latin1")] : [value])))

describe("pesquisa", () => {
    it("a posição no texto dobrado vale no texto original", () => {
        for (const text of ["Coração de Pedra", "ﬁm ŉ İstanbul ß 𝒜 Ação", "ÁÉÍÓÚ çãõ"]) expect(foldText(text)).toHaveLength(text.length)
        const text = "O 𝒜 barão\nAldous chegou."
        const [found] = findMatches(text, "BARAO aldous")
        expect(text.slice(found!.start, found!.end)).toBe("barão\nAldous")
    })
    it("sem a frase, procura as palavras; nada do que foi digitado vira expressão", () => {
        expect(findMatches("A torre caiu sobre a ponte.", "ponte torre")).toHaveLength(2)
        expect(findMatches("abc", ".*")).toEqual([])
        expect(findMatches("custa (10 PO)", "(10")).toHaveLength(1)
    })
    it("corta o trecho em palavras inteiras", () => {
        const text = "Uma frase longa antes do termo procurado e outra frase longa depois dele."
        const [found] = findMatches(text, "termo")
        expect(snippet(text, found!, 12)).toEqual({ before: "…antes do ", match: "termo", after: " procurado e…" })
    })
    it("a citação precisa estar na fonte", () => {
        expect(locateQuote("O barão Aldous\nVarn governa.", "barao aldous varn")).toEqual({ start: 2, end: 19 })
        expect(locateQuote("O barão Aldous Varn governa.", "barão Aldous morreu")).toBeNull()
        expect(locateQuote("O rei.", "rei")).toBeNull()
    })
})

describe("formatos", () => {
    it.each([
        ["livro.pdf", bytes("%PDF-1.7"), "pdf"],
        ["foto.txt", bytes(0x89, "PNG"), "image"],
        ["casa.docx", bytes("PK", 3, 4), "docx"],
        ["dados.xlsx", bytes("PK", 3, 4), "sheet"],
        ["tudo.zip", bytes("PK", 3, 4), "archive"],
        ["voz.m4a", bytes(0, 0, 0, 0, "ftypM4A "), "audio"],
        ["notas.md", bytes("# Título"), "text"],
        ["salva.txt", bytes("<!DOCTYPE html><p>x"), "web"],
    ])("%s", (name, head, kind) => expect(detectFormat(head, name)).toMatchObject({ ok: true, kind }))

    it.each([
        ["velho.doc", bytes(0xd0, 0xcf, 0x11, 0xe0), ".docx"],
        ["protegido.docx", bytes(0xd0, 0xcf, 0x11, 0xe0), "senha"],
        ["pacote.rar", bytes("Rar!"), ".zip"],
        ["filme.mp4", bytes(0, 0, 0, 0, "ftypisom"), "áudio"],
        ["desenho.txt", bytes("<svg onload=x>"), "PNG"],
        ["livro.pdf", bytes("MZ", 0, 0), "não é lido"],
        ["jogo.apk", bytes("PK", 3, 4), "não é lido"],
    ])("recusa %s com orientação", (name, head, hint) => {
        const result = detectFormat(head, name)
        expect(result.ok).toBe(false)
        expect(result).toMatchObject({ hint: expect.stringContaining(hint) })
    })
    it("avisa antes do envio só o que a extensão já entrega", () => {
        expect(incompatibleHint("a.heic")).toContain("JPEG")
        expect(incompatibleHint("a.pdf")).toBeNull()
    })
})

describe("referências", () => {
    it.each([{ part: 12 }, { part: 12, start: 340, end: 352 }, { part: 7, at: 95000 }])("vai e volta: %o", (place) => expect(parsePlace(formatPlace(place))).toEqual(place))
    it.each(["", "0", "abc", "1:2", "-3", null])("recusa %s", (value) => expect(parsePlace(value)).toBeNull())
})

describe("estrutura", () => {
    it("liga a página citada pela numeração impressa, não pela posição", () => {
        const parts = [page(1, "Capa"), page(2, "Índice"), ...[3, 4, 5, 6].map((n) => page(n, `Texto da página.${n === 3 ? " Veja a pág. 3." : ""}\n${n - 2}`))]
        expect(printedPages(parts).get("3")).toBe(5)
        expect(buildMarks(parts).find((mark) => mark.type === "reference")).toMatchObject({ part: 3, target: 5 })
    })
    it("sem maioria nos números impressos, a referência fica sem destino", () => {
        const parts = [page(1, "Ver pág. 9.\n12"), page(2, "Texto\n40"), page(3, "Texto\n7")]
        expect(buildMarks(parts).find((mark) => mark.type === "reference")).toMatchObject({ target: null })
    })
    it("o título do capítulo não é referência a ele; romanos e arábicos se encontram", () => {
        const parts = [page(1, "Capítulo III\nA torre."), page(2, "Consulte o capítulo 3.")]
        const marks = buildMarks(parts, [{ title: "Capítulo III", level: 1, part: 1 }])
        expect(marks.filter((mark) => mark.type === "reference")).toEqual([expect.objectContaining({ part: 2, target: 1 })])
        expect([numberOf("xiv"), numberOf("7"), numberOf("abc")]).toEqual([14, 7, null])
    })
    it("os títulos lidos pela IA completam o sumário do arquivo, sem repetir o que já está nele", () => {
        const head = (title: string, over = {}) => ({ title, level: 2, start: 0, ai: true, ...over })
        const read: Record<number, ReturnType<typeof head>[]> = {
            2: [head("Só letra grande", { ai: false })],
            4: [head("Capítulo 1"), head("A Vila", { start: 20 })],
            // Cabeçalho repetido no alto da página.
            5: [head("CAPÍTULO I"), head("Tesouro", { start: 20 })],
            6: [head("Capítulo 2: A Estrada"), head("Tesouro", { start: 30 })],
            7: [head("Capítulo 2"), head("Tesouro", { start: 30 })],
            9: [head("Capítulo 1: O Retorno")],
        }
        const parts = Array.from({ length: 9 }, (_, i) => ({ ...page(i + 1, i ? "Texto." : "Veja o capítulo 2 e o capítulo 1."), headings: read[i + 1] ?? [] }))
        const outline = [{ title: "Introdução", level: 1, part: 1 }, { title: "1. A Vila", level: 1, part: 4 }, { title: "Parte 2", level: 1, part: 8 }]
        const marks = buildMarks(parts, outline)
        expect(marks.filter(({ type }) => type !== "reference").map(({ type, title, part }) => [part, type, title])).toEqual([
            [1, "chapter", "Introdução"],
            [4, "chapter", "1. A Vila"],
            [5, "section", "Tesouro"],
            [6, "chapter", "Capítulo 2: A Estrada"],
            [6, "section", "Tesouro"],
            [8, "chapter", "Parte 2"],
            [9, "chapter", "Capítulo 1: O Retorno"],
        ])
        expect(marks.filter(({ type }) => type === "reference").map(({ target }) => target)).toEqual([6, 4])
    })
    it("a linha do título é a que só tem o título", () => {
        const text = "A Torre fica longe.\n— A TORRE —\nVeja\nA Torre Norte\nCapítulo 3\nO Retorno"
        expect(titleLines(text, "A Torre")).toEqual([22])
        expect(titleLines(text, "Capítulo 3 O Retorno")).toEqual([text.indexOf("Capítulo")])
        expect([titleLines(text, "longe"), titleLines(text, " ")]).toEqual([[], []])
    })
    it("título lido pela IA sem lugar certo não repete o do arquivo", () => {
        const headings = [{ title: "Tesouro", level: 2, start: 0 }, { title: "Tesouro", level: 2, start: 30 }, { title: "Tesouro", level: 2, start: null, ai: true }]
        const starts = (outline: Parameters<typeof buildMarks>[1]) => buildMarks([{ ...page(1, "Texto."), headings }], outline).filter(({ title }) => title === "Tesouro").map(({ start }) => start)
        expect([starts([]), starts([{ title: "Abertura", level: 1, part: 1 }])]).toEqual([[0, 30], [null]])
    })
    it("reconhece fichas em português e inglês, e não um CA solto", () => {
        expect(findStatBlocks("Troll da Ponte\nGigante Grande, caótico e mau\nCA 15\nPV 84\nFOR 18 DES 13 CON 20 INT 7 SAB 9 CAR 7")).toMatchObject([{ title: "Troll da Ponte" }])
        expect(findStatBlocks("Bridge Troll\nArmor Class 15\nHit Points 84\nSpeed 30 ft.\nChallenge 5")).toHaveLength(1)
        expect(findStatBlocks("O teste contra CA 15 decide.")).toEqual([])
    })
})

describe("semelhança", () => {
    const text = (seed: number) => Array.from({ length: 60 }, (_, i) => `Frase ${i * seed} sobre o lugar ${i + seed} e a pessoa ${i * 3 + seed}.`).join(" ")
    it("separa outra versão de outro livro", () => {
        const base = sketchOf([text(7)])
        expect(similarity(base, sketchOf([text(7) + " Um parágrafo novo no fim."]))).toBeGreaterThanOrEqual(SIMILAR)
        expect(similarity(base, sketchOf([text(11)]))).toBeLessThan(SIMILAR)
        expect(similarity([], [])).toBe(0)
    })
})
