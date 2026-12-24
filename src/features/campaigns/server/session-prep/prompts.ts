import type { PrepContext } from "../../models/session-prep"
import { PREP_BLOCK_LABELS, PREP_LIMITS as L, SCENE_TYPES, type PrepBlockKind, type PrepRewrite } from "../../session-prep/constants"
import type { StructureFreedom } from "../../structure/constants"
import { already, base, DATA_ONLY, decisions, factRows, fenced, IS, join, JSON_ONLY, known, line, onlyFields, portioned, REFS, SEGMENTS, type Context, type Portion } from "../structure/prompts"

/** Pedidos da preparação de sessões (DND-130). Tudo o que vem da campanha entra como dado delimitado. */

const TRUTH = `Quanto vale cada bloco:
- <aconteceu>, <so_o_mestre_sabe> e <situacao_atual> são fatos da mesa: nunca os contradiga nem proponha de novo o que já aconteceu.
- <rascunho_do_mestre> são anotações dele sobre o agora, ainda não publicadas.
- <do_mestre> é o que o mestre escreveu ou travou neste roteiro: mantenha e construa em volta, sem repetir.
- <regras_da_casa> valem mais que as regras do jogo.
- <fichas_da_campanha> é o que o mestre sabe de quem já existe. Os jogadores podem não saber.
- <historia>, <capitulo>, <sessoes_anteriores> e <sessoes_seguintes> são planos, que os jogadores ainda podem mudar.
- <arcos_e_tempo> traz a data da história e o que NPCs, facções e tramas pretendem longe do grupo. É intenção secreta do mestre, não fato: use para dar pressa e coerência, sem afirmar que já aconteceu, sem mover relógios e sem entregar aos jogadores.
Trabalhe só na sessão pedida.`
const TABLE = "Escreva para o mestre conduzir: concreto, curto e útil na hora, sem texto de enchimento. Os jogadores decidem: nunca escreva o que os personagens deles fazem, sentem ou dizem. Se eles seguirem outro caminho, a cena ainda precisa ter saída. Não escreva fichas com estatísticas."
const intro = (own: string, freedom: StructureFreedom) => join(base(own, freedom), TRUTH, TABLE)
const TRECHO = '{"text":"","cites":[],"invented":false}'

export const contextBlocks = (context: PrepContext) =>
    join(
        fenced("sessao", [context.session.title, context.session.summary].filter(Boolean).join("\n")),
        fenced("capitulo", [context.session.chapter, context.session.levels && `Níveis: ${context.session.levels}.`, context.session.chapterSummary, context.chapterBrief].filter(Boolean).join("\n")),
        fenced("aconteceu", context.told),
        fenced("so_o_mestre_sabe", context.secret),
        fenced("situacao_atual", context.now),
        fenced("rascunho_do_mestre", context.draft),
        fenced("do_mestre", context.master),
        fenced("regras_da_casa", context.houseRules),
        fenced("historia", context.story),
        fenced("arcos_e_tempo", context.arcs ?? ""),
        fenced("sessoes_anteriores", context.before),
        fenced("sessoes_seguintes", context.after),
        fenced("fichas_da_campanha", context.sheets ?? ""),
        fenced("grupo", context.party),
    )
const footer = (facts: Context) => join(decisions(facts.decisions), fenced("fatos", factRows(facts.facts)))
const refused = (titles: readonly string[]) => fenced("fora", titles.map((title) => `- ${line(title)}`).join("\n"))
/** Parte de uma resposta que não coube inteira. */
interface Sliced {
    done?: readonly string[]
    only?: readonly string[]
    portion?: Portion | null
}
const sliced = ({ done = [], only = [], portion }: Sliced) => join(already(done), onlyFields(only), portioned(portion))
const guided = (guidance: string) => fenced("orientacao", guidance)

/* ------------------------------------------------------------------ cenas */

export const outlineInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        intro(own, freedom),
        `Monte a lista de cenas desta sessão, na ordem mais provável, e as pistas e segredos que aparecem nela.
${SEGMENTS}
${REFS}
${JSON_ONLY} Formato:
{"scenes":[{"is":null,"title":"","type":"exploration","required":true,"minutes":40,"summary":[${TRECHO}],"involved":["N1"],"covers":["T1"]}],
"clues":[{"code":null,"title":"","truth":${TRECHO},"important":true,"scenes":[""]}]}
- scenes: de 3 a ${L.scenes}. Varie o tipo: ${SCENE_TYPES.join(", ")} (passagem).
- required: true só para o que a sessão precisa para funcionar; as demais são opcionais e podem ser puladas.
- minutes: tempo de mesa. As obrigatórias, somadas, precisam caber na duração pedida; com as opcionais, preencham a noite.
- summary: o que está em jogo, em 1 ou 2 trechos.
- involved: códigos de quem e do que aparece. covers: códigos de <previsto> que a cena resolve; tudo o que está previsto precisa de uma cena.
- clues: até ${L.clues}. code: o código dela, se já estiver em <lista>, ou null. truth: a verdade por trás. important: true quando a história emperra sem ela. scenes: títulos das cenas em que pode ser descoberta; uma importante, em pelo menos ${L.routes}.
- ${IS} As cenas de <ja_existe> marcadas como “do mestre” ficam: devolva-as com o código. Não traga de volta o que está em <fora>.`,
    )
export const outlinePrompt = (context: PrepContext, facts: Context, input: { list: string; planned: string; existing: string; out: readonly string[]; time: string; guidance: string } & Sliced) =>
    join(contextBlocks(context), `Duração e ritmo: ${input.time}`, fenced("previsto", input.planned), fenced("lista", input.list), known(input.existing), refused(input.out), guided(input.guidance), footer(facts), sliced(input))

const NPC = '{"is":null,"name":"","objective":null,"knows":null,"hides":null,"attitude":null,"play":null}'
const CLUE = `{"is":null,"name":"","important":true,"truth":null,"reveals":null,"ways":[{"text":"","cites":[],"invented":false,"via":null}]}`
const ENCOUNTER = '{"is":null,"name":"","type":"social","participants":[{"who":"","count":1,"role":""}],"objective":null,"terrain":null,"checks":[],"strategies":null,"escape":null,"surrender":null,"effects":null}'
const REWARD = '{"is":null,"name":"","text":[],"items":[{"who":"","count":1,"type":"treasure"}],"coins":{"pp":0,"gp":0,"ep":0,"sp":0,"cp":0}}'
const NAME = "name: o código, se estiver em <lista>, ou o nome."
const NPC_RULES = `- npcs: quem o mestre vai interpretar. ${NAME} objective: o que quer nesta cena. knows: o que sabe e conta. hides: o que esconde e o que o faria contar. attitude: como trata o grupo. play: um jeito de falar ou agir fácil de imitar. Cada um é um trecho ou null.`
const CLUE_RULES = `- clues: ${NAME} truth: a verdade, só para o mestre. reveals: o que os jogadores passam a saber. ways: formas de descobrir aqui, com o que fazer e, se houver teste, qual e a dificuldade. via: código de quem ou do que leva a ela, ou null. Nenhuma pista importante depende de um só teste.`
const ENCOUNTER_RULES = `- encounters: só se a cena tiver um. ${NAME} type: social, exploration, investigation ou combat. participants: who é o código, ou o nome da criatura como nos livros de regras, no singular; três goblins são um item com count 3. objective: o que cada lado quer. terrain: o lugar e o que dá para usar nele. checks: testes prováveis, com a dificuldade e o que muda se falhar. strategies: como agem. escape: quando e como fogem. surrender: que acordo aceitam. effects: o que muda depois, conforme acabar.`
const REWARD_RULES = `- rewards: tesouros, itens e documentos. ${NAME} text: o que é e onde está; num documento, o que está escrito. items: who é o código ou o nome do item como nos livros. type: treasure (objeto de valor ou comum), special (mágico ou importante para a história), document (carta, mapa, bilhete) ou narrative (favor, título, contato: algo que não se carrega). coins: moedas de platina, ouro, electro, prata e cobre; null quando não houver.`

export const sceneInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        intro(own, freedom),
        `Escreva o roteiro da cena pedida.
${SEGMENTS}
${REFS}
${JSON_ONLY} Formato:
{"aloud":[],"development":[],"npcs":[${NPC}],"clues":[${CLUE}],"encounters":[${ENCOUNTER}],"rewards":[${REWARD}],"pace":[],"alternatives":[{"title":"","text":[]}],"notes":[]}
- aloud: o que o mestre lê em voz alta ao começar a cena, em 1 ou 2 trechos: só o que os personagens percebem. Nunca revele segredo, nome que eles não conhecem, intenção oculta nem nada de <so_o_mestre_sabe> ou que só o mestre saiba de <fichas_da_campanha>.
- development: como a cena começa, o que muda enquanto ela corre e como pode terminar.
${NPC_RULES}
${CLUE_RULES} Use as de <pistas_da_cena>.
${ENCOUNTER_RULES}
${REWARD_RULES}
- pace: como acelerar se o tempo apertar e o que esticar se sobrar.
- alternatives: o que fazer se os jogadores pularem a cena ou tentarem outra coisa.
- notes: lembretes privados do mestre, só se houver.
- ${IS} Não traga de volta o que está em <fora>. Não repita o que é de outra cena.`,
    )
export interface SceneInput extends Sliced {
    list: string
    /** Todas as cenas, em ordem. */
    outline: string
    scene: string
    clues: string
    existing: string
    out: readonly string[]
    guidance: string
}
export const scenePrompt = (context: PrepContext, facts: Context, input: SceneInput) =>
    join(contextBlocks(context), fenced("cenas", input.outline), fenced("lista", input.list), fenced("cena_pedida", input.scene), fenced("pistas_da_cena", input.clues), known(input.existing), refused(input.out), guided(input.guidance), footer(facts), sliced(input))

export const clueWaysInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        intro(own, freedom),
        `As pistas de <pedidos> só têm um caminho. Escreva outras formas de descobrir cada uma nesta sessão, que continuem valendo se o grupo perder a que já existe.
${SEGMENTS}
${REFS}
${JSON_ONLY} Formato: {"clues":[{"code":"X1","ways":[{"text":"","cites":[],"invented":false,"via":null,"scene":null}]}]}
- via: código de quem ou do que leva à pista, diferente dos que já estão nela; null se ninguém.
- scene: código da cena em que isso acontece.`,
    )
export const clueWaysPrompt = (context: PrepContext, facts: Context, input: { list: string; outline: string; wanted: readonly string[] }) =>
    join(contextBlocks(context), fenced("cenas", input.outline), fenced("lista", input.list), fenced("pedidos", input.wanted.join("\n")), footer(facts))

/* ------------------------------------------------------------------ começo e fim */

/** Só recebe o que o grupo inteiro já sabe: nem o contexto da sessão, nem a lista de registros, nem as notas entram aqui. */
export const recapInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        own,
        DATA_ONLY,
        `Escreva a recapitulação que o mestre lê para os jogadores no começo da sessão, com o que está em <fatos>, em até 4 trechos curtos, do mais antigo ao mais recente, terminando em onde o grupo parou. Use só o que está ali: não deduza, não explique e não antecipe nada.${freedom === "free" ? " O tom pode ser dramático." : ""}
${SEGMENTS}
${JSON_ONLY} Formato: {"recap":[${TRECHO}]}`,
    )
export const recapPrompt = (facts: Context, party: string, now: { current: string; guidance: string } = { current: "", guidance: "" }) => join(fenced("grupo", party), fenced("texto_atual", now.current), guided(now.guidance), fenced("fatos", factRows(facts.facts)))

export const frameInstructions = (own: string, freedom: StructureFreedom) =>
    join(
        intro(own, freedom),
        `As cenas de <cenas> já estão prontas. Escreva o começo e o fim da sessão e as oportunidades para os personagens dos jogadores.
${SEGMENTS}
${REFS}
${JSON_ONLY} Formato:
{"resume":[],"opening":[],"notes":[],"spotlights":[{"character":"P1","scene":"S1","text":[]}],"endings":[{"title":"","text":[]}],"hooks":[{"title":"","text":[]}]}
- resume: onde o grupo está, o que ficou pendente e o que o mestre precisa ter à mão, só para ele.
- opening: como a sessão começa e o que põe o grupo em movimento.
- notes: segredos em jogo e o que não esquecer, só para o mestre.
- spotlights: até 4 chances de um personagem brilhar, ligadas à história dele, primeiro para quem está marcado como “pouco presente”. É uma oportunidade, nunca uma decisão por ele.
- endings: 2 ou 3 pontos em que dá para encerrar a noite, inclusive um para se o tempo acabar antes.
- hooks: 1 a 3 ganchos para a próxima sessão, sem decidir o que o grupo fará.`,
    )
export const framePrompt = (context: PrepContext, facts: Context, input: { list: string; outline: string; characters: string; out: readonly string[]; guidance: string } & Sliced) =>
    join(contextBlocks(context), fenced("cenas", input.outline), fenced("personagens_dos_jogadores", input.characters), fenced("lista", input.list), refused(input.out), guided(input.guidance), footer(facts), sliced(input))

/* ------------------------------------------------------------------ um trecho só */

const SHAPES = {
    npc: [NPC, NPC_RULES],
    clue: [CLUE, CLUE_RULES],
    encounter: [ENCOUNTER, ENCOUNTER_RULES],
    reward: [REWARD, REWARD_RULES],
    text: ['{"title":"","text":[]}', "- text: até 6 trechos."],
} as const
export type RewriteShape = keyof typeof SHAPES
const MODES: Record<PrepRewrite, string> = {
    redo: "Escreva de novo o trecho pedido, seguindo a orientação do mestre.",
    deepen: "Aprofunde o trecho pedido: acrescente detalhes úteis na mesa, sem mudar nem repetir o que já está nele.",
    alternative: "Escreva uma alternativa ao trecho pedido: outra ideia que sirva ao mesmo propósito na cena.",
}
const ALOUD = "Este trecho é lido aos jogadores: nunca revele segredo, intenção oculta nem nada de <so_o_mestre_sabe> ou que só o mestre saiba de <fichas_da_campanha>."
export const rewriteInstructions = (own: string, freedom: StructureFreedom, shape: RewriteShape, mode: PrepRewrite, aloud: boolean) =>
    join(intro(own, freedom), `${MODES[mode]} Não contradiga o resto do roteiro. Use até ${shape === "text" ? L.text : L.field} caracteres em cada texto.${aloud ? ` ${ALOUD}` : ""}\n${SEGMENTS}\n${REFS}\n${JSON_ONLY} Formato: ${SHAPES[shape][0]}\n${SHAPES[shape][1]}`)
export const rewritePrompt = (context: PrepContext, facts: Context, input: { kind: PrepBlockKind; title: string; current: string; outline: string; list: string; guidance: string }) =>
    join(contextBlocks(context), fenced("cenas", input.outline), fenced("lista", input.list), `Trecho: ${PREP_BLOCK_LABELS[input.kind]}${input.title ? ` — ${line(input.title)}` : ""}`, fenced("texto_atual", input.current), guided(input.guidance), footer(facts))
