import { CHAPTER_LIMITS as L } from "../../chapters/constants"
import type { ChapterContext } from "../../models/chapters"
import type { StructureFreedom } from "../../structure/constants"
import { already, base, decisions, factRows, fenced, IS, join, JSON_ONLY, known, line, onlyFields, portioned, QUEST_TEXTS, REFS, SEGMENTS, type Context, type Portion } from "../structure/prompts"

/** Pedidos da preparação de capítulos (DND-129). Como na estruturação, tudo o que vem da campanha entra como dado delimitado. */

const TRUTH = `Quanto vale cada bloco:
- <aconteceu> e <situacao_atual> são fatos da mesa: nunca os contradiga nem proponha de novo algo que já aconteceu. O que vem com "(os jogadores não sabem)" é segredo do mestre: não conte com o grupo saber nem o entregue sem querer.
- <rascunho_do_mestre> são anotações dele sobre o agora, ainda não publicadas: leve em conta, mas não trate como acontecido.
- <do_mestre> é o que o mestre escreveu ou travou neste capítulo: mantenha e construa em volta.
- <fichas_da_campanha> é o que o mestre sabe de quem já existe. Os jogadores podem não saber.
- <historia>, <capitulos_anteriores> e <capitulos_seguintes> são planos, que os jogadores ainda podem mudar.
- <arcos_e_tempo> traz a data da história e o que NPCs, facções e tramas pretendem longe do grupo. É intenção secreta do mestre, não fato: use para dar pressa e coerência, sem afirmar que já aconteceu, sem mover relógios e sem entregar aos jogadores.
Trabalhe só no capítulo pedido. Não escreva nada para os outros capítulos.`
const TABLE = "Os jogadores decidem: descreva o que está acontecendo, quem quer o quê e o que muda, nunca o que os personagens deles farão, sentirão ou dirão. Não escreva cenas, falas prontas nem estatísticas de jogo."
const intro = (own: string, freedom: StructureFreedom) => join(base(own, freedom), TRUTH, TABLE)
const NEW_REFS = `${REFS} Para citar alguém novo, que você acabou de listar em cast, escreva o nome dele: [[Duque Varn]].`

export const chapterBlocks = (context: ChapterContext) =>
    join(
        fenced("capitulo", [context.chapter.title, context.chapter.levels && `Níveis: ${context.chapter.levels}.`, context.chapter.summary].filter(Boolean).join("\n")),
        fenced("aconteceu", context.happened),
        fenced("situacao_atual", context.now),
        fenced("rascunho_do_mestre", context.draft),
        fenced("do_mestre", context.master),
        fenced("historia", context.story),
        fenced("arcos_e_tempo", context.arcs ?? ""),
        fenced("capitulos_anteriores", context.before),
        fenced("capitulos_seguintes", context.after),
        fenced("fichas_da_campanha", context.sheets ?? ""),
        fenced("grupo", context.party),
    )
const footer = (context: Context) => join(decisions(context.decisions), fenced("fatos", factRows(context.facts)))
const refused = (titles: readonly string[]) => titles.length > 0 && fenced("fora", titles.map((title) => `- ${line(title)}`).join("\n"))

/* ------------------------------------------------------------------ situações */

const BLOCK = "- text: até 2 trechos, com menos de 1500 caracteres no total."
const WAYS = '- ways: listas de trechos com "via": código, ou nome em cast, de quem ou do que leva a isso; null se ninguém.'
export const situationsInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        intro(own, freedom),
        `Aprofunde o capítulo: como ele começa, o que está em jogo, as situações que o grupo pode encontrar e o que pode descobrir.
${SEGMENTS}
${NEW_REFS}
${JSON_ONLY} Formato:
{"opening":[],
"goals":[{"is":null,"title":"","text":[]}],
"conflicts":[{"is":null,"title":"","text":[]}],
"situations":[{"is":null,"title":"","text":[],"ways":[{"text":"","cites":[],"invented":false,"via":null}],"after":[]}],
"revelations":[{"is":null,"title":"","text":[],"ways":[]}],
"cast":[{"is":null,"kind":"npc","name":"","aliases":[],"role":"","facts":["E1"]}]}
- opening: a situação no momento em que o capítulo começa, em até 3 trechos.
- goals: até 4 objetivos possíveis. conflicts: até 4 forças que se opõem.
- situations: de 3 a ${L.situations}, na ordem mais provável. Cada uma é um problema aberto, com quem está nele e o que acontece se ninguém agir. ways: 2 ou 3 abordagens possíveis, inclusive sem combate. after: títulos das situações sem as quais esta não acontece.
- revelations: até ${L.revelations} descobertas importantes. ways: pelo menos ${L.routes} formas de chegar a cada uma que não dependam da mesma pista, pessoa ou lugar.
${BLOCK}
${WAYS}
- cast: quem e o que este capítulo usa, até ${L.cast}: npc, faction, location, item, quest, clue (pista), secret (segredo) ou encounter (encontro possível). role: o papel no capítulo, em uma frase. facts: os fatos sobre ele. Inclua uma missão principal quando houver.
- ${IS} Não traga de volta o que está em <fora>.`,
    )
export const situationsPrompt = (context: ChapterContext, facts: Context, input: { list: string; loose: readonly { label: string; title: string }[]; out: readonly string[]; done?: readonly string[]; only?: readonly string[]; portion?: Portion | null }) =>
    join(chapterBlocks(context), known([input.list, ...input.loose.map((row) => `— | ${row.label} | ${line(row.title)}`)].filter(Boolean).join("\n")), refused(input.out), footer(facts), already(input.done ?? []), onlyFields(input.only ?? []), portioned(input.portion))

export const waysInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        intro(own, freedom),
        `As descobertas de <pedidos> só têm um caminho. Escreva outras formas de chegar a cada uma, que continuem valendo se o grupo perder a pista que já existe.
${SEGMENTS}
${REFS}
${JSON_ONLY} Formato: {"revelations":[{"code":"R1","ways":[{"text":"","cites":[],"invented":false,"via":null}]}]}
- via: código de quem ou do que leva à descoberta, diferente dos que já estão nela; null se ninguém.`,
    )
export const waysPrompt = (context: ChapterContext, facts: Context, input: { list: string; wanted: readonly string[] }) =>
    join(chapterBlocks(context), fenced("lista", input.list), fenced("pedidos", input.wanted.join("\n")), footer(facts))

/* ------------------------------------------------------------------ elenco */

const SHEET = `- text: quem é ou o que é, em até 4 trechos. Numa pista, onde está e o que revela. Num segredo, a verdade e quem a esconde. Num encontro, o que provoca, o que cada lado quer e como pode acabar sem luta.
- motivation: um trecho com o que a pessoa ou a facção quer, ou null.
- location: código do local onde fica, ou null.
- relations: ligações com outros da lista: {"to":"N2","label":"irmão de"}.
${QUEST_TEXTS}
- scope: "main" para a missão principal, "side" para as demais. Se não for missão, null.
- participants: códigos de quem participa, só para encontros.`
const SHEET_FIELDS = '"text":[],"motivation":null,"location":null,"relations":[],"steps":[],"reward":"","scope":null,"participants":[]'
export const chapterCastInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        intro(own, freedom),
        `Escreva a ficha de cada item de <fichas> e, para cada item de <papeis>, que já tem registro na campanha, só o que ele faz neste capítulo.
${SEGMENTS}
${REFS}
${JSON_ONLY} Formato: {"sheets":[{"code":"N1",${SHEET_FIELDS}}],"roles":[{"code":"N2","text":[]}]}
${SHEET}
- roles: até 2 trechos, sem repetir quem ele é.`,
    )
export const chapterCastPrompt = (context: ChapterContext, facts: Context, input: { situations: string; list: string; sheets: readonly string[]; present: readonly string[] }) =>
    join(chapterBlocks(context), fenced("situacoes", input.situations), fenced("lista", input.list), fenced("fichas", input.sheets.join(", ")), fenced("papeis", input.present.join(", ")), footer(facts))

/* ------------------------------------------------------------------ marcos e consequências */

const MILESTONE = `- text: o que está em jogo, em até 2 trechos.
- situation: código da situação que este marco encerra, ou null.
- involved: códigos de quem e do que participa.
- requires: títulos ou códigos de marcos anteriores sem os quais este não acontece. Só quando for mesmo necessário.
- conditions: o que precisa ser verdade, cada uma um trecho.
- choices: caminhos que os jogadores podem tomar, cada um um trecho com "to": código do capítulo, ou título ou código do marco para onde leva, ou null.
- consequences: o que muda no mundo, cada uma um trecho.`
const MILESTONE_FIELDS = '"title":"","text":[],"situation":null,"involved":[],"requires":[],"conditions":[],"choices":[{"text":"","cites":[],"invented":false,"to":null}],"consequences":[]'
export const routesInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        intro(own, freedom),
        `Escreva os marcos deste capítulo, que são os pontos de virada, com escolhas de verdade para os jogadores, e o que fica depois dele.
${SEGMENTS}
${REFS}
${JSON_ONLY} Formato:
{"milestones":[{"is":null,${MILESTONE_FIELDS}}],"success":[],"failure":[],"future":[],"impacts":[{"chapter":"C1","reason":""}]}
- milestones: de 1 a ${L.milestones}, em ordem.
${MILESTONE}
- ${IS} Não traga de volta o que está em <fora>.
- success e failure: o que muda se o grupo conseguir ou não, em até 2 trechos. O fracasso também precisa levar a história adiante.
- future: o que fica plantado para depois, em até 2 trechos.
- impacts: outros capítulos que talvez precisem de revisão por causa deste, com o motivo em uma frase. Não reescreva esses capítulos.`,
    )
export const routesPrompt = (context: ChapterContext, facts: Context, input: { situations: string; list: string; existing: string; out: readonly string[]; done?: readonly string[] }) =>
    join(chapterBlocks(context), fenced("situacoes", input.situations), fenced("lista", input.list), known(input.existing), refused(input.out), footer(facts), already(input.done ?? []))

/* ------------------------------------------------------------------ sessões */

export interface UnitRow {
    code: string
    label: string
    title: string
    text: string
}
export const unitRows = (rows: readonly UnitRow[]) => rows.map((row) => `${row.code} | ${row.label} | ${line(row.title)} | ${line(row.text)}`).join("\n")
export const minutesInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        base(own, freedom),
        `Estime quanto tempo de mesa cada item de <itens> leva em ritmo normal, com conversa, exploração e regras, para o tamanho do <grupo>.
${JSON_ONLY} Formato: {"units":[{"code":"T1","minutes":45,"stop":1}]}
- minutes: de 5 a 360.
- stop: quão bom é encerrar a sessão logo depois deste item: 0 no meio da ação, 1 aceitável, 2 bom, 3 gancho perfeito.
- Todos os itens, uma vez cada.`,
    )
export const minutesPrompt = (context: ChapterContext, units: readonly UnitRow[]) => join(fenced("capitulo", `${context.chapter.title}\n${context.chapter.summary}`), fenced("grupo", context.party), fenced("itens", unitRows(units)))

export const namesInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        base(own, freedom),
        `Dê título e resumo a cada sessão de <sessoes>, usando só o que está nos itens dela.
${JSON_ONLY} Formato: {"sessions":[{"code":"J1","title":"","summary":""}]}
- title: curto e sem número.
- summary: 1 ou 2 frases sobre o que está em jogo. Sem cenas, sem roteiro e sem dizer o que os jogadores farão.`,
    )
export const namesPrompt = (context: ChapterContext, units: readonly UnitRow[], sessions: readonly { code: string; units: readonly string[] }[]) =>
    join(fenced("capitulo", `${context.chapter.title}\n${context.chapter.summary}`), fenced("itens", unitRows(units)), fenced("sessoes", sessions.map((row) => `${row.code}: ${row.units.join(", ")}`).join("\n")))

/* ------------------------------------------------------------------ refazer uma parte */

const REDO = {
    block: ['{"title":"","text":[],"ways":[{"text":"","cites":[],"invented":false,"via":null}]}', `${BLOCK}\n${WAYS} Só para situações (abordagens) e descobertas (pelo menos ${L.routes} formas independentes); vazio nos demais.`],
    milestone: [`{${MILESTONE_FIELDS}}`, MILESTONE],
    cast: [`{"title":"","aliases":[],${SHEET_FIELDS}}`, SHEET],
} as const
export type PartShape = keyof typeof REDO
export const partRedoInstructions = (own: string, freedom: StructureFreedom, shape: PartShape) => join(intro(own, freedom), `Reescreva só o item pedido, seguindo a orientação do mestre e sem contradizer o resto do capítulo.\n${SEGMENTS}\n${REFS}\n${JSON_ONLY} Formato: ${REDO[shape][0]}\n${REDO[shape][1]}`)
export const partRedoPrompt = (context: ChapterContext, facts: Context, input: { label: string; current: string; guidance: string; list: string }) =>
    join(chapterBlocks(context), fenced("lista", input.list), `Item: ${line(input.label)}`, fenced("texto_atual", input.current), fenced("orientacao", input.guidance || "Escreva outra versão."), footer(facts))
