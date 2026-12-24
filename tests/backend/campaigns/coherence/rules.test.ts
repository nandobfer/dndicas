import { describe, expect, it } from "vitest"
import { basisOf, basisStamp } from "@/features/campaigns/coherence/basis"
import { findingOf, findingsAbout, findingsIn, inScope } from "@/features/campaigns/coherence/check"
import { contextOf } from "@/features/campaigns/coherence/context"
import { countFindings, groupFindings } from "@/features/campaigns/coherence/group"
import type { EncounterRead, Reading } from "@/features/campaigns/coherence/types"
import { locatePlace } from "@/features/campaigns/coherence/places"
import type { PlaceKind } from "@/features/campaigns/coherence/types"
import { parsePreparation, PREPARATION_START, preparationQuery } from "@/features/campaigns/world/links"
import { unitsOf } from "@/features/campaigns/coherence/units"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import { EMPTY_PLAN } from "@/features/campaigns/plan/commands"
import { add, all, connect, P, plan } from "../plan/build"
import { base, bond, brief, check, clock, date, E, entry, fact, prize, ref, script, span, way } from "./build"

const prepared = { status: "prepared" as const }
const DAY = 24
const story = (...more: PlanCommand[]) => plan(add("C1", "chapter", null, prepared), add("S1", "session", "C1", prepared), add("cais", "scene", "S1", prepared), add("S2", "session", "C1", prepared), add("vila", "scene", "S2", prepared), add("torre", "scene", "S2", prepared), ...more)
const mira = (over = {}) => entry("Mira", { status: "dead", ...over })

describe("NPC indisponível", () => {
    const cast = (text = "Mira recebe o grupo na taverna.", over = {}) => base(story(), { entries: [mira(over)], blocks: [script("Taverneira", "vila", "npc", { ref: ref("Mira"), play: text })] })

    it("morto com papel em cena futura é contradição que impede, com os dois trechos de prova", () => {
        const [row] = check(cast())
        expect(row).toMatchObject({ kind: "unavailable", nature: "contradiction", severity: "blocks", certainty: "sure", by: "rule", targets: [P("Taverneira")], entryIds: [E("Mira")] })
        expect(row!.evidence.map((item) => [item.kind, item.id, item.text])).toEqual([["entry", E("Mira"), "Situação: Morto."], ["target", P("Taverneira"), "Mira recebe o grupo na taverna."]])
    })

    it("vivo, ou sem situação registrada, não é problema", () => {
        for (const status of ["alive", null]) expect(brief(cast(undefined, { status }))).toEqual([])
    })

    it("fantasma, lembrança ou resgate pode ser intencional", () => {
        expect(brief(cast("O fantasma de Mira pede vingança."))).toEqual(["intentional detail Mira aparece em cena em “Taverneira”"])
        expect(brief(cast("Mira espera na cela, prisioneira do culto.", { status: "missing" }))[0]).toMatch(/^intentional detail/)
        expect(brief(cast("Mira serve cerveja.", { status: "missing" }))[0]).toMatch(/^contradiction attention/)
    })

    it("a leitura da IA pode justificar, mas nunca dá certeza", () => {
        const value = cast("Ela recebe todos com frio no olhar.")
        const reading: Reading = { type: "justifies", unit: "scene:x", entryId: E("Mira"), targetId: P("Taverneira"), quote: "com frio no olhar", why: "Parece uma aparição.", certainty: "likely" }
        expect(check({ ...value, readings: [reading] })[0]).toMatchObject({ nature: "intentional", by: "ai", certainty: "likely" })
    })

    it("o que já foi jogado ou pulado fica de fora; ser só citado também", () => {
        const blocks = [script("Taverneira", "vila", "npc", { ref: ref("Mira"), play: "Recebe o grupo." })]
        expect(brief(base(story(), { entries: [mira()], blocks, table: { done: new Set([P("vila")]) } }))).toEqual([])
        expect(brief(base(story(), { entries: [mira()], blocks, table: { skipped: new Set([P("vila")]) } }))).toEqual([])
        expect(brief(base(story(), { entries: [mira()], blocks: [script("Conversa", "vila", "development", { text: "O povo fala de Mira." })] }))).toEqual([])
    })
})

describe("pista inacessível", () => {
    const clue = (ways: ReturnType<typeof way>[], more: object = {}) => base(story(), { entries: [mira(), entry("Tobias")], blocks: [script("O selo", "vila", "clue", { important: true, truth: "O selo é falso.", ways })], ...more })

    it("sem nenhuma forma que funcione, impede e aponta para quem morreu", () => {
        const [row, ...rest] = check(clue([way("Mira conta tudo", "Mira")]))
        expect(rest).toEqual([])
        expect(row).toMatchObject({ kind: "clue", nature: "contradiction", severity: "blocks", root: `status:${E("Mira")}`, targets: [P("O selo")] })
    })

    it("outra fonte de pé rebaixa para um detalhe na fonte perdida", () => {
        const value = clue([way("Mira conta tudo", "Mira"), way("Tobias desconfia", "Tobias")])
        expect(brief(value, "clue")).toEqual([])
        expect(check(value)[0]).toMatchObject({ kind: "unavailable", severity: "detail" })
    })

    it("a forma que já conta com a morte da fonte continua valendo", () => {
        for (const text of ["O fantasma de Mira conta tudo", "Um diário no túmulo de Mira"]) {
            const value = clue([way(text, "Mira")])
            expect(brief(value, "clue")).toEqual([])
            expect(check(value)).toEqual([expect.objectContaining({ kind: "unavailable", nature: "intentional", severity: "detail" })])
        }
        // Falar da morte não faz ninguém voltar para contar.
        expect(brief(clue([way("Mira conta quem planejou o assassinato", "Mira")]), "clue")).toHaveLength(1)
        const reading: Reading = { type: "justifies", unit: "scene:x", entryId: E("Mira"), targetId: P("O selo"), quote: "com a voz que vem do poço", why: "Parece uma aparição.", certainty: "likely" }
        expect(brief(clue([way("Mira conta com a voz que vem do poço", "Mira")], { readings: [reading] }), "clue")).toEqual([])
        expect(brief(clue([way("Mira conta na taverna", "Mira")], { readings: [reading] }), "clue")).toHaveLength(1)
    })

    describe("o meio precisa levar à própria fonte", () => {
        const lost = (text: string, status = "dead") => brief(clue([way(text, "Mira")], { entries: [mira({ status, aliases: [{ name: "Raposa", secret: false }] }), entry("Tobias")] }), "clue").length === 1

        it.each([
            "O fantasma de Mira revela o segredo.",
            "O espírito da taverneira Mira sussurra o nome.",
            "O fantasma atormentado de Mira conta tudo.",
            "O fantasma da Raposa conta tudo.",
            "Mira aparece como um fantasma e conta tudo.",
            "Mira volta em sonhos e mostra o lugar.",
            "No corpo de Mira há uma carta.",
            "O grupo pode falar com os mortos e perguntar a Mira.",
            "O fantasma da guarda está na torre. O fantasma de Mira conta tudo.",
            "O fantasma de Mira conta tudo se o grupo não a atacar.",
            "O fantasma de Mira assombra a torre e revela o segredo a quem o acalma.",
            "À noite, o fantasma de Mira aparece no cais para contar o segredo.",
            "O fantasma de Mira que assombra a torre conta tudo.",
            "O fantasma de Mira, preso na torre, pode revelar o nome.",
            "O fantasma de Mira aparece na torre. Ele conta o segredo.",
            "O grupo pode conversar com o fantasma de Mira.",
            "O grupo invoca o fantasma de Mira. Mira conta tudo.",
            "O segredo é revelado pelo fantasma de Mira.",
            "O corpo de Mira guarda uma carta.",
            "O grupo pode falar com os mortos no corpo de Mira.",
            "A alma de Mira vaga na torre. Ela conta o segredo.",
            "Um diário no túmulo de Mira",
            "O grupo examina o corpo de Mira.",
            "As memórias de Mira revelam o lugar.",
            "Em sonhos, Mira mostra o lugar.",
            "O culto ressuscita Mira, e ela conta tudo.",
            "É o fantasma de Mira quem revela o esconderijo.",
            "É o fantasma de Mira que revela o esconderijo.",
            "É o fantasma de Mira, e não Tobias, quem revela o esconderijo.",
            "O fantasma de Mira é quem revela o esconderijo.",
            "Quem revela o esconderijo é o fantasma de Mira.",
            "O grupo descobre o esconderijo pelo fantasma de Mira.",
            "É o próprio fantasma de Mira quem, à noite, revela o esconderijo.",
            "O fantasma de Mira assombra a torre. É ele quem revela o esconderijo.",
            "O fantasma de Mira aparece na torre, acena para o grupo e conta o segredo.",
            "O fantasma de Mira aparece para Ana e Tobias e conta tudo.",
            "O corpo de Mira, na cripta, guarda uma carta.",
            "O fantasma de Mira assombra a torre, bate três vezes na porta e revela o esconderijo.",
            "O fantasma de Mira entra na sala, senta-se à mesa e conta tudo.",
            "O fantasma de Mira apareceu na torre, bateu na porta e revelou o esconderijo.",
            "O fantasma de Mira surge na torre, agarra o braço de Tobias e conta tudo.",
            "O fantasma de Mira que assombra Valen conta tudo.",
            "O fantasma de Mira assombra a Torre Negra. Ele conta o segredo.",
            "O fantasma de Mira aparece em Valen. É ele quem revela o esconderijo.",
            "O fantasma de Mira aparece e o chão treme. Ele conta o segredo.",
            "O fantasma de Mira protege o relicário e a espada antiga. Ele revela o esconderijo.",
            "O fantasma de Mira protege o relicário e a espada antiga e revela o esconderijo.",
            "O fantasma de Mira protege a espada e o livro verde. Ele revela o esconderijo.",
            "O fantasma de Mira protege o altar e a armadilha antiga. Ele revela o esconderijo.",
            "A alma de Mira protege o altar e a armadilha antiga. Ela revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua de pedra escura e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua grega e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua tranquila e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua grega antiga e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a antiga estátua grega de mármore e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua muito antiga e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua limpa e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua limpa antiga e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a carta secreta de Tobias e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e o livro de capa preta e revela o esconderijo.",
            "O fantasma de Mira protege a espada e o livro laranja e revela o esconderijo.",
            "O fantasma de Mira protege a espada e o livro turquesa e revela o esconderijo.",
            "O fantasma de Mira protege a espada e o livro cor de laranja e revela o esconderijo.",
            "O fantasma de Mira protege a espada e o livro azul-marinho e revela o esconderijo.",
            "O fantasma de Mira protege a espada e o cálice asteca e revela o esconderijo.",
            "O fantasma de Mira protege a espada e a estátua do jardim antiga e revela o esconderijo.",
            "A alma de Mira vigia o altar e a estátua grega. Ela revela o esconderijo.",
            "O fantasma de Mira aparece na taverna da Berta. Ele conta o segredo.",
            "O fantasma de Mira surge na torre, chama você e conta tudo.",
            "O fantasma de Mira assombra a torre, mas Tobias recebe o grupo na taverna. O fantasma conta o segredo.",
            `O fantasma de Mira conta tudo. ${"A torre range e balança ao vento ".repeat(20)}.`,
        ])("vale: %s", (text) => expect(lost(text)).toBe(false))

        it.each([
            "O fantasma do guarda assombra a torre. Mira conta o segredo pessoalmente quando o grupo chegar.",
            "O fantasma do guarda assombra a torre e Mira conta o segredo.",
            "Mira conta que viu um fantasma na torre.",
            "Mira conta como um fantasma matou o guarda.",
            "O fantasma de Tobias conta o que Mira sabia.",
            "O fantasma de Mira não revela nada.",
            "O fantasma de Mira nunca fala.",
            "O fantasma de Mira aparece. Ele não diz nada.",
            "Não existe fantasma de Mira.",
            // O fantasma ou o corpo dela só ambienta: quem conta é ela, ou outra pessoa.
            "O fantasma de Mira assombra a torre. Mira recebe o grupo na taverna e conta o segredo.",
            "O fantasma de Mira assombra a torre.",
            "O fantasma de Mira assombra a torre. Ela recebe o grupo na taverna e conta o segredo.",
            "O fantasma de Mira assombra a torre e Mira conta o segredo na taverna.",
            "O fantasma de Mira assombra a torre, e o guarda conta o segredo.",
            "O fantasma de Mira assombra a torre, contam os aldeões.",
            "O fantasma de Mira assombra a torre, diz o guarda.",
            "Tobias viu o fantasma de Mira e conta tudo.",
            "Mira conta o segredo na taverna. O fantasma de Mira assombra a torre.",
            "O fantasma de Mira diz o nome. Mira recebe o grupo na taverna e conta o segredo.",
            "Mira aparece como um fantasma na torre. Tobias recebe o grupo.",
            "O túmulo de Mira fica no cemitério. Mira conta o segredo.",
            "O grupo reza no túmulo de Mira.",
            "O fantasma de Mira assombra a torre e Tobias recebe o grupo na taverna e conta uma piada.",
            "O fantasma de Mira assombra a torre e Tobias recebe o grupo na taverna e conta o segredo.",
            "O fantasma de Mira assombra a torre, Tobias recebe o grupo e conta o segredo.",
            "O fantasma de Mira assombra a torre onde Tobias recebe o grupo e conta o segredo.",
            "O fantasma de Mira assombra a torre: Tobias recebe o grupo e conta tudo.",
            "O fantasma de Mira conta uma piada.",
            "É Tobias quem revela o esconderijo. O fantasma de Mira assombra a torre.",
            "É Tobias, e não o fantasma de Mira, quem revela o esconderijo.",
            "O fantasma de Mira assombra a torre, e é Tobias quem revela o esconderijo.",
            "Não é o fantasma de Mira quem revela o esconderijo.",
            "O fantasma de Mira assombra a torre. É ela quem conta o segredo na taverna.",
            "É o fantasma de Mira que Tobias conta ter visto.",
            "O fantasma de Mira assombra a torre, mas Tobias recebe o grupo na taverna. É ele quem revela o esconderijo.",
            "O fantasma de Mira assombra a torre, mas Tobias recebe o grupo na taverna. Ele conta o segredo.",
            "O fantasma de Mira assombra a torre, mas o guarda recebe o grupo na taverna. É ele quem revela o esconderijo.",
            "O fantasma de Mira aparece para Tobias. É ele quem revela o esconderijo.",
            "O fantasma de Mira assombra a torre, mas Luca recebe o grupo na taverna. É ele quem revela o esconderijo.",
            "O fantasma de Mira assombra a torre, mas o druida abre a porta. É ele quem revela o esconderijo.",
            "O fantasma de Mira protege a espada antiga, mas o poeta fala com o grupo. Ele revela o esconderijo.",
            "A alma de Mira protege o altar, mas a forasteira abre a porta. Ela revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua desperta e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua de pedra desperta e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua grega desperta e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a antiga estátua explica e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a estátua da praça desperta e revela o esconderijo.",
            "O fantasma de Mira vigia o altar, mas a estátua limpa cinzas e revela o esconderijo.",
            "O fantasma de Mira vigia o altar, mas a estátua limpa rapidamente a poeira e revela o esconderijo.",
            "O fantasma de Mira vigia o altar, mas a estátua solta poeira e revela o esconderijo.",
            "O fantasma de Mira vigia o altar e a antiga estátua desativa armadilhas e revela o esconderijo.",
            "O fantasma de Mira vigia o altar, mas a estátua seca de repente e revela o esconderijo.",
            "O fantasma de Mira vigia o altar, mas o espelho limpa e revela o esconderijo.",
            "O fantasma de Mira protege a espada, mas o espelho laranja limpa e revela o esconderijo.",
            "O fantasma de Mira protege a espada, mas a estátua limpa prata e revela o esconderijo.",
            "A alma de Mira vigia o altar, mas a estátua limpa cinzas. Ela revela o esconderijo.",
            "A alma de Mira vigia o altar, mas a acólita limpa cinzas. Ela revela o esconderijo.",
            "A alma de Mira vigia o altar e a estátua desperta. Ela revela o esconderijo.",
            "A alma de Mira paira na torre, mas a acólita reza. Ela revela o esconderijo.",
            "O fantasma de Mira paira na torre, mas o acólito reza. Ele revela o esconderijo.",
            "O fantasma de Mira aparece para Luca. Ele conta o segredo.",
            "Luca viu o fantasma de Mira. É ele quem revela o esconderijo.",
            "O fantasma de Mira assombra a torre, você abre a porta e revela o esconderijo aos outros aventureiros.",
            "O fantasma de Mira assombra a torre e você abre a porta e revela o esconderijo.",
            "O fantasma de Mira assombra a torre, então você abre a porta e revela o esconderijo.",
            "Tobias viu o fantasma de Mira. É ele quem revela o esconderijo.",
            "Mira volta como fantasma, mas Tobias recebe o grupo. Ele conta tudo.",
            "O fantasma de Mira assombra a torre, Tobias bate três vezes na porta e revela o esconderijo.",
            "O fantasma de Mira assombra a torre, bate na porta e Tobias abre e revela o esconderijo.",
            "O fantasma de Mira assombra a torre, padre Tobias recebe o grupo e revela o esconderijo.",
            "O fantasma de Mira assombra a torre, chega Tobias e conta tudo.",
            "Mira volta como fantasma e Tobias recebe o grupo e conta tudo.",
            "O corpo de Mira está na praça e Tobias guarda uma carta.",
            "Tobias recebe o grupo no túmulo de Mira e conta o segredo.",
            "O grupo encontra uma carta no corpo de Mira. Mira conta o segredo na taverna.",
        ])("não vale: %s", (text) => expect(lost(text)).toBe(true))

        it("quem sumiu vale quando o texto conta com o resgate dele", () => {
            expect(lost("Mira, prisioneira do culto, conta tudo.", "missing")).toBe(false)
            expect(lost("Depois de encontrar Mira, ela conta tudo.", "missing")).toBe(false)
            expect(lost("Mira conta onde está o prisioneiro.", "missing")).toBe(true)
            expect(lost("O fantasma de Mira conta tudo.", "missing")).toBe(true)
        })
    })

    it("explicar uma forma não conserta outra que depende da mesma pessoa", () => {
        const [row] = check(clue([way("O fantasma de Mira aparece e conta tudo", "Mira"), way("Mira conta na taverna", "Mira")]))
        expect(row).toMatchObject({ kind: "unavailable", nature: "contradiction" })
        expect(row!.evidence.at(-1)!.text).toBe("Mira conta na taverna")
    })

    it("fonte excluída, cena pulada e cena fora do plano também fecham a forma", () => {
        for (const ways of [[way("Um registro antigo", "Excluída")], [way("Na torre", null, "torre")], [way("No sótão", null, "cena que saiu")]]) expect(brief(clue(ways, { table: { skipped: new Set([P("torre")]) } }), "clue")).toHaveLength(1)
    })

    it("pista importante sem forma escrita é falta de dado, não erro", () => {
        // Os ajustes trocam o que existe, mas não criam uma forma nova.
        expect(check(clue([]))[0]).toMatchObject({ nature: "missing", byHand: true })
    })
})

describe("posse e recompensa duplicada", () => {
    const sword = entry("Lua", { kind: "item" })
    const two = (content = story()) => base(content, { entries: [sword], blocks: [script("Baú", "vila", "reward", { items: [prize("Lua")] }), script("Cofre", "torre", "reward", { items: [prize("Lua")] })] })

    it("o mesmo registro em duas recompensas é contradição; em caminhos alternativos, pode ser intencional", () => {
        expect(brief(two())).toEqual(["contradiction attention “Lua” é prometido mais de uma vez"])
        expect(brief(two(story(connect("cais", "vila", "Pela estrada"), connect("cais", "torre", "Pelo rio"))))).toEqual(["intentional detail “Lua” é prometido mais de uma vez"])
    })

    it("item de catálogo pode se repetir", () => {
        const potion = { ...prize("Poção"), ref: { type: "catalog", id: "potion" } as never, count: 3 }
        expect(brief(base(story(), { blocks: [script("Baú", "vila", "reward", { items: [potion] }), script("Cofre", "torre", "reward", { items: [potion] })] }))).toEqual([])
    })

    it("já entregue e ainda prometido", () => {
        const value = base(story(), { entries: [sword], blocks: [script("Baú", "vila", "reward", { items: [prize("Lua")] })], deliveries: [{ blockId: P("outro"), entryId: E("Lua"), title: "Dragão", holders: [{ characterId: "c1", name: "Ana" }] }] })
        expect(check(value)[0]).toMatchObject({ nature: "contradiction", targets: [P("Baú")], text: expect.stringContaining("Ana") })
    })

    it("com outro dono no diário, falta contar como sai dele; se o dono está na cena, não há problema", () => {
        const owned = entry("Lua", { kind: "item", holder: E("Tobias") })
        const value = (text: string) => base(story(), { entries: [owned, entry("Tobias")], blocks: [script("Baú", "vila", "reward", { items: [prize("Lua")], text })] })
        expect(brief(value("No fundo do baú."))).toEqual(["missing detail Falta dizer como “Lua” sai de Tobias"])
        expect(brief(value("Tobias entrega a espada."))).toEqual([])
    })
})

describe("distância e tempo", () => {
    it("data vencida, data fora de ordem e prazo de relógio", () => {
        const content = story(add("fim", "scene", "S2", { ...prepared, requires: [all("vila")] }))
        expect(brief(base(content, { story: { spans: [span(1, 5 * DAY)], dates: [date("vila", 2 * DAY)] } }))).toEqual(["contradiction attention A data de “vila” já passou"])
        expect(brief(base(content, { story: { dates: [date("vila", 9 * DAY), date("fim", 3 * DAY)] } }))).toEqual(["contradiction attention “fim” está marcada para antes de “vila”"])
        expect(brief(base(content, { story: { spans: [span(1, 5 * DAY)], clocks: [clock("Ritual", { deadline: 3 * DAY })] } }))).toEqual(["contradiction attention O prazo de “Ritual” venceu"])
    })

    it("tempo sem duração ou data aproximada torna a fonte duvidosa", () => {
        for (const value of [{ spans: [span(1, 5 * DAY), span(2, null)], dates: [date("vila", 2 * DAY)] }, { spans: [span(1, 5 * DAY)], dates: [date("vila", 2 * DAY, { certainty: "approximate" as const })] }]) expect(brief(base(story(), { story: value }))[0]).toMatch(/^doubtful/)
    })

    const places = plan(add("C1", "chapter", null, prepared), add("S2", "session", "C1", prepared), add("vila", "scene", "S2", { ...prepared, involved: [E("Vila")] }), add("torre", "scene", "S2", { ...prepared, involved: [E("Torre")] }))
    const trip = (hours: number | null, gap: number) =>
        base(places, { entries: [entry("Vila", { kind: "location" }), entry("Torre", { kind: "location" })], journeys: [{ id: "rota", name: "Estrada", stops: [{ entryId: E("Vila"), title: "Vila" }, { entryId: E("Torre"), title: "Torre" }] }], story: { spans: hours === null ? [] : [span(1, hours, { routeId: "rota" })], dates: [date("vila", 100 * DAY), date("torre", 100 * DAY + gap)] } })

    it("a viagem só é impossível quando há duração registrada para o trajeto", () => {
        expect(brief(trip(3 * DAY, DAY))).toEqual(["contradiction attention Não dá tempo de ir de Vila a Torre"])
        expect(brief(trip(3 * DAY, 4 * DAY))).toEqual([])
        expect(brief(trip(null, DAY))).toEqual(["missing detail Não se sabe quanto dura a viagem de Vila a Torre"])
    })

    const branches = (...more: PlanCommand[]) => plan(add("C1", "chapter", null, prepared), add("S2", "session", "C1", prepared), ...["porto", "vila", "torre"].map((name) => add(name, "scene", "S2", { ...prepared, involved: [E(name)] })), ...more)
    const routes = (content: ReturnType<typeof branches>) =>
        base(content, {
            entries: ["porto", "vila", "torre"].map((name) => entry(name, { kind: "location" })),
            journeys: [["porto", "torre"], ["vila", "torre"], ["porto", "vila"]].map(([a, b]) => ({ id: `${a}-${b}`, name: `${a}-${b}`, stops: [a!, b!].map((name) => ({ entryId: E(name), title: name })) })),
            story: { spans: ["porto-torre", "vila-torre"].map((routeId, i) => span(i, 3 * DAY, { routeId })).concat(span(3, 1, { routeId: "porto-vila" })), dates: [date("porto", 100 * DAY), date("vila", 100 * DAY + 2), date("torre", 100 * DAY + 4)] },
        })
    it("cenas de caminhos alternativos não são o mesmo itinerário, e a viagem é medida desde a última cena em comum", () => {
        expect(brief(routes(branches()))).toEqual(["contradiction attention Não dá tempo de ir de vila a torre"])
        expect(brief(routes(branches(connect("porto", "vila", "Pela estrada"), connect("porto", "torre", "Pelo rio"))))).toEqual(["contradiction attention Não dá tempo de ir de porto a torre"])
    })
})

describe("missão ou marco inviável", () => {
    const quest = (over = {}) => entry("Salvar a vila", { kind: "quest", status: "active", scope: "main", ...over })

    it("cena que exige outra que foi pulada", () => {
        const content = story(add("fim", "scene", "S2", { ...prepared, requires: [all("torre")] }))
        expect(check(base(content, { table: { skipped: new Set([P("torre")]) } }))).toEqual([expect.objectContaining({ kind: "quest", nature: "contradiction", title: expect.stringContaining("fim"), targets: [P("fim")] })])
    })

    it("dependência em círculo termina e é apontada uma vez por item", () => {
        const loop = plan(add("C1", "chapter", null, prepared), add("S2", "session", "C1", prepared), add("a", "scene", "S2", prepared), add("b", "scene", "S2", prepared))
        const nodes = loop.nodes.map((node) => (node.id === P("a") ? { ...node, requires: [all("b")] } : node.id === P("b") ? { ...node, requires: [all("a")] } : node))
        const rows = check(base({ ...loop, nodes }), "quest")
        expect(rows).toHaveLength(2)
        expect(new Set(rows.map((row) => row.root))).toEqual(new Set(["loop"]))
    })

    it("tudo o que faltava da missão não vai mais acontecer", () => {
        const content = story(add("fim", "scene", "S2", { ...prepared, involved: [E("Salvar a vila")] }))
        expect(brief(base(content, { entries: [quest()], table: { skipped: new Set([P("fim")]) } }))).toEqual(["contradiction blocks A missão “Salvar a vila” ficou sem saída"])
        expect(brief(base(content, { entries: [quest({ status: "failed" })], table: { skipped: new Set([P("fim")]) } }))).toEqual([])
    })

    it("etapa que depende de quem morreu; etapa feita não conta; só um vínculo é falta de dado", () => {
        const value = (done: boolean) => base(story(), { entries: [mira(), quest({ steps: [{ text: "Falar com Mira", done }], relations: [bond("Mira")] })] })
        expect(brief(value(false))).toEqual(["contradiction attention A missão “Salvar a vila” conta com Mira"])
        expect(brief(value(true))[0]).toMatch(/^missing detail/)
        expect(brief(base(story(), { entries: [mira(), quest({ steps: [{ text: "Vingar o assassinato de Mira", done: false }] })] }))[0]).toMatch(/^intentional/)
    })
})

describe("encontro inadequado", () => {
    const value = (over: Partial<EncounterRead>) => base(story(), { blocks: [script("Emboscada", "vila", "encounter", { type: "combat" })], encounters: [{ blockId: P("Emboscada"), declared: true, target: "low", rating: "low", partial: false, gaps: [], started: false, ...over }] })

    it("compara com a dificuldade desejada e não acusa o que não dá para medir", () => {
        expect(brief(value({}))).toEqual([])
        expect(brief(value({ rating: "high" }))[0]).toMatch(/^contradiction attention “Emboscada” está mais difícil/)
        expect(brief(value({ rating: "moderate" }))[0]).toMatch(/^contradiction detail/)
        expect(brief(value({ rating: null, gaps: ["o nível do grupo"] }))[0]).toMatch(/^missing detail/)
        expect(brief(value({ rating: "moderate", declared: false }))).toEqual([])
        expect(brief(value({ rating: "above", declared: false }))[0]).toMatch(/^doubtful/)
        expect(brief(value({ rating: "above", started: true }))).toEqual([])
    })
})

describe("segredo exposto", () => {
    const varn = entry("Varn", { aliases: [{ name: "A Coruja", secret: true }, { name: "Duque", secret: false }] })
    const aloud = (text: string, more: object = {}) => base(story(), { entries: [varn], blocks: [script("Leitura", "vila", "aloud", { text })], ...more })

    it("apelido secreto na leitura em voz alta; o apelido público e o texto do mestre podem", () => {
        expect(brief(aloud("A Coruja observa da janela."))).toEqual(["contradiction attention “A Coruja” é um apelido secreto e aparece no que os jogadores recebem"])
        expect(brief(aloud("O Duque observa da janela."))).toEqual([])
        expect(brief(base(story(), { entries: [varn], blocks: [script("Bastidor", "vila", "development", { text: "A Coruja observa." })] }))).toEqual([])
    })

    it("o que o grupo inteiro já recebeu deixou de ser segredo", () => {
        expect(brief(aloud("A Coruja observa.", { knowledge: [fact("k1", "Varn", { reveals: { alias: "A Coruja" }, released: true, party: true })] }))).toEqual([])
    })

    it("link para um registro “Só mestre”: segredo é contradição, apresentação pode ser intencional", () => {
        const text = `Ninguém fala do [pacto](#diario:${E("Pacto")}).`
        const at = (kind: "secret" | "location") => brief(base(story(), { entries: [entry("Pacto", { kind, masterOnly: true })], blocks: [script("Leitura", "vila", "aloud", { text })] }))
        expect(at("secret")[0]).toMatch(/^contradiction/)
        expect(at("location")[0]).toMatch(/^intentional/)
    })
})

describe("conhecimento e comportamento", () => {
    const reading: Reading = { type: "knowledge", unit: "npc:x", entryId: E("Tobias"), knowledgeId: "k1", targetId: P("Guarda"), quote: "nunca viu o culto", why: "Ele sabe do culto.", certainty: "likely" }
    const value = (stance: "knows" | "believes", readings = [reading]) => base(story(), { entries: [entry("Tobias"), entry("Culto", { kind: "faction" })], knowledge: [fact("k1", "Culto", { text: "O culto age no cais.", npcs: [{ entryId: E("Tobias"), stance, note: "" }] })], blocks: [script("Guarda", "vila", "npc", { ref: ref("Tobias"), play: "Diz que nunca viu o culto." })], readings })

    it("quem sabe se contradiz; quem só acredita é fonte duvidosa; sem leitura da IA, nada é acusado", () => {
        expect(check(value("knows"))[0]).toMatchObject({ kind: "knowledge", nature: "contradiction", by: "ai", certainty: "likely" })
        expect(check(value("believes"))[0]).toMatchObject({ nature: "doubtful" })
        expect(check(value("knows", []))).toEqual([])
    })
})

describe("grupos, contagem e assinatura", () => {
    const scenes = () => base(story(), { entries: [mira()], blocks: ["vila", "torre"].map((scene) => script(`Mira em ${scene}`, scene, "npc", { ref: ref("Mira"), play: "Recebe todos." })) })

    it("uma pessoa morta em vários lugares é uma causa só", () => {
        const groups = groupFindings(check(scenes()))
        expect(groups).toHaveLength(1)
        expect(groups[0]).toMatchObject({ title: "Mira morreu, segundo o diário", severity: "blocks" })
        expect(groups[0]!.findings).toHaveLength(2)
    })

    it("o que falta conferir não entra na conta dos problemas", () => {
        expect(countFindings([{ severity: "detail", nature: "missing" }, { severity: "blocks", nature: "contradiction" }])).toEqual({ blocks: 1, attention: 0, detail: 0, missing: 1 })
    })

    it("a assinatura é estável e muda com a evidência", () => {
        const [a, b] = [check(scenes()), check(scenes())]
        expect(a.map((row) => row.stamp)).toEqual(b.map((row) => row.stamp))
        const other = check(base(story(), { entries: [mira({ status: "missing" })], blocks: scenes().board.blocks as never }))
        expect(other.map((row) => row.key)).toEqual(a.map((row) => row.key))
        expect(other[0]!.stamp).not.toBe(a[0]!.stamp)
    })

    it("campanha vazia não tem achados", () => {
        expect(check(base(EMPTY_PLAN))).toEqual([])
    })
})

describe("o que a IA leria", () => {
    const value = (text: string) => base(story(), { entries: [mira()], blocks: [script("Taverneira", "vila", "npc", { ref: ref("Mira"), play: text }), script("Eco", "torre", "npc", { ref: ref("Mira"), play: "Canta." })] })
    const stamps = (text: string) => Object.fromEntries(unitsOf(contextOf(value(text))).map((unit) => [unit.id, unit.stamp]))

    it("mudar uma cena só invalida a leitura dela", () => {
        const [a, b] = [stamps("Recebe o grupo."), stamps("Serve cerveja.")]
        expect(Object.keys(a).sort()).toEqual([`scene:${P("vila")}`, `scene:${P("torre")}`].sort())
        expect(a[`scene:${P("vila")}`]).not.toBe(b[`scene:${P("vila")}`])
        expect(a[`scene:${P("torre")}`]).toBe(b[`scene:${P("torre")}`])
    })

    it("sem ausentes, segredos nem conhecimento, não há o que pagar", () => {
        expect(unitsOf(contextOf(base(story(), { entries: [entry("Tobias")], blocks: [script("Guarda", "vila", "npc", { ref: ref("Tobias"), play: "Vigia." })] })))).toEqual([])
    })
})

describe("verificar só um ponto", () => {
    const value = () => {
        const content = story(add("fim", "scene", "S2", { ...prepared, requires: [all("vila")] }))
        return base(content, {
            entries: [mira(), entry("Tobias", { status: "missing" }), entry("Lua", { kind: "item", masterOnly: true }), entry("Achar o selo", { kind: "quest", status: "active", relations: [bond("Mira", "depende de")] })],
            blocks: [
                script("O selo", "vila", "clue", { important: true, truth: "É falso.", ways: [way("Mira conta tudo", "Mira")] }),
                script("Outra", "torre", "clue", { important: true, truth: "x", ways: [way("Tobias conta", "Tobias")] }),
                script("Taverneira", "vila", "npc", { ref: ref("Mira"), play: "Recebe o grupo." }),
                script("Baú", "vila", "reward", { items: [prize("Lua")] }),
                script("Cofre", "torre", "reward", { items: [prize("Lua")] }),
            ],
            story: { spans: [span(1, 5 * DAY)], dates: [date("vila", 2 * DAY), date("fim", DAY)], clocks: [clock("Ritual", { deadline: 3 * DAY })] },
            table: { skipped: new Set([P("cais")]) },
        })
    }

    it("dá o mesmo que a verificação inteira, para cada achado", () => {
        const context = contextOf(value())
        const whole = findingsIn(context)
        expect(new Set(whole.map((row) => row.kind)).size).toBeGreaterThan(4)
        const sorted = (rows: typeof whole) => [...rows].sort((a, b) => a.key.localeCompare(b.key))
        for (const row of whole) {
            expect(findingOf(context, row.key)).toEqual(row)
            expect(sorted(findingsAbout(context, [row]))).toEqual(sorted(whole.filter((other) => inScope([row], other))))
        }
        expect(findingOf(context, "nada:x")).toBeUndefined()
    })
})

describe("abrir um trecho", () => {
    it("um item do plano fecha o que ocuparia a mesma tela", () => {
        const place = locatePlace(base(story()), { kind: "node", id: P("vila") })!
        const busy = { ...PREPARATION_START, area: "coerencia" as const, prep: P("C1"), tab: "sessoes" as const, adjust: "sim", compare: true }
        expect({ ...busy, ...place }).toMatchObject({ area: "linha-do-tempo", item: P("vila"), prep: null, tab: null, proposal: null, adjust: null, compare: false, divergence: null })
    })

    it("leva o ponto exato, e ele sobrevive à URL", () => {
        const value = base(story(), { entries: [mira()], knowledge: [fact("a".repeat(24), "Mira")], blocks: [script("Selo", "vila", "clue"), script("Briga", "vila", "encounter")] })
        const at = (kind: PlaceKind, id: string) => locatePlace(value, { kind, id })!
        const cases: [PlaceKind, string, object][] = [
            ["target", P("Selo"), { area: "sessoes", script: P("S2"), mark: `target:${P("Selo")}` }],
            ["target", P("Briga"), { encounter: P("Briga"), mark: null }],
            ["clock", P("ritual"), { arcs: "relogios", mark: `clock:${P("ritual")}` }],
            ["date", P("data"), { arcs: "calendario", mark: `date:${P("data")}` }],
            ["span", "now", { arcs: "calendario", mark: "span:now" }],
            ["journey", P("rota"), { area: "atlas", mark: `journey:${P("rota")}` }],
            ["knowledge", "a".repeat(24), { area: "mundo", record: E("Mira"), mark: `knowledge:${"a".repeat(24)}` }],
        ]
        for (const [kind, id, expected] of cases) {
            const place = at(kind, id)
            expect(place).toMatchObject(expected)
            expect(parsePreparation(new URLSearchParams(preparationQuery({ ...PREPARATION_START, ...place })))).toMatchObject(expected)
        }
        expect(parsePreparation(new URLSearchParams("marca=clock:<x>")).mark).toBeNull()
    })
})

describe("a base de um pedido de ajuste", () => {
    it("ignora o texto dos próprios itens e muda com o diário", () => {
        const value = base(story(), { entries: [mira()] })
        const basis = basisOf([{ kind: "target", id: P("vila") }, { kind: "node", id: P("vila") }, { kind: "entry", id: E("Mira") }, { kind: "entry", id: E("Mira") }], [P("vila")])
        expect(basis).toEqual([{ kind: "entry", id: E("Mira") }])
        expect(basisStamp(base(story(), { entries: [mira({ body: "Outro texto." })] }), basis)).toBe(basisStamp(value, basis))
        expect(basisStamp(base(story(), { entries: [mira({ status: "alive" })] }), basis)).not.toBe(basisStamp(value, basis))
    })
})
