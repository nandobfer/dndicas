import { slackOf } from "../../format/budget"
import type { PrepContext } from "../../models/session-prep"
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

const PAUSE = `- endings: de 1 a 3 pausas da história: o ponto em que a sessão para com algo resolvido e algo em aberto, inclusive um para se o tempo acabar antes. A aventura não termina aqui.
- hooks: 1 ou 2, o que puxa o grupo de volta na próxima sessão.`
const CONCLUSION = `- endings: três desfechos da aventura, nesta ordem: o grupo consegue, consegue só em parte ou a um custo alto, e falha. Diga em title qual é cada um. Nenhum deixa algo essencial para depois.
- hooks: opcional, no máximo 1, para quem quiser continuar um dia. A aventura já terminou sem ele; pode ficar vazio.`
export const oneShotFrame = (own: string, freedom: StructureFreedom, last: boolean) => join(frameInstructions(own, freedom), SHAPE, last ? CONCLUSION : PAUSE, freedom === "faithful" && FAITHFUL)
