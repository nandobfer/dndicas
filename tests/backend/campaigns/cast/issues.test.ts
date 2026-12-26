import { describe, expect, it } from "vitest"
import { issuesOf, issueText, lifeProtected, openIssues, optionalNotes, provable, recalculate, sheetIssues, statedLife, validFix, type IssueSource } from "@/features/campaigns/cast/issues"
import { castFixOutput, castSheetOutput } from "@/features/campaigns/cast/schema"

const sheet = (formula: string, over: object = {}) => {
    const { sheet: block, life } = castSheetOutput.parse({
        sheet: { description: "Um guarda.", type: "humanoid", size: "M", alignment: "N", armorClass: "15", hitPointsFormula: formula, speed: "9 m", challengeRating: "1/8", attributes: { strength: 13, dexterity: 12, constitution: 16, intelligence: 10, wisdom: 11, charisma: 10 }, ...over },
    })
    return { block, life }
}
const found = (formula: string, over?: object) => {
    const { block, life } = sheet(formula, over)
    return sheetIssues(block, life)
}
const LIFE = { kind: "life", field: "hitPointsFormula", label: null, written: 105, computed: 60 } as const
const source = (over: Partial<IssueSource> = {}): IssueSource => ({ issues: [LIFE], warnings: [], written: { hitPointsFormula: "8d8 + 24" }, hp: "average", ...over })
const table = { hpMax: 60, formula: "8d8 + 24" }

describe("contas da ficha", () => {
    it("diz o valor informado e o calculado, e aceita a que fecha", () => {
        expect(found("60 (8d8 + 24)")).toEqual([])
        expect(found("105 (8d8 + 24)")).toEqual([LIFE])
        expect(found("muitos")).toMatchObject([{ kind: "formula" }])
        expect(found("36 (8d8)")).toMatchObject([{ kind: "bonus", written: 0, computed: 24 }])
    })
    it("ataque e bônus são observação, e nunca pedem decisão", () => {
        const { block, life } = sheet("36 (8d8)", { actions: [{ label: "Lança", description: "Corpo a corpo.", attackRoll: 11, hitRoll: "1d6" }] })
        const issues = sheetIssues(block, life)
        expect(issues.map((issue) => issue.kind)).toEqual(["bonus", "attack"])
        expect(openIssues(source({ issues }), [{ hpMax: 36, formula: "8d8" }])).toEqual([])
        expect(optionalNotes(source({ issues }))).toHaveLength(2)
    })
})

describe("o que espera o mestre", () => {
    it("o conflito some quando ele decide, muda o PV ou reescreve a fórmula", () => {
        expect(openIssues(source(), [table])).toEqual([LIFE])
        expect(openIssues(source({ resolved: ["life:105:60"] }), [table])).toEqual([])
        expect(openIssues(source(), [{ ...table, hpMax: 105 }])).toEqual([])
        expect(openIssues(source(), [{ ...table, hpMax: 80 }])).toEqual([])
        expect(openIssues(source(), [{ ...table, formula: "18d8 + 24" }])).toEqual([])
        // Num grupo, basta uma ficha com o conflito.
        expect(openIssues(source(), [{ ...table, hpMax: 80 }, table])).toEqual([LIFE])
        expect(openIssues(source(), [])).toEqual([])
    })
    it("o PV rolado é diferente da média sem que o conflito suma", () => {
        expect(openIssues(source({ hp: "roll" }), [{ ...table, hpMax: 71 }])).toEqual([LIFE])
    })
    it("lê os avisos de antes sem repetir, e o que não reconhece continua como observação", () => {
        const warnings = [issueText(LIFE), "A fórmula de PV não dá para calcular. Confira a vida.", "O PV não pôde ser calculado e começou em 1. Ajuste na ficha.", "O bônus de PV (3) não é o da Constituição (24).", "Um aviso qualquer."]
        const old = source({ issues: undefined, warnings })
        expect(issuesOf(old).map((issue) => issue.kind)).toEqual(["life", "formula", "bonus"])
        expect(openIssues(old, [table])).toEqual([LIFE])
        expect(optionalNotes(old)).toEqual(["O bônus de PV (3) não é o da Constituição (24).", "Um aviso qualquer."])
    })
})

describe("acertar sozinho", () => {
    it("só com duas evidências: o bônus da Constituição faz a média bater com o PV escrito", () => {
        expect(recalculate(sheet("60 (8d8 + 3)").block, 60)).toBe("8d8 + 24")
        expect(recalculate(sheet("105 (8d8 + 24)").block, 105)).toBeNull()
        expect(recalculate(sheet("8d8 + 3").block, null)).toBeNull()
        expect(recalculate(sheet("muitos").block, 60)).toBeNull()
    })
    it("a resposta da IA só vale se fechar em um dos dois números, e só traz a fórmula", () => {
        expect(validFix(LIFE, "14d8 + 42", [105])).toBe(true)
        expect(validFix(LIFE, "20d8 + 60", [150])).toBe(false)
        expect(validFix(LIFE, "muitos", [105])).toBe(false)
        expect(castFixOutput.parse({ hitPointsFormula: "105 (14d8 + 42)", armorClass: "30", name: "Outra" })).toEqual({ hitPointsFormula: "14d8 + 42" })
    })
    it("sem uma fonte que diga qual vale, nem a mesma fórmula nem outra encerram o conflito", () => {
        for (const formula of ["8d8 + 24", "14d8 + 42"]) for (const stated of [[], [60, 105]]) expect(validFix(LIFE, formula, stated)).toBe(false)
        expect(validFix(LIFE, "8d8 + 24", [105])).toBe(false)
        expect(validFix(LIFE, "8d8 + 24", [60])).toBe(true)
        expect([[], [60, 105], [80], [105]].map((stated) => provable(LIFE, stated))).toEqual([false, false, false, true])
        // A fórmula impossível não tem dois valores, mas não pode contrariar o PV escrito.
        expect(validFix({ ...LIFE, kind: "formula", computed: null }, "8d8 + 24", [])).toBe(false)
        expect(validFix({ ...LIFE, kind: "formula", written: null, computed: null }, "8d8 + 24", [])).toBe(true)
    })
    it("a citação precisa dizer o PV, e o PV deste participante", () => {
        const book = (text: string) => statedLife([{ text, master: false }], "Mira")
        const master = (text: string) => statedLife([{ text, master: true }], "Mira")
        expect(book("Mira, a curandeira, tem 105 pontos de vida.")).toEqual([105])
        expect(book("MIRA\nHumanoide Médio, Neutro\nClasse de Armadura 15\nPontos de Vida 105 (14d8 + 42)")).toEqual([105])
        expect(book("Mira: CA 15 PV 105 (14d8 + 42)")).toEqual([105])
        expect(book("Mira tem 105 PV e CA 15.")).toEqual([105])
        expect(book("Mira guarda a cripta. O ogro tem 105 PV.")).toEqual([])
        // Sem verbo, a linha solta depois do número pode dizer que ele é de outro.
        expect(book("Mira\nPV 60\nOgro\nPV 105")).toEqual([])
        expect(book("Mira recupera 105 PV por turno. Mira não tem 60 PV.")).toEqual([])
        expect(book("Mira tem PV 14d8 e mora na sala 105.")).toEqual([])
        expect(master("Ela tem 105 PV.")).toEqual([105])
        expect(master("Mais forte que a de 60 PV.")).toEqual([])
        expect(master("Mais forte.")).toEqual([])
    })
    it("com duas criaturas no trecho, só vale o PV ligado ao nome", () => {
        const of = (text: string, master = false) => statedLife([{ text, master }], "Mira")
        for (const text of [
            "Mira protege o ogro, que tem 60 PV.",
            "Mira e o ogro têm 60 PV.",
            "Mira, o ogro tem 60 PV.",
            "O ogro de Mira tem 60 PV.",
            "O cavalo de\nMira tem 60 PV.",
            "Mira monta uma besta grande, PV 60.",
            "Rainha Mira Negra tem 60 PV.",
            "Mira\nProtege o ogro, que tem 60 PV.",
            "Mira\nOgro\nClasse de Armadura 11\nPontos de Vida 60 (8d8 + 24)",
            // O nome vem antes, mas o dono do número só aparece depois.
            "Mira, 60 PV é a vida do ogro.",
            "Mira, 60 PV.",
            "Mira: 60 PV é a vida do ogro.",
            "Mira: 60 PV, a vida do ogro.",
            "Mira: 60 PV. É a vida do ogro.",
            "Mira: 60 PV (vida do ogro).",
            "Mira: 60 PV e CA 12 do ogro.",
            "Mira com 60 PV do ogro.",
            "Mira tem 60 PV do ogro.",
            "Mira tem 60 PV\ndo ogro.",
            "Mira, tem 60 PV o ogro.",
            // Uma anotação livre, onde quer que esteja, não deixa provar nada.
            "Mira: 60 PV e CA 12 (valores do ogro).",
            "Mira: CA 12 (do ogro), 60 PV.",
            "Mira: iniciativa +1 (do ogro), 60 PV.",
            "Mira: gigante grande (como o ogro), 60 PV.",
            "Mira: 60 PV, CA 12, deslocamento 9 m (tudo do ogro).",
            "Mira: 60 PV. Valores do ogro.",
            "Mira: 60 PV; ogro.",
            "Mira (60 PV) (valores do ogro).",
            "Mira (60 PV) mostra a vida do ogro.",
            "Mira\nPV 60\nCA 12\nvalores do ogro",
            "Mira: 60 PV\n\nValores do ogro.",
            "Mira tem 60 PV e CA 12 (valores do ogro).",
            "Mira tem 60 PV e CA 12 (do ogro).",
            "Mira tem 60 PV. CA 12 (do ogro).",
            "Mira tem CA 12 (do ogro) e 60 PV.",
            "Mira tem 60 PV (valores do ogro).",
            "Mira tem 60 PV, valores do ogro.",
            "Mira tem 60 PV e CA 12. Valores do ogro.",
            "Mira tem 60 PV e são os valores do ogro.",
            "Mira tem 60 PV e são do ogro.",
            "Mira tem 60 PV. Pertencem ao ogro.",
            "Mira tem 60 PV\n\n(valores do ogro)",
            // Nem uma frase inteira depois, ou antes, de qualquer jeito que seja escrita.
            "Mira tem 60 PV. Os 60 são do ogro.",
            "Mira tem 60 PV.\n\nOs 60 são do ogro.",
            "Mira tem 60 PV. Errei: é o ogro.",
            "Mira tem 60 PV. Quem aguenta tanto é o ogro.",
            "Mira tem 60 PV e o ogro também.",
            "Mira: 60 PV. Os 60 são do ogro.",
            "Os 60 são do ogro. Mira tem 60 PV.",
            "Não é verdade: Mira tem 60 PV.",
            "Mira\nPV 60\nFOR 10 (+0)\nOs 60 são do ogro.",
        ]) {
            expect(of(text), text).toEqual([])
            expect(of(text, true), text).toEqual([])
        }
        for (const text of ["Protege o ogro, que tem 60 PV.", "Protege o ogro. Ele tem 60 PV.", "60 PV tem o ogro que ela protege.", "Luta ao lado de um ogro de 60 PV.", "60 PV é a vida do ogro.", "60 PV, a vida do ogro.", "Use 60 PV e CA 12 no ogro.", "60 PV e CA 12 (valores do ogro).", "Ela tem 60 PV e CA 12 (valores do ogro).", "Ela tem 60 PV. Valores do ogro.", "Quero 60 PV. Ogro.", "Ela tem 60 PV. Os 60 são do ogro.", "60 PV. Os 60 são do ogro."]) expect(of(text, true), text).toEqual([])

        // Correta, mas com texto livre em volta: na dúvida, quem decide é o mestre.
        for (const text of ["Mira tem 105 PV e protege o ogro.", "Mais forte. Mira tem 105 PV.", "Mira tem 105 PV. Cuida da ponte."]) for (const master of [true, false]) expect(of(text, master), text).toEqual([])
        expect(of("# Mira\n*Humanoide (elfo) Médio, Leal e Bom*\n**Classe de Armadura** 15 (cota de malha)\n**Pontos de Vida** 105 (14d8 + 42)")).toEqual([105])
        for (const text of ["Quero 105 PV.", "105 PV", "Tem CA 15 e 105 PV máximos.", "Mira tem CA 15 e 105 PV."]) expect(of(text, true), text).toEqual([105])
        for (const text of ["Mira (105 PV).", "Mira: CA 15 (cota de malha, escudo), PV 105 (14d8 + 42), deslocamento 9 m, voo 18 m.", "Mira\nMedium Humanoid (Elf), Neutral Good\nArmor Class 15 (natural armor)\nHit Points 105 (14d8 + 42)\nSpeed 30 ft.\nSTR DEX CON\n10 12 16", "Mira tem 105 PV e CA 15 (escudo).", "Mira: PV 105 (14d8 + 42), CA 15, deslocamento 9 m.", "Ogro\nPV 60\nFOR 10 (+0)\n\nMira\nPV 105 (14d8 + 42)\nFOR 10 (+0)\nMora na torre."]) expect(of(text), text).toEqual([105])
        // O PV do ogro não prova nada: a mesma fórmula não encerra o conflito, e nada é pedido à IA.
        for (const text of ["Mira protege o ogro, que tem 60 PV.", "Mira, 60 PV é a vida do ogro.", "Mira: 60 PV e CA 12 (valores do ogro).", "Mira tem 60 PV. Os 60 são do ogro."]) {
            const stated = of(text, true)
            expect([provable(LIFE, stated), validFix(LIFE, "8d8 + 24", stated)], text).toEqual([false, false])
        }
    })
    it("um campo da própria afirmação com o mesmo número do PV não derruba a prova; fora dela, sim", () => {
        const of = (text: string, master = true) => statedLife([{ text, master }], "Mira")
        for (const text of ["Mira tem 19 PV e CA 19.", "Mira tem CA 19 e 19 PV.", "Ela tem 19 PV e CA 19 (escudo).", "Mira: 19 PV, iniciativa +2, ND 19.", "PV 19 (19)", "Mira: CA 19, iniciativa 19, PV 19."]) expect(of(text), text).toEqual([19])
        expect(of("Mira\nClasse de Armadura 19 (cota de malha)\nPontos de Vida 19 (3d8 + 6)\nFOR 10 (+0)\n\nOgro\nCA 11\nPV 60", false)).toEqual([19])
        for (const text of ["Mira tem 19 PV e CA 19. Os 19 são do ogro.", "Mira\nCA 19\nPV 19\nFOR 10 (+0)\nOs 19 são do ogro.", "Mira\nCA 19\nPV 19\nFOR 10 (+0)\n\nA CA 19 foi copiada para o PV.", "Mira, com CA 19 do ogro, tem 19 PV."]) for (const master of [true, false]) expect(of(text, master), text).toEqual([])
    })
    it("uma fonte que contesta a outra deixa a decisão com o mestre", () => {
        const of = (guidance: string, ...books: string[]) => statedLife([{ text: guidance, master: true }, ...books.map((text) => ({ text, master: false }))], "Mira")
        // Com o campo dito ou não, a errata noutra fonte contesta o número.
        const same = "Mira\nCA 19\nPV 19 (3d8 + 6)\nFOR 10 (+0)"
        expect(of("", same)).toEqual([19])
        for (const book of ["Errata: a CA 19 de Mira foi copiada por engano para o campo de PV.", "Mira: a iniciativa 19 virou PV por engano.", "Mira tem ND 19, e não PV.", "Errata: a CA 19 (+2) de Mira foi copiada por engano para o campo de PV.", "O FOR 19 (+4) de Mira foi copiado para o PV.", "O bônus +19 de Mira virou PV.", "Os 19 m de Mira viraram PV.", "O 1d19 de Mira virou PV.", "O 19,5 de Mira virou PV."]) expect(of("", same, book), book).toEqual([])
        // Os atributos da própria ficha têm dono, com ou sem modificador; o que vem escrito junto deles, não.
        for (const scores of ["FOR 19 (+4) DES 10 (+0)", "FOR DES CON INT SAB CAR\n19 (+4) 10 (+0) 12 (+1) 10 (+0) 10 (+0) 19 (+4)", "STR DEX CON\n10 12 19\nSkills Stealth", "Força 19\nDestreza 10"]) expect(of("", `Mira\nPV 19 (3d8 + 6)\n${scores}`), scores).toEqual([19])
        for (const scores of ["FOR 10 (+0) CAR 19 (+4) foi copiado para o PV.", "FOR DES\n10 12 19", "FOR 10 (+0)\nCA 19 (+2) copiada para o PV."]) expect(of("", `Mira\nPV 19 (3d8 + 6)\n${scores}`), scores).toEqual([])
        // Depois da linha em branco já é outro parágrafo, mesmo com cara de campo.
        const errata = "Errata: o valor acima foi copiado por engano para os PV de Mira."
        for (const text of ["\nFOR 10 (+0)\n\nDestreza 19", "\nFOR 10 (+0)\n \nDestreza 19 (+4)", "\nFOR DES\n10 12\n\nCON 19", "\n\nCA 19\nFOR 10 (+0)", "\n\nFOR 19 (+4)"]) expect(of("", `Mira\nPV 19 (3d8 + 6)${text}\n${errata}`), text).toEqual([])
        expect(of("", `Mira\nPV 19 (3d8 + 6)\n\nFOR 10 (+0)\n\nDestreza 12`)).toEqual([19])
        const printed = "Mira\nPV 60 (8d8 + 24)\nDeslocamento 60 m\nFOR 60 (+0)"
        expect(of("", printed)).toEqual([60])
        // Colada no pedido, com mais do que o PV, a ficha é texto livre dele.
        expect(of("Mira\nPV 60\nFOR 10 (+0)\nTudo do ogro.")).toEqual([])
        expect(of("Ela tem 60 PV.", printed)).toEqual([60])
        for (const guidance of ["Os 60 são do ogro.", "Esses valores são do ogro.", "Mais forte.", "- 60 do ogro"]) expect(of(guidance, printed), guidance).toEqual([])
        expect(of("", printed, "Errata: os 60 são do ogro.")).toEqual([])
        expect(of("Ela tem 105 PV.", printed)).toEqual([105, 60])
    })
    it("PV vindo do livro, do catálogo ou do pedido do mestre não muda sozinho", () => {
        for (const origin of ["material", "catalog", "master"] as const) expect(lifeProtected([{ field: "hitPointsFormula", origin }])).toBe(true)
        expect(lifeProtected([{ field: "hitPointsFormula", origin: "ai" }, { field: "armorClass", origin: "material" }])).toBe(false)
    })
})
