import type { ChapterShot } from "../../chapters/types"
import { slackOf } from "../../format/budget"
import { GROUP_EXPERIENCE_LABELS } from "../../format/constants"
import type { CampaignDefaults } from "../../format/schema"
import type { StructureFreedom } from "../../structure/constants"
import { fenced, join } from "../structure/prompts"
import { minutesInstructions, namesInstructions, partRedoInstructions, routesInstructions, situationsInstructions, type PartShape } from "./prompts"

/** Pedidos da preparação de capítulo numa one-shot (DND-169): o convencional com um acréscimo no fim, como em `structure/one-shot.ts`. */

/** O grupo que o mestre previu, quando ainda não há fichas. */
export function plannedPartyText({ players, level, experience }: CampaignDefaults): string {
    const facts = [players !== null && `${players} ${players === 1 ? "personagem previsto" : "personagens previstos"}`, level !== null && `nível ${level}`, experience && `experiência do grupo: ${GROUP_EXPERIENCE_LABELS[experience].toLowerCase()}`].filter(Boolean)
    return facts.length ? `${facts.join(", ")}. As fichas ainda não existem.` : ""
}

/** O tempo deste capítulo. O que o mestre não disse é dito como desconhecido. */
export function chapterTable({ defaults: { minutes }, sessions, session, total }: ChapterShot, place: { first: boolean; last: boolean }): string {
    return fenced(
        "mesa",
        [
            sessions === null ? "Sessões deste capítulo: o mestre não disse quantas." : `Sessões deste capítulo: ${sessions}.`,
            minutes === null
                ? "Duração da sessão: o mestre não disse. Não cite horas nem minutos nos textos."
                : `Duração da sessão: ${minutes} minutos, sendo ${slackOf(minutes)} de folga. Restam ${session} minutos de conteúdo por sessão${total === null ? "" : ` e ${total} no capítulo inteiro`}.`,
            place.first && place.last ? "Este capítulo é a aventura inteira." : place.first ? "Este é o primeiro capítulo: a aventura começa aqui e termina em outro." : place.last ? "Este é o último capítulo: a aventura termina aqui." : "Este é um capítulo do meio: a aventura não começa nem termina aqui.",
        ].join("\n"),
    )
}

const SHAPE = "Esta campanha é uma ONE-SHOT: uma aventura completa, jogada no tempo dito em <mesa>. As regras abaixo valem sobre as anteriores."
const FAITHFUL = "No modo Fiel, a fonte manda: traga tudo o que é indispensável a ela, mesmo que passe do tempo, e não invente abertura, decisão, clímax nem desfecho que ela não tem."
const rules = (freedom: StructureFreedom, text: string) => join(SHAPE, text, freedom === "faithful" && FAITHFUL)

const SITUATIONS = `- Acrescente à resposta "together": [], "spotlights": [{"is":null,"title":"","text":[]}].
- opening: a ação já começou. O grupo tem algo para resolver no primeiro minuto, sem reunião nem viagem antes.
- together: por que estes personagens agem juntos, e por que agora, em até 2 trechos.
- spotlights: um momento para cada personagem de <grupo> brilhar, com o nome dele em title. Se as fichas ainda não existem, um por tipo de papel (combate, exploração, conversa, conhecimento), sem inventar personagem.
- situations: só o que cabe nos minutos de conteúdo de <mesa>, e não mais que isso. Traga ao menos uma decisão real, em que cada caminho muda o que vem depois.
- No capítulo em que a aventura termina, traga também o clímax, que resolve o conflito central, e depois dele a conclusão.
- O caminho até o clímax não pode depender de algo que o grupo possa deixar de encontrar.`
export const oneShotSituations = (own: string, freedom: StructureFreedom) => join(situationsInstructions(own, freedom), rules(freedom, SITUATIONS))

const ROUTES = `- Acrescente à resposta "partial": [].
- success, partial e failure: como a história termina se o grupo conseguir, se conseguir só em parte ou a um custo alto, e se falhar, em até 2 trechos cada um. No capítulo em que a aventura termina, os três encerram a história; nos outros, dizem como ela segue.
- future: só um gancho opcional, que não deixe a história incompleta; pode ficar vazio.`
export const oneShotRoutes = (own: string, freedom: StructureFreedom) => join(routesInstructions(own, freedom), rules(freedom, ROUTES))

const MINUTES = `- Cada item leva também "required": true e "beat": null.
- minutes: o tempo real, sem ajustar o número para caber. Um marco que só fecha uma situação leva poucos minutos: o tempo dela já está nela.
- required: true quando a história não chega ao fim sem ele; false quando ele só enriquece e entra se der tempo.
- beat: "opening", "decision", "climax", "conclusion" ou null.`
export const oneShotMinutes = (own: string, freedom: StructureFreedom) => join(minutesInstructions(own, freedom), rules(freedom, MINUTES))

const NAMES = `- <sessoes> traz divisões diferentes da mesma aventura: trate cada sessão só pelos itens dela.
- Uma sessão que não chega à conclusão termina numa pausa da história, com algo em aberto. A que contém a conclusão encerra a aventura, sem deixar nada essencial para depois.`
export const oneShotNames = (own: string, freedom: StructureFreedom) => join(namesInstructions(own, freedom), rules(freedom, NAMES))

/** As fichas não dependem do tempo: o pedido delas é o de qualquer campanha. */
export const oneShotPartRedo = (own: string, freedom: StructureFreedom, shape: Exclude<PartShape, "cast">) => join(partRedoInstructions(own, freedom, shape), rules(freedom, "- O texto precisa caber no tempo de <mesa>."))
