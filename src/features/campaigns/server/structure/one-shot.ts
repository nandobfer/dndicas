import { slackOf } from "../../format/budget"
import { GROUP_EXPERIENCE_LABELS } from "../../format/constants"
import type { CampaignDefaults } from "../../format/schema"
import type { StructureFreedom } from "../../structure/constants"
import { fenced, foundationInstructions, join, milestonesInstructions, outlineInstructions, redoInstructions, storyInstructions, type RedoShape } from "./prompts"

/**
 * Pedidos da one-shot (DND-169). Cada um é o convencional com um acréscimo no fim: mudar os textos daqui nunca muda, nem cobra de novo, os
 * pedidos de uma campanha convencional. O tempo entra a partir do primeiro pedido que junta a ideia e os fatos; a leitura é sempre inteira.
 */

/** O tempo e o grupo, como dados. O que o mestre não disse é dito como desconhecido, sem um valor comum no lugar. */
export function tableText({ sessions, minutes, players, level, experience }: CampaignDefaults): string {
    const slack = minutes === null ? 0 : slackOf(minutes)
    const content = minutes === null ? 0 : minutes - slack
    return fenced(
        "mesa",
        [
            sessions === null ? "Sessões: o mestre não disse quantas." : `Sessões: ${sessions}.`,
            minutes === null
                ? "Duração da sessão: o mestre não disse. Não cite horas nem minutos nos textos."
                : `Duração da sessão: ${minutes} minutos, sendo ${slack} de folga. Restam ${content} minutos de conteúdo por sessão${sessions === null ? "" : ` e ${content * sessions} na aventura inteira`}.`,
            players === null ? "Jogadores: não informado." : `Jogadores: ${players}.`,
            level !== null && `Nível dos personagens: ${level}.`,
            experience && `Experiência do grupo: ${GROUP_EXPERIENCE_LABELS[experience].toLowerCase()}.`,
        ]
            .filter(Boolean)
            .join("\n"),
    )
}

const FAITHFUL = "No modo Fiel, a fonte manda: traga tudo o que é indispensável a ela, mesmo que passe do tempo, e não invente abertura, decisão, clímax nem desfecho que ela não tem. O que ela não traz fica de fora da resposta."
const SHAPE = "Esta campanha é uma ONE-SHOT: uma aventura completa, com começo, meio e fim, jogada no tempo dito em <mesa>. As regras abaixo valem sobre as anteriores."
const rules = (freedom: StructureFreedom, text: string) => join(SHAPE, text, freedom === "faithful" && FAITHFUL)

const ENDING = '- outcome: o tipo do desfecho: "victory" (os personagens conseguem), "partial" (conseguem só em parte ou a um custo alto) ou "defeat" (falham). A derrota também encerra a história.'
const STORY = `- conflict: um conflito central só, que dê para resolver dentro do tempo de <mesa>.
- premise: diga por que os personagens agem juntos e por que agora.
- endings: cada desfecho leva também "outcome". Traga ao menos um de cada tipo.
${ENDING}`
export const oneShotFoundation = (own: string, freedom: StructureFreedom) => join(foundationInstructions(own, freedom), rules(freedom, STORY))
export const oneShotStory = (own: string, freedom: StructureFreedom) => join(storyInstructions(own, freedom), rules(freedom, STORY))

const OUTLINE = `- Escreva exatamente a quantidade de capítulos pedida. Com um capítulo só, ele contém a aventura inteira, da abertura à conclusão.
- arcs: só quando um arco ajuda a história a caber no tempo; pode ficar vazio.
- Acrescente à resposta "cuts": [{"kind":"condensed","title":"","reason":"","facts":["E1"],"minutes":null}], com o que está nos fatos e não entra inteiro na aventura.
- kind: "condensed" para o que foi resumido ou juntado a outra parte; "reserved" para o que ficou de fora e pode ser usado depois.
- title: o nome do trecho. reason: por que ele foi condensado ou reservado, em uma frase para o mestre. facts: os códigos de todos os fatos dele.
- minutes: numa parte reservada, quantos minutos de mesa ela levaria; null se não der para estimar.
- Nada importante some em silêncio: todo acontecimento, missão ou lugar dos fatos que não aparecer nos capítulos entra em cuts.`
export const oneShotOutline = (own: string, freedom: StructureFreedom) => join(outlineInstructions(own, freedom), rules(freedom, OUTLINE))

const TIMES = `- minutes: quantos minutos de mesa a parte leva, com conversa, decisões e combate, para o grupo de <mesa>. Estime o tempo real, sem ajustar o número para caber.
- required: true quando a história não chega ao fim sem ela; false quando ela só enriquece e entra se der tempo.
- beat: "opening", "decision", "climax", "conclusion" ou null.`
const MILESTONES = `- Cada marco leva também "minutes": 30, "required": true e "beat": null.
${TIMES}
- Traga uma abertura que já começa com algo acontecendo, ao menos uma decisão real, em que cada alternativa muda o que vem depois, um clímax que resolve o conflito central e uma conclusão. Os quatro são essenciais e vêm nesta ordem.
- O caminho dos marcos essenciais vai da abertura à conclusão sem depender de um marco que não é essencial.
- Com mais de um capítulo, a abertura fica no primeiro, e o clímax e a conclusão, no último.
- Os marcos essenciais, somados, devem caber nos minutos de conteúdo de <mesa>. Junte ou encurte situações antes de passar do tempo.`
export const oneShotMilestones = (own: string, freedom: StructureFreedom) => join(milestonesInstructions(own, freedom), rules(freedom, MILESTONES))

const REDO: Partial<Record<RedoShape, string>> = {
    ending: `- Acrescente "outcome" à resposta.\n${ENDING}`,
    milestone: `- Acrescente "minutes", "required" e "beat" à resposta.\n${TIMES}`,
}
/** As fichas não dependem do tempo: o pedido delas é o de qualquer campanha. */
export const oneShotRedo = (own: string, freedom: StructureFreedom, shape: Exclude<RedoShape, "sheet">) => join(redoInstructions(own, freedom, shape), rules(freedom, REDO[shape] ?? "- O texto precisa caber no tempo de <mesa>."))
