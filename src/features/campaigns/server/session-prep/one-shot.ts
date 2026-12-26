import { slackOf } from "../../format/budget"
import type { PrepContext } from "../../models/session-prep"
import { PREP_LIMITS as L } from "../../session-prep/constants"
import { timeText, type SessionPlace } from "../../session-prep/timing"
import type { StructureFreedom } from "../../structure/constants"
import { fenced, join } from "../structure/prompts"
import { frameInstructions, outlineInstructions } from "./prompts"

/** Pedidos do roteiro numa one-shot (DND-169): o convencional com um acréscimo no fim, como em `structure/one-shot.ts`. */

/** Em que ponto da aventura esta sessão está e quanto dela é conteúdo. */
export const sessionTable = ({ at, of, last }: SessionPlace, minutes: number | null) =>
    fenced(
        "mesa",
        [
            `Esta é a sessão ${at} de ${of} de uma one-shot.`,
            last ? "É a última: a aventura termina nela." : "Não é a última: a aventura continua na próxima sessão.",
            minutes === null ? "Duração: o mestre não disse. Não cite horas nem minutos nos textos." : `Duração: ${timeText(minutes)}, sendo ${timeText(slackOf(minutes))} de folga. Restam ${timeText(minutes - slackOf(minutes))} para as cenas.`,
        ].join("\n"),
    )

/** O tempo e a prioridade de um item de `<previsto>`, como o mestre os deixou no capítulo. Vazio na convencional. */
export const coverTime = ({ minutes, required }: PrepContext["covers"][number]) => [minutes ? `${minutes} min` : "", required === undefined ? "" : required ? "essencial" : "se der tempo"].filter(Boolean).map((text) => `${text} | `).join("")

const SHAPE = "Esta sessão é de uma ONE-SHOT: uma aventura completa, jogada no tempo dito em <mesa>. As regras abaixo valem sobre as anteriores."
const FAITHFUL = "No modo Fiel, não invente um desfecho que a fonte não traz: deixe-o de fora."

const OUTLINE = `- Os minutos e a prioridade em <previsto> já foram revisados pelo mestre: parta deles, sem reclassificar. O que é essencial vai para uma cena obrigatória. O que é “se der tempo” vai para uma cena opcional (required false), à parte do essencial.
- minutes de uma cena: a soma dos itens de <previsto> que ela resolve.
- As cenas obrigatórias, somadas, precisam caber no que resta para as cenas em <mesa>, já sem a folga. Sem a duração, não mire em nenhum total: minutes é só quanto cada cena costuma levar.
- Na primeira sessão, a primeira cena já põe o grupo em ação. Traga ao menos uma escolha que mude o que vem depois.
- Na última sessão, o clímax e a conclusão são cenas obrigatórias, com tempo reservado para elas.`
export const oneShotOutline = (own: string, freedom: StructureFreedom) => join(outlineInstructions(own, freedom), SHAPE, OUTLINE)

/** Quando nem os nomes do previsto cabem num pedido só: cada um traz uma parte e soma às cenas das anteriores. */
const PART = `<previsto> traz só uma parte dos itens da sessão, a que <parte> diz. Os outros vão em pedidos à parte: não invente cenas para eles. Estas regras valem sobre as anteriores:
- Traga só as cenas dos itens desta parte. O máximo de ${L.scenes} cenas vale para a sessão inteira, com as de <cenas_prontas>; o mínimo não vale aqui.
- <cenas_prontas> são as que as partes anteriores já trouxeram. Se um item desta parte cabe numa delas, devolva essa cena com o código dela em is e traga em minutes e summary só o que esta parte acrescenta; minutes 0 se o tempo não muda. Só some a uma cena da mesma prioridade: o que é “se der tempo” não entra numa obrigatória, nem o essencial numa opcional, mesmo com o nome igual. Nesse caso, traga uma cena nova, com is null, o tempo dela e um título que a distinga.
- after, em cada cena nova: o código da cena de <cenas_prontas> depois da qual ela acontece, "inicio" se vem antes de todas, ou null para seguir a ordem da resposta.
- A abertura, o clímax e a conclusão só entram no pedido que traz os itens deles.
- clues: não repita as de <pistas_prontas>. Em scenes, diga cada cena de <cenas_prontas> pelo código, nunca pelo título: pode haver duas com o mesmo nome. O título só vale para as cenas novas desta resposta.`
export const oneShotOutlinePart = (own: string, freedom: StructureFreedom) => join(oneShotOutline(own, freedom), PART)

/** As últimas linhas que cabem: as que ficam de fora só deixam de ser vistas, nada delas se perde. */
const latest = (rows: readonly string[], room: number) => {
    let left = room
    let from = rows.length
    while (from && rows[from - 1]!.length < left) left -= rows[--from]!.length + 1
    return [...(from ? [`(${from} anteriores fora desta lista)`] : []), ...rows.slice(from)].join("\n")
}
export const outlinePart = ({ from, count, of, required, scenes, clues, room }: { from: number; count: number; of: number; /** Minutos das obrigatórias já escritas. */ required: number; scenes: readonly string[]; clues: readonly string[]; room: number }) =>
    join(
        fenced("parte", [`Itens ${from + 1} a ${from + count} dos ${of} previstos.`, required ? `As cenas obrigatórias já prontas somam ${required} min.` : ""].filter(Boolean).join("\n")),
        fenced("cenas_prontas", latest(scenes, Math.floor(room * 0.7))),
        fenced("pistas_prontas", latest(clues, Math.floor(room * 0.3))),
    )

const PAUSE = `- endings: de 1 a 3 pausas da história: o ponto em que a sessão para com algo resolvido e algo em aberto, inclusive um para se o tempo acabar antes. A aventura não termina aqui.
- hooks: 1 ou 2, o que puxa o grupo de volta na próxima sessão.`
const CONCLUSION = `- endings: três desfechos da aventura, nesta ordem: o grupo consegue, consegue só em parte ou a um custo alto, e falha. Diga em title qual é cada um. Nenhum deixa algo essencial para depois.
- hooks: opcional, no máximo 1, para quem quiser continuar um dia. A aventura já terminou sem ele; pode ficar vazio.`
export const oneShotFrame = (own: string, freedom: StructureFreedom, last: boolean) => join(frameInstructions(own, freedom), SHAPE, last ? CONCLUSION : PAUSE, freedom === "faithful" && FAITHFUL)
