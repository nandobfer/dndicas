import { issueText } from "../../cast/issues"
import type { SheetIssue } from "../../cast/types"
import type { Passage } from "../../structure/provenance"
import { DATA_ONLY, fenced, join, JSON_ONLY, line } from "../structure/prompts"

/** Pedido da ficha de um participante (DND-135). O que ele sabe e esconde nunca entra aqui: a descrição da ficha pode ser lida por jogador. */

const FORMAT = `{"sheet":{
"description":"", "type":"humanoid", "size":"M", "alignment":"N",
"armorClass":"15 (cota de malha)", "initiative":1, "hitPointsFormula":"27 (5d8 + 5)",
"speed":"9 m", "flySpeed":"", "swimSpeed":"", "climbSpeed":"",
"attributes":{"strength":10,"dexterity":10,"constitution":10,"intelligence":10,"wisdom":10,"charisma":10},
"savingThrows":{"dexterity":{"proficient":true}}, "skills":{"Furtividade":{"proficient":true,"expertise":false}},
"senses":{"passivePerception":10,"darkvision":"18 m"}, "languages":"Comum", "challengeRating":"1/2",
"damageVulnerabilities":[], "damageResistances":[], "damageImmunities":[], "conditionImmunities":[],
"traits":[{"label":"","description":""}],
"actions":[{"label":"","description":"","attackRoll":4,"hitRoll":"1d6 + 2","usage":"","recharge":""}],
"bonusActions":[], "reactions":[], "legendaryActions":[]},
"origins":[{"field":"armorClass","label":null,"from":"F1","quote":"trecho copiado"}]}`

export const sheetInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Escreva a ficha de jogo de um participante de D&D 5e para o mestre usar na mesa.
${JSON_ONLY} Formato:
${FORMAT}
- type: aberration, beast, celestial, construct, dragon, elemental, fey, fiend, giant, humanoid, monstrosity, ooze, plant ou undead.
- size: T (minúsculo), S (pequeno), M (médio), L (grande), H (enorme) ou G (gargantuano).
- alignment: LG, NG, CG, LN, N, CN, LE, NE, CE, unaligned ou any.
- Tipos de dano: acid, cold, fire, force, lightning, necrotic, poison, radiant, thunder, psychic, physical. Condições em inglês, como poisoned.
- challengeRating: só número ou fração, como "1/4". As contas precisam fechar: o bônus de PV é a Constituição vezes os dados, e o ataque é o atributo mais a proficiência do nível de desafio.
- description: o que qualquer pessoa vê ao olhar para ele: aparência, modos e voz. Nunca escreva segredos, planos, nem o que só o mestre sabe.
- Toda ação e habilidade traz o texto completo da regra.
- Texto simples, sem HTML.
- Se uma fonte traz as estatísticas dele, use-as como estão. Com <base>, parta dela e mude só o que o pedido, o roteiro e as fontes pedem.
- origins: para cada campo da ficha tirado de <fontes>, o código da fonte e um trecho copiado dela, palavra por palavra. Nas listas, field é a lista ("actions") e label, o nome do item. O que você completar não entra em origins.`,
    )

export interface SheetSubject {
    name: string
    group: boolean
    /** Papel, atitude e tática do roteiro, já sem o que ele sabe, quer ou esconde. */
    script: string[]
    guidance: string
    base: Record<string, unknown> | null
    party: string
    /** Muda a cada pedido do mestre: refazer sem orientação nova pede outra versão. */
    round: number
}
export const sheetPrompt = ({ name, group, script, guidance, base, party, round }: SheetSubject, passages: ReadonlyMap<string, Passage>) =>
    join(
        `Participante: ${line(name)}${group ? " (um membro do grupo; todos usam a mesma ficha)" : ""}`,
        party && `Grupo de jogadores: ${line(party)}`,
        fenced("roteiro", script.join("\n")),
        fenced("base", base ? JSON.stringify(base) : ""),
        fenced("fontes", [...passages].map(([code, passage]) => `[${code}]${passage.master ? " (pedido do mestre)" : ""}\n${passage.text}`).join("\n\n")),
        guidance && !passages.size && fenced("pedido", guidance),
        round > 1 && `Versão ${round}: escreva de novo a partir das fontes, sem repetir a anterior por hábito.`,
    )

/** Só a vida, e só para escolher entre os números que já estão na ficha. */
export const fixInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Uma ficha de D&D 5e tem um conflito nos pontos de vida. Devolva só a fórmula certa.
${JSON_ONLY} Formato:
{"hitPointsFormula":"5d8 + 5"}
- O bônus é o modificador de Constituição vezes a quantidade de dados.
- A média da fórmula precisa bater com um dos valores de PV informados. Não invente um terceiro.
- Quem decide é o PV que as fontes ou o pedido do mestre dizem. Não repita a fórmula atual se eles dizem o outro valor.
- Não mude mais nada da ficha.`,
    )
export const fixPrompt = ({ name, formula, constitution, challengeRating, issue }: { name: string; formula: string; constitution: number; challengeRating: string; issue: SheetIssue }, passages: ReadonlyMap<string, Passage>) =>
    join(
        `Participante: ${line(name)}`,
        `Fórmula escrita: ${line(formula)}. Constituição: ${constitution}. Nível de desafio: ${line(challengeRating)}.`,
        `Conflito: ${issueText(issue)}`,
        fenced("fontes", [...passages].map(([code, passage]) => `[${code}]${passage.master ? " (pedido do mestre)" : ""}\n${passage.text}`).join("\n\n")),
    )
