import { DATA_ONLY, fenced, join, JSON_ONLY, line } from "../structure/prompts"

/** Pedidos da análise de divergências (DND-133). Fatos e plano entram como dados delimitados; a IA só cita códigos que recebeu. */
export interface FactLine {
    code: string
    night: string
    title: string
    text: string
}
export interface UnitLine {
    code: string
    kind: string
    place: string
    title: string
    text: string
}
const factLines = (rows: readonly FactLine[]) => fenced("fatos", rows.map((row) => `${row.code} | ${line(row.night)} | ${line(row.title)} | ${line(row.text) || "—"}`).join("\n"))
const unitLines = (rows: readonly UnitLine[]) => fenced("plano", rows.map((row) => `${row.code} | ${row.kind} | ${line(row.place) || "—"} | ${line(row.title)} | ${line(row.text) || "—"}`).join("\n"))

const RULES = `Regras:
- Os fatos são o que o mestre confirmou que aconteceu. O plano é só intenção: nunca trate um item dele como acontecido.
- Não invente fatos nem itens. Se não houver relação clara, deixe de fora.
- why: uma ou duas frases, dizendo o que no fato e o que no item sustentam a ligação.
- confidence: "likely" quando os dois textos falam claramente da mesma coisa; "possible" quando é uma suspeita que o mestre deve conferir.
- Você só explica. Não proponha mudanças no plano nem o que o mestre deveria fazer.`

export const matchInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Alguns acontecimentos de uma campanha de RPG de mesa não estavam ligados a nenhum item do plano do mestre. Diga quais deles são, na verdade, um item do plano que aconteceu de outro jeito ou em outra hora, e quais ocuparam o lugar de um item.
${JSON_ONLY} Formato:
{"links":[{"fact":"F1","item":"P1","way":"is","confidence":"possible","why":""}]}
- way: "is" quando o acontecimento é o próprio item do plano, mesmo que com outras pessoas ou em outro lugar; "replaces" quando outra coisa cumpriu o papel que o item teria.
- No máximo uma ligação por fato. Um fato sem item correspondente não entra na resposta.
${RULES}`,
    )
export const matchPrompt = (facts: readonly FactLine[], units: readonly UnitLine[]) => join(factLines(facts), unitLines(units))

export const effectInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Leia o que aconteceu em uma campanha de RPG de mesa e um capítulo do plano que ainda não foi jogado. Aponte os itens do capítulo que esses fatos afetam: os que supõem algo que deixou de ser verdade e os que mudam de sentido.
${JSON_ONLY} Formato:
{"effects":[{"fact":"F1","item":"P1","contradicts":false,"confidence":"possible","why":""}]}
- contradicts: true só quando o item, como está escrito, supõe o contrário do que aconteceu.
- Citar a mesma pessoa ou lugar não basta: o fato precisa mudar algo do item.
${RULES}`,
    )
export const effectPrompt = (chapter: string, facts: readonly FactLine[], units: readonly UnitLine[]) => join(`Capítulo: ${line(chapter)}`, factLines(facts), unitLines(units))
