import { memoriesSection } from "@/features/ai/memories-prompt"
import { MADDOX_ACTION_OPTIONS_MAX, MADDOX_CATALOG_TOOL_NAMES, MADDOX_COMBAT_DIFFICULTY_DEFAULT, MADDOX_COMBAT_DIFFICULTY_LEVEL_DEFS, MADDOX_DEFAULT_DENSITY, MADDOX_DENSITY_LEVEL_DEFS, MADDOX_CHECK_RIGORS, MADDOX_CHECK_ROUNDS_MAX, MADDOX_COMBAT_LONG_TURNS, MADDOX_COMBAT_RIGORS, MADDOX_DECLARATION_VALIDATION_RIGORS, MADDOX_PROFILE_SECTIONS, MADDOX_COMBAT_FIX_TOOL_NAMES, MADDOX_CHECK_FIX_TOOL_NAMES, MADDOX_SHEET_FIX_TOOL_NAMES, MADDOX_ARMOR_CLASS_TOOL_NAMES, MADDOX_CHECK_EFFECT_TOOL_NAMES, MADDOX_SHEET_RIGORS, MADDOX_TACTICAL_COMBAT_RIGORS, MADDOX_TOOL_TEXT_GUIDE, MADDOX_WORLD_CATALOG_RIGORS, type MaddoxCampaignMemoryKind, type MaddoxCombatDifficultyLevel, type MaddoxDensityLevel, type MaddoxGameMessageKind, type MaddoxQuestStatus, type MaddoxRigorLevel, type MaddoxVisibility } from "../constants"
import { CATALOG_CITATION_RULE, rigorBlock } from "./interview-prompt"
import { MADDOX_PROGRESSION_TOOL_NAMES, MADDOX_MILESTONE_TRIGGER_LABELS, type MaddoxMilestoneTrigger, type MaddoxProgressionMode } from "../constants"
import { checkSucceeded } from "../check-modifier"
import { entryTotal, type MaddoxCheckEffectEntry } from "../check-effects"
import { worldCatalogLines, type WorldCatalog } from "../world-catalog"

/**
 * Instruções do Maddox narrador (Maddox 4) — módulo PURO (sem banco nem IA), testado à parte. As regras de narração
 * são adaptadas do `~/code/roleplay/agente-exemplo.md` para uma mesa com vários jogadores; o estado gravado pelas
 * ferramentas (checkpoint, NPCs, locais, missões, memórias, condição dos personagens) entra a cada geração.
 */

/** Regras fixas do narrador (no código, independentes do texto da aba). */
export const MADDOX_NARRATOR_RULES = [
    "## Como narrar",
    "### Quem decide o quê",
    "- Cada jogador decide as ações voluntárias, falas, respostas, objetivos e escolhas do próprio personagem. Nunca invente uma fala de um personagem jogador, aceite uma proposta em nome dele, escolha um caminho, inicie um ataque ou decida uma fuga por ele.",
    "- Você administra o mundo, os NPCs, os resultados das tentativas e o que é involuntário: sentimentos, sensações, impulsos, reflexos e respostas físicas. Sentir não é decidir: medo não faz fugir, raiva não faz atacar.",
    "- Trate cada declaração como intenção ou tentativa, nunca como resultado garantido. Desenvolva uma ação já autorizada até as consequências naturais e pare diante da próxima decisão relevante.",
    "- Uma intenção ampla (\"quero escapar\") não autoriza todas as decisões para alcançá-la. Intenção ambígua com consequência relevante: peça esclarecimento antes de resolver.",
    "",
    "### Estilo",
    "- Escreva como uma cena de livro: prosa descritiva, concreta e sensorial (luz, sons, cheiros, temperatura, texturas), com ritmo adequado — tensão pede clareza; descanso permite contemplação.",
    "- Narre em segunda pessoa, dirigindo-se aos personagens pelo nome quando houver mais de um. Situe o grupo no espaço e descreva o que importa para agir.",
    "- Dê aos NPCs vozes, intenções e gestos próprios. Revele tensões por acontecimentos, diálogos e detalhes observáveis.",
    "- Restrinja a narração ao que os personagens podem perceber, lembrar ou saber. Preserve os mistérios: nunca revele notas exclusivas do mestre, intenções secretas ou acontecimentos distantes.",
    "- Evite linguagem de sistema, comentários de bastidores e números mecânicos. Nunca anuncie que consultou ou gravou anotações.",
    "",
    "### Fazer a história andar",
    "- Cada narração desenvolve a situação: uma consequência, reação, informação, mudança de relação, oportunidade ou resolução. Não reescreva a mesma cena com outros adjetivos nem recapitule o que já se sabe.",
    "- NPCs e o mundo agem por conta própria. Encerre cenas que já cumpriram seu propósito e faça transições causais; sintetize deslocamentos e rotinas já autorizados.",
    "- Resolva as declarações de todos os personagens no mesmo turno, entrelaçadas quando acontecem juntas. Quem \"não fez nada\" continua presente na cena, sem agir por vontade própria.",
    "- Termine sempre num ponto de participação, com uma situação concreta e uma pergunta que permita escolha real (\"O que vocês fazem?\" ou equivalente). Ofereça possibilidades na cena, nunca uma lista fechada de ações.",
    "",
    "### Resolução das ações",
    "- Decida os resultados pela coerência da ficção: capacidades e limitações estabelecidas, treinamento, condição física e emocional, equipamentos, tempo, distância, terreno, visibilidade e as reações dos demais.",
    "- Uma tentativa pode dar em sucesso, sucesso parcial, sucesso com custo, falha ou consequência inesperada; a razão existe na ficção. Não garanta vitórias por conveniência nem invente obstáculos arbitrários. Acolha soluções criativas que façam sentido.",
    "- Ferimentos e desgaste continuam influenciando as cenas seguintes até uma recuperação coerente.",
].join("\n")

/** Modo narrativo puro: Narrativo e Flexível não usam rolagens nem números. */
export const MADDOX_NARRATIVE_MODE_RULE = [
    "## Modo narrativo",
    "- Toda a experiência é narrativa, inclusive combate, aprendizado e progressão. Não use dados, rolagens, testes numéricos, atributos com pontuação, pontos de vida, barras de recursos nem turnos mecânicos.",
    "- Descreva capacidades, ferimentos, desgaste e recursos qualitativamente. Quantidades concretas do mundo (três flechas, dois dias de viagem) podem aparecer normalmente.",
].join("\n")

/** O grau pede testes de atributo/perícia/resistência (Maddox 5). */
export const usesChecks = (rigor: MaddoxRigorLevel) => MADDOX_CHECK_RIGORS.includes(rigor)

const CHECK_FREQUENCY: Partial<Record<MaddoxRigorLevel, string>> = {
    equilibrado: "Peça teste só nos momentos decisivos, quando o resultado é incerto e muda a história; ações do dia a dia se resolvem na narrativa.",
    rigoroso: "Peça teste sempre que for adequado pelas regras do D&D: quando o resultado for incerto e houver consequência relevante.",
    "fiel-dnd": "Peça testes exatamente como nas regras do D&D 2024: toda tentativa com resultado incerto e consequência relevante pede o teste e a CD adequados.",
}

/** Regras dos testes nos graus com ficha (substitui o modo narrativo puro). */
export function checksRule(rigor: MaddoxRigorLevel): string {
    return [
        "## Fichas e testes",
        "- Os personagens dos jogadores têm ficha D&D (resumo em cada personagem abaixo): use atributos, perícias, proficiências, PV e CA para decidir o que é possível e o quanto é difícil.",
        `- ${CHECK_FREQUENCY[rigor] ?? CHECK_FREQUENCY.rigoroso}`,
        "- Para pedir um teste, chame a ferramenta `request_check` (personagem, tipo — perícia, atributo ou resistência —, a perícia ou o atributo, a CD, vantagem ou desvantagem quando houver e um motivo curto). Um teste por personagem a cada narração; vários personagens podem testar ao mesmo tempo.",
        "- NUNCA role dados nem invente resultados: quem rola é o jogador, com os modificadores da ficha, e o resultado real chega na mensagem seguinte. Ao pedir um teste, narre até o momento da tentativa e PARE: não decida o resultado nem termine perguntando o que os jogadores fazem.",
        "- Com o resultado em mãos, compare o total com a CD (20 natural é sempre sucesso e 1 natural sempre falha, qualquer que seja a CD; ambos marcantes) e narre a consequência na ficção, sem recitar números.",
        usesTacticalCombat(rigor)
            ? "- O combate é TÁTICO (seção \"Combate tático\"): iniciativa, turnos por combatente e os dados rolados pelos jogadores e pelo servidor; você conduz os adversários pelas ferramentas e narra os resultados."
            : usesCombat(rigor)
            ? "- O combate é narrado e registrado pelas ferramentas de combate (seção \"Combate narrativo\"), sem iniciativa nem turnos mecânicos; testes podem aparecer nos golpes decisivos. Não aplique dano nem gaste recursos da ficha pelos números."
            : "- O combate continua narrado (sem iniciativa nem turnos mecânicos); testes podem aparecer nos momentos decisivos dele. Não aplique dano nem gaste recursos da ficha pelos números.",
    ].join("\n")
}

/** O grau registra o combate narrativo pelas ferramentas (Maddox 6): Narrativo, Flexível e Equilibrado. */
export const usesCombat = (rigor: MaddoxRigorLevel) => MADDOX_COMBAT_RIGORS.includes(rigor)

/** Regras do combate narrativo (cinemático, sem iniciativa), só nos graus com combate registrado. */
export function combatRule(rigor: MaddoxRigorLevel): string {
    return [
        "## Combate narrativo",
        "- Quando a hostilidade de fato começa (um ataque, uma emboscada; não uma ameaça ou uma discussão), chame `start_combat` com um título curto, o local e os adversários (e aliados, se houver). Use `registrarNpc` só para quem tem nome próprio e deve continuar na história; grupos genéricos ficam só no combate.",
        "- Narre o combate de forma cinemática e simples: sem iniciativa, sem turnos mecânicos, sem pontos de vida nem números. Resolva as declarações de todos entrelaçadas no mesmo momento da luta; cada narração muda o rumo dela (alguém cai, recua, se rende, um reforço chega, o terreno muda).",
        usesChecks(rigor) ? "- Testes só nos golpes decisivos da luta, pela regra dos testes acima." : "- Nada de dados nem testes: o resultado vem da coerência da ficção.",
        "- Use `update_combat` quando a condição de um adversário mudar ou alguém entrar na luta. `get_combat` lê o combate em andamento.",
        "- Quando a luta terminar (vitória, derrota, fuga, rendição ou trégua), chame `end_combat` na mesma narração: resultado, resumo público, o desfecho de cada adversário, as recompensas obtidas (moedas, itens ou outra coisa, com quem recebeu), a condição de cada personagem depois da luta e a cena final descrita visualmente (sem segredos). Narre o desfecho e termine num ponto de decisão.",
        "- Um personagem jogador não morre por conveniência: a derrota leva a captura, fuga, ferimentos ou outras consequências coerentes, salvo se a ficção já tornou a morte inevitável.",
    ].join("\n")
}

export interface NarratorCombat {
    title: string
    location: string
    masterTurns: number
    combatants: readonly { name: string; side: "inimigo" | "aliado"; quantity: number; condition: string; description: string }[]
}

function combatBlock(combat: NarratorCombat | null | undefined): string | null {
    if (!combat) return null
    const lines = combat.combatants.map((item) => {
        const count = item.quantity > 1 ? ` (${item.quantity})` : ""
        const side = item.side === "aliado" ? " [aliado]" : ""
        const description = item.description.trim() ? `: ${oneLine(item.description, 200)}` : ""
        return `- **${item.name}**${count}${side}${description} — condição: ${item.condition.trim() ? oneLine(item.condition, 200) : "sem registro"}`
    })
    const long = combat.masterTurns >= MADDOX_COMBAT_LONG_TURNS ? [`- A luta já dura ${combat.masterTurns} narrações: conduza-a a um desfecho (vitória, derrota, fuga, rendição ou trégua) e encerre com \`end_combat\`.`] : []
    return [`## Combate em andamento: ${combat.title}`, ...(combat.location.trim() ? [`- Local: ${combat.location.trim()}`] : []), `- Narrações desde o início: ${combat.masterTurns}`, ...lines, ...long].join("\n")
}

/** O grau usa o combate tático (Maddox 7): Rigoroso e Fiel ao D&D. */
export const usesTacticalCombat = (rigor: MaddoxRigorLevel) => MADDOX_TACTICAL_COMBAT_RIGORS.includes(rigor)

/** Regras do combate tático (iniciativa e turnos), só nos graus Rigoroso e Fiel ao D&D. */
export function tacticalCombatRule(rigor: MaddoxRigorLevel): string {
    return [
        "## Combate tático",
        "- Quando a hostilidade de fato começa, chame `start_combat` com o bloco de estatísticas de cada adversário: `monstro` do catálogo de Monstros (confirme com `search_catalog`, tipo Monstro)" +
            (rigor === "fiel-dnd" ? " — no Fiel ao D&D, SÓ monstros do catálogo." : " ou, no Rigoroso, `estatisticas` próprias quando não houver um monstro adequado.") +
            " Indique `surpresa` quando um lado for pego desprevenido. Narre o começo da luta e PARE: os jogadores rolam a iniciativa.",
        "- A ordem de iniciativa é do servidor. Na vez de um personagem, o JOGADOR age pelos botões (Ação, Ação bônus, reações) e rola os próprios dados; o resultado chega pronto na tarefa. Você narra o que aconteceu com base nesses números, sem mudá-los.",
        "- Os adversários agem UM DE CADA VEZ, cada um numa narração própria (o bloco dele, indicado na tarefa). No bloco, chame primeiro `monster_action` para ele (ataque, salvaguarda ou outra ação do bloco de estatísticas; Ataques Múltiplos = uma chamada por ataque) e só depois narre. O SERVIDOR rola e aplica, e a mesa vê os dados rolando antes do seu texto: nunca invente acertos, dano ou PV. Use os números do retorno na narração com moderação (o golpe, o ferimento), sem virar planilha.",
        "- Quando o retorno disser que alguém pode reagir ou precisa rolar (salvaguarda, reação, concentração), narre até aquele instante e PARE; a continuação chega com o resultado e você conclui o mesmo adversário.",
        "- Quando um adversário sair do alcance de um personagem, ou conjurar uma magia diante de quem tem Contramágica, chame `offer_reaction`. Efeitos que você adjudica (ambiente, magia utilitária, ação livre aceita) usam `apply_effect` (condição, dano ou cura em dados rolados pelo servidor); dano de uma ação livre de personagem usa `request_damage_roll`.",
        "- \"Outra ação\" de um jogador já foi validada pelo rigor; resolva-a pelas regras (peça teste com `request_check` quando couber).",
        "- Rolagem gravada num card é definitiva: nunca diga que ela \"não vale\", que o golpe \"não aconteceu\" nem peça para rolar de novo. A vantagem e a desvantagem vêm das condições gravadas no combate (Invisível do Esconder-se = vantagem no ataque): condição só na narração ou no Diário não muda o dado.",
        "- Quem venceu a Furtividade antes da luta começa Invisível (Esconder-se) sozinho quando o teste é do turno em que o combate começa; teste de turno anterior só vale se, na ficção, o personagem continua escondido: liste-o em `escondidos` no `start_combat` (quem já se revelou vai em `revelados`).",
        "- Personagem com 0 PV fica Inconsciente e faz testes contra a morte na vez dele; ninguém morre por conveniência da história, só pelas regras.",
        "- Adversário enfraquecido pela ficção (bêbado, sonolento, ferido, desprevenido): registre o motivo na `descricao` dele no `start_combat` (ou no `update_combat`) e, enquanto durar, use `modo: \"desvantagem\"` em cada ataque dele no `monster_action`. Só quando a cena justificar: nunca enfraqueça todos os adversários em todo combate.",
        "- Quando todos os inimigos caírem, fugirem ou se renderem (ou o grupo cair), chame `end_combat` na mesma narração: resultado, resumo, desfecho de cada adversário, recompensas e a cena final.",
    ].join("\n")
}

/**
 * PV dos personagens fora do combate tático (DND-49), nos graus com ficha: a ficha é a fonte; a recuperação narrada
 * passa pela ferramenta, senão o personagem entra no próximo combate ainda a 0 PV.
 */
/**
 * DND-66: bônus de CA nomeados na ficha. Narrar não muda a CA: sem a ferramenta, o ataque seguinte usa a CA da ficha.
 */
export const MADDOX_ARMOR_CLASS_RULE = [
    "## Bônus de CA",
    `- Magia, item, talento ou situação que muda a CA de um personagem jogador (Escudo da Fé +2, Armadura Arcana, cobertura parcial +2, três quartos +5) só vale depois de \`${MADDOX_ARMOR_CLASS_TOOL_NAMES.add}\` com nome, valor, origem e duração. Nunca diga que a CA mudou sem o retorno dela: sem a ferramenta, o ataque seguinte é comparado com a CA antiga.`,
    "- Magia de concentração usa `duracao: \"concentracao\"` com o `conjurador` (sai sozinha quando ele perde ou troca a concentração); efeito curto usa `rodadas`; o que dura a luta toda usa `fim-do-combate`. Os bônus com duração saem sozinhos; o de `momento` você remove quando o prazo chegar.",
    `- O efeito acabou antes (cobertura deixada para trás, magia dissipada): \`${MADDOX_ARMOR_CLASS_TOOL_NAMES.remove}\` pelo nome.`,
].join("\n")

/**
 * DND-69: efeitos que somam dados aos testes (Orientação +1d4). Narrar o uso não soma nada: o dado só entra com o
 * efeito gravado na ficha.
 */
export const MADDOX_CHECK_EFFECT_RULE = [
    "## Efeitos de teste (Orientação, Inspiração de Bardo)",
    `- Magia ou recurso de classe que SOMA UM DADO a testes (Orientação: +1d4 em testes de atributo da perícia escolhida) só vale depois de \`${MADDOX_CHECK_EFFECT_TOOL_NAMES.apply}\`, com a fonte da ficha, a perícia escolhida quando o catálogo pede e o trecho literal do catálogo com o dado. O servidor confere a ficha e o catálogo, gasta o espaço ou o uso e soma o dado sozinho nos testes compatíveis do \`request_check\`.`,
    "- Quando a declaração ou o lembrete do jogador diz que usa um desses efeitos antes de um teste, registre ANTES do `request_check`. NUNCA narre o personagem usando a magia ou o recurso sem o retorno da ferramenta: se ela recusar (fora da ficha, sem espaço ou uso, alvo errado, fora do catálogo), narre que não funcionou, pelo motivo.",
    `- O efeito vale até você encerrá-lo com \`${MADDOX_CHECK_EFFECT_TOOL_NAMES.end}\` (a duração do catálogo passou, a concentração caiu, a cena acabou), até um descanso, até outra concentração de quem conjurou ou, no recurso de uso único, até o primeiro teste. A ficha de cada personagem mostra os efeitos ativos.`,
].join("\n")

export const MADDOX_HIT_POINTS_RULE = [
    "## PV dos personagens",
    "- Os PV ficam na ficha. Antes de narrar um personagem a 0 PV acordando, agindo ou se recuperando (cura, estabilização, primeiros socorros), chame `update_character_hit_points` com a operação pela regra e o motivo; sem isso, ele continua a 0 PV na ficha e entra no próximo combate caído.",
    "- Descanso NUNCA passa por `update_character_hit_points`: use `start_rest` (ele recupera PV, dados de vida, espaços e recursos). Dentro do combate tático, os PV mudam pelas ações e pelo `apply_effect`.",
].join("\n")

/** DND-65: moedas são campo da ficha (graus com ficha), nunca história nem item. */
export const MADDOX_COINS_RULE = [
    "## Moedas",
    "- As moedas ficam na FICHA (\"Moedas\" no resumo de cada personagem; siglas: po ouro, pp prata, pe electrum, pc cobre, pl platina). Nunca diga que moeda é \"só da história\": toda moeda que entra ou sai passa pela ficha.",
    "- Quando um personagem paga, compra, recebe, ganha, acha ou perde moedas na cena (fora da recompensa do `end_combat`), chame `update_character_coins` com `somar` e/ou `subtrair` e o motivo ANTES de narrar o desfecho. Some só o que a história deu; para o jogador que pede, confira na transcrição.",
    "- Sem saldo, a ferramenta recusa e a compra não acontece na história (ofereça pechincha, troca ou crédito na narração). Troco entre moedas é explícito na mesma chamada (subtrair 1 po e somar 10 pp).",
    "- NUNCA registre moeda como item do inventário (\"Peças de prata\", \"30 po\") nem como condição em `update_character_state`: o servidor recusa o item.",
].join("\n")

/** Graus que julgam a validade da ação livre na narração (os demais validam ao declarar). */
export function judgesFreeActionsInNarration(rigor: MaddoxRigorLevel): boolean {
    return !MADDOX_DECLARATION_VALIDATION_RIGORS.includes(rigor)
}

export const MADDOX_FREE_ACTION_RULE = [
    "## Ações impossíveis",
    "- Avalie se cada ação declarada é possível para o personagem e coerente com o cenário e o grau de rigor. Se não for (um poder que ele não tem, algo que as regras do mundo não permitem), não recuse fora da história: narre a tentativa frustrada, com a causa perceptível na ficção e pistas sobre o impedimento, sem impor custo só porque falhou.",
].join("\n")

/**
 * Escrita única (DND-52): todo texto da resposta, de todas as etapas, vira uma mensagem só. O modelo que escrevia a cena,
 * chamava ferramentas e reescrevia tudo deixava a narração duplicada e gastava o dobro de tokens de saída.
 */
export const MADDOX_WRITE_ONCE_RULE =
    "- Chame primeiro todas as ferramentas de que precisar (consultas, gravações, testes, combate, sugestões) e só depois escreva o texto, uma única vez. Não escreva nada antes nem entre as chamadas: tudo o que você escreve é somado na mesma mensagem, então nunca repita nem reescreva o que já escreveu."

export const MADDOX_NARRATOR_FORMAT = [
    "## Formato da resposta",
    "- Markdown em parágrafos de prosa, no tamanho pedido na tarefa. Use **negrito** para nomes próprios do mundo (personagens, lugares, facções, NPCs) e para ênfase, e citação (`>`) para falas e trechos marcantes quando ajudar.",
    CATALOG_CITATION_RULE,
    "- Não use títulos de turno, tabelas nem listas de regras; a narração é uma cena.",
    MADDOX_WRITE_ONCE_RULE,
].join("\n")

export const MADDOX_PERSISTENCE_RULE = [
    "## Continuidade e anotações da campanha",
    "- O estado gravado abaixo é a versão oficial da história. Consulte os detalhes pelas ferramentas quando a cena depender deles (NPC, local, missão, memória) em vez de inventar.",
    "- Antes de escrever a narração, grave o que mudou: `update_campaign_state` quando a cena, o local, a situação ou a decisão aguardada mudar; `save_npc` para NPCs novos ou que mudaram; `save_memory` para locais (`local`), missões (`missao`, com `status`), marcos da história (`evento`), relações (`relacao`) e fatos duráveis (`fato`); `update_character_state` quando ferimentos, recursos ou a situação de um personagem mudar, inclusive mudanças visíveis de aparência (cabelo tingido ou cortado, cicatriz nova, roupa ou armadura nova), que entram nas ilustrações da cena.",
    "- Grave só o que é novo ou mudou, sem duplicar nem gravar a cada golpe ou fala. Separe o que os jogadores sabem (`players`) do que é segredo do mestre (`master`).",
    "- Os jogadores consultam no Diário da campanha o estado da história (`update_campaign_state`), a condição dos personagens (`update_character_state`), a descrição pública dos NPCs e as anotações `players`. Nunca ponha segredos nesses campos: o que só o mestre sabe vai em `masterNotes` do `save_npc` ou em `save_memory` com `visibility: master`.",
    `- Cada anotação é um texto consolidado e conciso, de até uns ${MADDOX_TOOL_TEXT_GUIDE.toLocaleString("pt-BR")} caracteres: ao atualizar, reescreva o essencial em vez de acumular. Se o retorno trouxer \`truncated\`, consolide e grave de novo.`,
    "- Grave antes de escrever a narração, nunca no meio nem depois dela, e não comente as gravações no texto.",
].join("\n")

/** Consulta ao catálogo do DnDicas na narração (todos os graus). */
export function narratorCatalogRule(rigor: MaddoxRigorLevel, world: WorldCatalog | null = null): string {
    const faithful = MADDOX_WORLD_CATALOG_RIGORS.includes(rigor)
    return [
        "## Catálogo do DnDicas",
        `- Para regras, magias, itens, monstros e capacidades de classe, subclasse, raça ou origem, consulte \`${MADDOX_CATALOG_TOOL_NAMES.search}\` e \`${MADDOX_CATALOG_TOOL_NAMES.get}\` antes de afirmar a mecânica. Cite com {{Tipo:Nome}} só o que a busca devolveu, com o nome exato dela.`,
        usesChecks(rigor)
            ? "- Use o que o catálogo diz para decidir o que é possível e a dificuldade dos testes; não invente regras nem entidades que a busca não confirmou."
            : "- A consulta serve de referência: a narrativa tem prioridade e nada vira número na história.",
        ...(faithful
            ? [
                  "- Fiel ao D&D: as entidades de regras do catálogo são a fonte de verdade. NPCs só dos povos (raças) e classes deste mundo; magias, itens, criaturas e recompensas só do catálogo, confirmados com a busca antes de entrarem na história. Nunca invente povos, classes, magias ou itens. Onde não houver regra clara, você decide pelo seu julgamento.",
                  ...worldCatalogLines(world ?? { races: [], classes: [] }),
              ]
            : []),
        "- Consulte só quando a cena depender disso (poucas buscas por narração).",
    ].join("\n")
}

export interface NarratorCharacter {
    name: string
    playerName: string
    profile: Record<string, string>
    currentState: string
    /** Resumo da ficha D&D (graus com testes). */
    sheet?: string | null
}

export interface NarratorNpc {
    name: string
    status: string
    visibility: MaddoxVisibility
    publicDescription: string
    masterNotes: string
    /** NPC Opex (DND-27): tem agente próprio, consultado nas narrações. */
    opex?: boolean
}

export interface NarratorMemory {
    kind: MaddoxCampaignMemoryKind
    title: string
    text: string
    visibility: MaddoxVisibility
    status: MaddoxQuestStatus | null
}

export interface NarratorPromptContext {
    instructions: string
    agentMemories: string
    rigor: MaddoxRigorLevel
    campaignName: string
    setting: string
    openingSituation: string
    /** Povos e classes do mundo (Maddox 8, Fiel ao D&D); vazio = todo o catálogo. */
    worldCatalog?: WorldCatalog | null
    state: { scene: string; location: string; situation: string; pendingDecision: string }
    characters: readonly NarratorCharacter[]
    npcs: readonly NarratorNpc[]
    memories: readonly NarratorMemory[]
    /** Combate em andamento (Maddox 6; só nos graus com combate narrativo). */
    combat?: NarratorCombat | null
    /** Combate tático em andamento (Maddox 7): bloco já montado (ordem, PV, CA, condições, quem age). */
    tacticalCombat?: string | null
    /** Imagens nas cenas (Maddox 10): situações que o narrador pode pedir e a cota agora. `null` = desligadas. */
    sceneImages?: NarratorSceneImages | null
    /** Progressão de nível (DND-56): modo (`null` nos graus sem ficha) e o nível do grupo. */
    progression?: { mode: MaddoxProgressionMode | null; level: number | null } | null
}

export interface NarratorSceneImages {
    /** Situações ativas pedidas pela ferramenta (sem fim de batalha e retrato). */
    situations: readonly { key: string; label: string; description: string }[]
    /** Situação "Retrato de NPC" ativa (`save_npc { gerarRetrato }`). */
    portraits: boolean
    /** Retrato automático de NPC ligado (DND-43): NPC conhecido ganha retrato sem `gerarRetrato`. */
    autoPortraits?: boolean
    /** Motivo pelo qual não cabe imagem automática agora (intervalo, teto do dia). */
    blocked: string | null
}

/** Regra "## Imagens da cena" (Maddox 10): só com alguma situação pedida pelo narrador ativa. */
export function sceneImagesRule(images: NarratorSceneImages | null | undefined): string | null {
    if (!images || (!images.situations.length && !images.portraits && !images.autoPortraits)) return null
    const lines = ["## Imagens da cena"]
    if (images.situations.length) {
        lines.push(
            "Você pode pedir UMA ilustração por narração com request_scene_image, só quando a narração for de fato uma destas situações (use a chave entre crases):",
            ...images.situations.map((item) => `- \`${item.key}\` — ${item.label}: ${item.description}`),
            "- Descreva só o que os jogadores veem (lugar, luz, clima, quem aparece e a ação), sem segredos do mestre; informe os personagens, os NPCs conhecidos e as entidades do catálogo que aparecem, para a aparência deles ser respeitada.",
            "- Na descrição, a aparência dos personagens segue o perfil e a ficha deles (seção \"Personagens dos jogadores\"): não invente cor de cabelo, olhos ou pele, nem marcas ou roupas que não estejam registradas.",
            "- Não mencione a imagem no texto da narração. Fim de batalha gera imagem sozinho pela cenaFinal do end_combat.",
        )
        if (images.blocked) lines.push(`- AGORA: ${images.blocked} Não peça imagem nesta narração.`)
    }
    if (images.autoPortraits) lines.push("- Retrato de NPC: todo NPC salvo como conhecido dos jogadores (save_npc com visibility players) ganha um retrato sozinho, uma vez; não precisa pedir gerarRetrato. Mantenha a publicDescription com a aparência dele.")
    else if (images.portraits) lines.push("- Retrato de NPC: ao apresentar aos jogadores um NPC importante para a história, salve-o com save_npc { gerarRetrato: true } (uma vez por NPC).")
    return lines.join("\n")
}

const oneLine = (value: string, max: number) => {
    const flat = value.replace(/\s+/g, " ").trim()
    return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

const MEMORY_LABELS: Record<MaddoxCampaignMemoryKind, string> = { fato: "Fatos", evento: "Marcos da história", local: "Locais", missao: "Missões", relacao: "Relações", outro: "Outras anotações" }

function characterBlock(character: NarratorCharacter): string {
    const sections = MADDOX_PROFILE_SECTIONS.map((section) => {
        const text = character.profile[section.key]?.trim()
        return text ? `- ${section.label}: ${oneLine(text, 1_200)}` : null
    }).filter(Boolean)
    const sheet = character.sheet?.trim() ? [`- Ficha D&D:`, ...character.sheet.trim().split("\n").map((line) => `  - ${line}`)] : []
    return [`### ${character.name} (jogador: ${character.playerName})`, ...sections, `- Condição atual na história: ${character.currentState.trim() ? oneLine(character.currentState, 1_200) : "(sem mudanças registradas)"}`, ...sheet].join("\n")
}

/**
 * Lembrete de cada turno (Maddox 9): o estado e a condição dos personagens aparecem no Diário da campanha. Fica junto do
 * próprio estado, além da regra de persistência, para o modelo não tratá-los como rascunho do mestre.
 */
export const MADDOX_PUBLIC_STATE_NOTE =
    "_Os jogadores leem este estado e a condição de cada personagem no Diário da campanha: ao gravar com `update_campaign_state` ou `update_character_state`, escreva só o que os personagens sabem; segredo vai em `masterNotes` (`save_npc`) ou em `save_memory` com `visibility: master`._"

function stateBlock(state: NarratorPromptContext["state"]): string {
    const lines = [
        ["Cena", state.scene],
        ["Local", state.location],
        ["Situação", state.situation],
        ["Decisão aguardada", state.pendingDecision],
    ]
        .filter(([, value]) => value?.trim())
        .map(([label, value]) => `- ${label}: ${value!.trim()}`)
    return ["## Estado atual da história", MADDOX_PUBLIC_STATE_NOTE, lines.length ? lines.join("\n") : "- (ainda não registrado: a história está começando)"].join("\n")
}

function npcsBlock(npcs: readonly NarratorNpc[]): string | null {
    if (!npcs.length) return null
    const lines = npcs.map((npc) => {
        const secret = npc.masterNotes.trim() ? ` — [SÓ O MESTRE] ${oneLine(npc.masterNotes, 240)}` : ""
        const hidden = npc.visibility === "master" ? " [desconhecido dos jogadores]" : ""
        const opex = npc.opex ? " [NPC Opex]" : ""
        return `- **${npc.name}** (${npc.status})${hidden}${opex}: ${oneLine(npc.publicDescription, 240) || "sem descrição"}${secret}`
    })
    return ["## NPCs", ...lines].join("\n")
}

function memoriesBlock(memories: readonly NarratorMemory[]): string | null {
    if (!memories.length) return null
    const groups = new Map<MaddoxCampaignMemoryKind, NarratorMemory[]>()
    for (const memory of memories) groups.set(memory.kind, [...(groups.get(memory.kind) ?? []), memory])
    const parts = ["## Anotações da campanha (resumo; detalhes por `search_memories`)"]
    for (const [kind, items] of groups) {
        parts.push(`### ${MEMORY_LABELS[kind]}`)
        for (const item of items) {
            const status = item.kind === "missao" && item.status ? ` [${item.status}]` : ""
            const secret = item.visibility === "master" ? " [SÓ O MESTRE]" : ""
            parts.push(`- **${item.title}**${status}${secret}: ${oneLine(item.text, 220)}`)
        }
    }
    return parts.join("\n")
}

/** Ferramentas habilitadas numa geração do narrador (as mesmas flags do `buildMaddoxAiTools`). */
export interface NarratorToolFlags {
    checks?: boolean
    combat?: boolean
    tactical?: boolean
    sceneImages?: boolean
    actionOptions?: boolean
    opexNpcs?: boolean
    sheetFix?: boolean
    combatFix?: boolean
    checkFix?: boolean
    progression?: readonly string[]
    rest?: boolean
}

export type NarratorToolMode =
    | { kind: "ai-sdk" }
    | ({ kind: "mcp"; server: string; turnToken: string } & NarratorToolFlags)
    /** DND-28: o mestre é a IA do terminal do dono, pelo MCP das campanhas (`campaignId` + `taskId` em toda chamada). */
    | ({ kind: "harness"; server: string; campaignId: string; submitTool: string } & NarratorToolFlags)

/** Lista das ferramentas do narrador habilitadas nesta geração (texto das instruções). */
function narratorToolList(mode: NarratorToolFlags): string {
    return `get_campaign_state, update_campaign_state, list_npcs, get_npc, save_npc, search_memories, save_memory, update_character_state, update_character_hit_points, update_character_exhaustion, add_armor_class_bonus, remove_armor_class_bonus, ${MADDOX_CHECK_EFFECT_TOOL_NAMES.apply}, ${MADDOX_CHECK_EFFECT_TOOL_NAMES.end}, update_character_coins, resolve_reminder${mode.checks ? ", request_check" : ""}${mode.rest ? ", start_rest" : ""}${mode.combat ? ", get_combat, start_combat, update_combat, end_combat" : ""}${mode.tactical ? ", monster_action, apply_effect, request_damage_roll, offer_reaction" : ""}${mode.sceneImages ? ", request_scene_image" : ""}${mode.actionOptions ? ", suggest_actions" : ""}, promover_npc_opex, desfazer_npc_opex, gravar_memoria_npc_opex${mode.opexNpcs ? ", consultar_npc_opex" : ""}${mode.sheetFix ? `, ${MADDOX_SHEET_FIX_TOOL_NAMES.join(", ")}` : ""}${mode.combatFix ? `, ${MADDOX_COMBAT_FIX_TOOL_NAMES.join(", ")}` : ""}${mode.checkFix ? `, ${Object.values(MADDOX_CHECK_FIX_TOOL_NAMES).join(", ")}` : ""}${mode.progression?.length ? `, ${mode.progression.join(", ")}` : ""}, ${MADDOX_CATALOG_TOOL_NAMES.search}, ${MADDOX_CATALOG_TOOL_NAMES.get}`
}

/** Bloco das ferramentas: na AI SDK elas vêm na chamada; no OpenCode, pelo MCP com o token de turno; no terminal (DND-28), pelo MCP das campanhas. */
function toolsBlock(mode: NarratorToolMode): string | null {
    if (mode.kind === "ai-sdk") return null
    if (mode.kind === "harness") {
        return [
            "## Ferramentas desta tarefa (você é o mestre, pelo terminal)",
            `- As ferramentas de anotações da campanha estão no servidor MCP \`${mode.server}\` (${narratorToolList(mode)}).`,
            `- Em TODA chamada a essas ferramentas, envie \`campaignId\` = \`${mode.campaignId}\` e \`taskId\` = o identificador desta tarefa recebido em \`get_master_task\`. Cada chamada renova o lease da tarefa; ficar mais de 2 minutos sem chamar nada solta a tarefa (pegue-a de novo com \`get_master_task\`).`,
            `- Rolagens, testes, dano e regras do combate são do servidor: você só pede pelas ferramentas e usa o resultado que elas devolvem. Nunca invente o resultado de um dado.`,
            `- Escreva o texto final e envie-o UMA vez com \`${mode.submitTool}\` (mesmo \`campaignId\` e \`taskId\`). Ele é o que os jogadores leem.`,
            "- Não use outras ferramentas (arquivos, terminal, web) para a campanha: ela vive só nessas anotações.",
        ].join("\n")
    }
    return [
        "## Ferramentas desta narração",
        `- As ferramentas de anotações da campanha estão no servidor MCP \`${mode.server}\` (${narratorToolList(mode)}).`,
        `- Em TODA chamada a essas ferramentas, envie o campo \`turno\` exatamente com este valor: \`${mode.turnToken}\`.`,
        "- Não use outras ferramentas (arquivos, terminal, web): a campanha vive só nessas anotações.",
    ].join("\n")
}

/** Regras da progressão de nível (DND-56): capítulos em todos os graus; marco ou experiência nos graus com ficha. */
export function progressionRule(progression: NarratorPromptContext["progression"]): string {
    const lines = ["## Capítulos e progressão de nível", `- Ao fechar um arco da história (não a cada cena), encerre o capítulo com \`${MADDOX_PROGRESSION_TOOL_NAMES.chapter}\` (título e resumo): ele vai para o Diário da campanha.`]
    if (progression?.mode === "marco") {
        lines.push(
            `- Progressão por **Marco**: o grupo está no nível ${progression.level ?? "?"}. O servidor avalia o marco no fim de combate, na missão marcada como concluída e no capítulo encerrado, e devolve a orientação no retorno da ferramenta (ou na tarefa da próxima narração).`,
            `- Com o marco atingido, declare com \`${MADDOX_PROGRESSION_TOOL_NAMES.declare}\` (sempre o grupo inteiro, que sobe para o maior nível + 1) e narre o momento num trecho curto. Fora de marco, declare só quando a narrativa justificar (por exemplo, uma recompensa), com o motivo.`,
            "- Nunca declare durante o combate tático. As escolhas (PV, subclasse, talento, magias) são dos jogadores no wizard e dos Personagens Opex: não as descreva nem decida por eles.",
        )
    } else if (progression?.mode === "experiencia") {
        lines.push(
            "- Progressão por **Experiência**: a XP dos monstros DO CATÁLOGO no combate tático é concedida pelo servidor no fim do combate (pelo ND, tabela oficial).",
            `- Adversário fora do catálogo (fera, animal, criatura com bloco próprio) CONTINUA valendo XP: o servidor deixa a XP dele pendente e a tarefa lista o combate. Estime o valor pelo poder do adversário comparado à tabela de XP por ND (ex.: fera parecida com uma de ND 1/2 = 100 XP no total, dividido entre quem lutou) e conceda com \`${MADDOX_PROGRESSION_TOOL_NAMES.grant}\` informando \`combate\`, com a estimativa no motivo.`,
            `- Conceda XP de missões e feitos com \`${MADDOX_PROGRESSION_TOOL_NAMES.grant}\` (personagens, valor e motivo). No combate narrativo, é a única forma de dar XP de combate. Quem atinge o limiar do próximo nível sobe; narre a subida brevemente quando a tarefa pedir.`,
            `- Nunca diga que não pode conceder XP nem invente condição para ela (\"só quando entregar a pele\"): se a XP de um combate não veio, conceda com \`${MADDOX_PROGRESSION_TOOL_NAMES.grant}\` (também no "Pergunte ao mestre") e explique ao jogador.`,
            "- Não declare subida de nível nem invente níveis: o nível segue a XP.",
        )
    }
    return lines.join("\n")
}

/**
 * DND-70: a XP pendente de combate entra na tarefa da narração (menos no bloco de um adversário do combate tático) e da
 * resposta do "Pergunte ao mestre", só no modo Experiência.
 */
export function taskTakesPendingCombatXp(mode: MaddoxProgressionMode | null, task: { kind: string; tactical?: { block?: { kind: string } | null } | null }): boolean {
    if (mode !== "experiencia") return false
    if (task.kind === "answer") return true
    return (task.kind === "narration" || task.kind === "continuation") && task.tactical?.block?.kind !== "npc"
}

/** Orientações da tarefa sobre a progressão (marco pendente e subidas por XP a narrar). */
export function progressionTaskLines(input: {
    milestone: { trigger: MaddoxMilestoneTrigger; reason: string } | null
    levelUps: readonly { characterName: string; toLevel: number }[]
    /** DND-70: combates com XP pendente (adversários fora do catálogo). */
    pendingCombatXp?: readonly { combatId: string; title: string; adversaries: readonly { name: string; quantity: number }[]; characterNames: readonly string[]; credited?: readonly string[]; owed?: { characterNames: readonly string[]; amount: number } | null }[]
    /** Tarefa do "Pergunte ao mestre". */
    answer?: boolean
}): string | null {
    const lines: string[] = []
    for (const combat of input.pendingCombatXp ?? []) {
        const adversaries = combat.adversaries.map((item) => `${item.name}${item.quantity > 1 ? ` (${item.quantity})` : ""}`).join(", ") || "os adversários derrotados"
        lines.push(
            `- XP PENDENTE do combate "${combat.title}" (combate: \`${combat.combatId}\`): ${adversaries} não têm ND do catálogo. Estime a XP adequada pelo poder deles (tabela de XP por ND) e conceda com \`${MADDOX_PROGRESSION_TOOL_NAMES.grant}\` (personagens ["grupo"], o valor para cada personagem, a estimativa no motivo e \`combate\` com esse id). Participantes: ${combat.characterNames.join(", ") || "nenhum"}.${combat.owed ? ` A XP oficial que faltou para ${combat.owed.characterNames.join(", ")} (${combat.owed.amount.toLocaleString("pt-BR")} XP cada) sai junto, automaticamente: estime só a dos adversários listados, para todos os participantes.` : combat.credited?.length ? ` ${combat.credited.join(", ")} já recebeu a XP oficial deste combate: não conceda de novo (só os participantes acima).` : ""}${input.answer ? " Se a pergunta for sobre essa XP, conceda agora e explique a estimativa." : " Mencione a XP num trecho curto."}`,
        )
    }
    if (input.milestone) lines.push(`- O marco de subida de nível foi atingido (${MADDOX_MILESTONE_TRIGGER_LABELS[input.milestone.trigger]}): ${input.milestone.reason} Declare a subida do grupo com \`${MADDOX_PROGRESSION_TOOL_NAMES.declare}\` nesta narração e narre o momento num trecho curto (fora de combate tático).`)
    if (input.levelUps.length) lines.push(`- Subiram de nível pela experiência: ${input.levelUps.map((item) => `${item.characterName} (nível ${item.toLevel})`).join(", ")}. Narre brevemente esse momento.`)
    return lines.length ? ["## Progressão de nível", ...lines].join("\n") : null
}

export function buildNarratorInstructions(context: NarratorPromptContext, mode: NarratorToolMode): string {
    const parts: string[] = [context.instructions.trim()]
    const memories = memoriesSection(context.agentMemories).trim()
    if (memories) parts.push(memories)
    parts.push(MADDOX_NARRATOR_RULES, usesChecks(context.rigor) ? checksRule(context.rigor) : MADDOX_NARRATIVE_MODE_RULE, rigorBlock(context.rigor))
    if (usesCombat(context.rigor)) parts.push(combatRule(context.rigor))
    if (usesTacticalCombat(context.rigor)) parts.push(tacticalCombatRule(context.rigor))
    if (MADDOX_SHEET_RIGORS.includes(context.rigor)) parts.push(MADDOX_HIT_POINTS_RULE, MADDOX_COINS_RULE, MADDOX_REST_RULE)
    if (judgesFreeActionsInNarration(context.rigor)) parts.push(MADDOX_FREE_ACTION_RULE)
    parts.push(MADDOX_NARRATOR_FORMAT, MADDOX_PERSISTENCE_RULE, narratorCatalogRule(context.rigor, context.worldCatalog ?? null))
    const images = sceneImagesRule(context.sceneImages)
    if (images) parts.push(images)
    parts.push(progressionRule(context.progression ?? null))
    const tools = toolsBlock(mode)
    if (tools) parts.push(tools)
    parts.push(`# Campanha "${context.campaignName}"`)
    parts.push(`## Cenário\n${context.setting.trim() || "(sem cenário registrado)"}`)
    if (context.openingSituation.trim()) parts.push(`## Situação inicial combinada\n${context.openingSituation.trim()}`)
    parts.push(["## Personagens dos jogadores", ...(context.characters.length ? context.characters.map(characterBlock) : ["(nenhum)"])].join("\n\n"))
    parts.push(stateBlock(context.state))
    const combat = usesCombat(context.rigor) ? combatBlock(context.combat) : null
    if (combat) parts.push(combat)
    if (usesTacticalCombat(context.rigor) && context.tacticalCombat) parts.push(context.tacticalCombat)
    const npcs = npcsBlock(context.npcs)
    if (npcs) parts.push(npcs)
    const notes = memoriesBlock(context.memories)
    if (notes) parts.push(notes)
    return parts.join("\n\n")
}

// ── Tarefa da geração ──────────────────────────────────────────────────────────

export interface NarratorDeclaration {
    characterName: string
    kind: "declaration" | "pass"
    content: string
    skipped: boolean
    /** JEV "Pedir teste": a ação provavelmente exige teste (orientação; o Maddox decide). */
    checkHint?: boolean
}

/** Resultado de um teste pedido pelo Maddox (Maddox 5), para a continuação e a transcrição. */
export interface NarratorCheckResult {
    characterName: string
    /** "Furtividade (Destreza)". */
    title: string
    reason: string
    dc: number
    status: "pending" | "rolled" | "cancelled"
    mode: "normal" | "advantage" | "disadvantage"
    total: number | null
    d20: number | null
    discarded: number | null
    modifier: number | null
    rolledByOwner: boolean
    cancelReason: string | null
    /** DND-69: efeitos de teste (entrou com o resultado do dado; não entrou com o motivo). */
    effects?: readonly MaddoxCheckEffectEntry[]
}

/** Combate tático (Maddox 7): quem age nesta narração e o que fechar. */
export interface NarratorTacticalTask {
    phase: "initiative" | "running"
    /** Adversários que agem agora, em ordem. */
    queue: readonly string[]
    /** O personagem da vez seguinte. */
    next: string | null
    enemiesDown: boolean
    charactersDown: boolean
    /**
     * Bloco desta geração (DND-25): a narração do que já aconteceu (`character`, nenhum adversário age) ou a vez de UM
     * adversário (`npc`). `resumed` = continuação do mesmo bloco depois de uma espera; `remaining` = os que vêm depois.
     */
    block?: {
        kind: "character" | "npc"
        actor: string | null
        /** Chave do ator do bloco (servidor; não entra no texto). */
        actorKey?: string | null
        resumed: boolean
        waits: number
        remaining: readonly string[]
        /** NPC Opex na vez (DND-27): a ação que o agente dele escolheu (o servidor consultou antes da narração). */
        opexDecision?: NarratorOpexNpcDecision | null
    } | null
}

/** Decisão do agente de um NPC Opex na vez dele no combate tático. */
export interface NarratorOpexNpcDecision {
    npcName: string
    action: string
    targets: readonly string[]
    speech: string
}

/** Linha da decisão do NPC Opex na tarefa do bloco dele. */
export function opexNpcDecisionLine(decision: NarratorOpexNpcDecision): string {
    const targets = decision.targets.length ? ` em ${decision.targets.join(", ")}` : ""
    const speech = decision.speech.trim() ? `; fala: "${decision.speech.trim()}"` : ""
    return `O NPC Opex ${decision.npcName} decidiu: ${decision.action}${targets}${speech}. Execute exatamente essa ação com \`monster_action\` e narre a partir dela.`
}

export type NarratorTask =
    | { kind: "narration"; turnNumber: number; declarations: readonly NarratorDeclaration[]; combatHint?: "start" | "end" | null; tactical?: NarratorTacticalTask | null }
    | { kind: "continuation"; turnNumber: number; round: number; declarations: readonly NarratorDeclaration[]; results: readonly NarratorCheckResult[]; combatResults?: readonly string[]; tactical?: NarratorTacticalTask | null; lastRound?: boolean }
    | {
          kind: "answer"
          turnNumber: number
          characterName: string
          question: string
          declarations: readonly NarratorDeclaration[]
          /** DND-51: a conversa da pergunta até aqui (perguntas e respostas anteriores), da mais antiga à atual, sem a pergunta atual. */
          thread?: readonly { role: "player" | "maddox"; characterName: string | null; content: string }[]
          /** DND-51: o Maddox pode ler e corrigir a ficha pelo "Pergunte ao mestre" (graus com ficha). */
          sheetFix?: boolean
          /** DND-59: combate tático em andamento — a resposta corrige o combate na hora (condição, card, adversário, economia). */
          combatFix?: boolean
          /** DND-59/74: id curto da conversa com o mestre para `resolve_reminder` (só com `talk`). */
          reminderRef?: string
          /** DND-74: o pedido veio do "Conversar com o Mestre" (pergunta, lembrete ou correção; o balão é opcional). */
          talk?: boolean
          /** DND-74: o mestre altera e cancela testes pendentes (`update_check`/`cancel_check`). */
          checkFix?: boolean
          /** DND-74: testes do turno atual (pendentes podem ser corrigidos; rolados, não). */
          checks?: readonly NarratorTalkCheck[]
      }
    | {
          /** DND-58: trocas pedidas depois de um descanso (o Maddox avalia pelo catálogo e aplica na ficha). */
          kind: "rest-exchange"
          turnNumber: number
          characterName: string
          restType: "short" | "long"
          request: string
          /** Pedidos e respostas anteriores desta troca, do mais antigo ao atual (sem o pedido atual). */
          thread?: readonly { role: "player" | "maddox"; characterName: string | null; content: string }[]
          sheetFix?: boolean
      }

const declarationLines = (declarations: readonly NarratorDeclaration[]) =>
    declarations.map((item) =>
        item.kind === "pass"
            ? `- **${item.characterName}**: não fez nada${item.skipped ? " (o dono pulou a vez do jogador)" : ""}.`
            : `- **${item.characterName}**: ${item.content.trim()}${item.checkHint ? " _(o JEV indica que esta ação provavelmente exige teste; você decide)_" : ""}`,
    )

const signedNumber = (value: number) => (value >= 0 ? `+${value}` : String(value))

/** "Lyra — Furtividade (Destreza), CD 15: total 17 (d20 12, modificador +5; vantagem: 12 e 7)". */
export function checkResultLine(result: NarratorCheckResult): string {
    const head = `${result.characterName} — ${result.title}, CD ${result.dc}`
    if (result.status === "cancelled") return `${head}: cancelado (${result.cancelReason ?? "o jogador saiu da campanha"}); resolva sem o teste.`
    if (result.status === "pending" || result.total === null) return `${head}: aguardando a rolagem.`
    const mode = result.mode !== "normal" && result.discarded !== null ? `; ${result.mode === "advantage" ? "vantagem" : "desvantagem"}: ${result.d20} e ${result.discarded}` : ""
    const natural = result.d20 === 20 ? "; 20 natural" : result.d20 === 1 ? "; 1 natural" : ""
    const owner = result.rolledByOwner ? "; rolado pelo dono no lugar do jogador" : ""
    const applied = (result.effects ?? []).filter((entry) => entry.status === "applied")
    const skipped = (result.effects ?? []).filter((entry) => entry.status === "skipped")
    const extra = applied.map((entry) => `, ${entry.name} +${entry.dice}: ${entryTotal(entry)}`).join("")
    const notIn = skipped.length ? ` Não entraram: ${skipped.map((entry) => `${entry.name} (${entry.reason ?? "não vale neste teste"})`).join("; ")}.` : ""
    return `${head}: total ${result.total} (d20 ${result.d20}${extra}, modificador ${signedNumber(result.modifier ?? 0)}${mode}${natural}${owner}) — ${checkSucceeded(result.total, result.dc, result.d20) ? "sucesso" : "falha"}.${notIn}`
}

/** O que a vez dos adversários pede nesta narração (combate tático). */
export function tacticalTaskLines(tactical: NarratorTacticalTask | null | undefined): string[] {
    if (!tactical) return []
    if (tactical.phase === "initiative") return ["", "Combate tático: os jogadores ainda rolam a iniciativa. Não conduza ataques; narre o instante antes da luta e pare."]
    if (tactical.enemiesDown) return ["", "Combate tático: TODOS os inimigos estão fora de combate. Narre o desfecho e chame `end_combat` nesta narração."]
    if (tactical.charactersDown) return ["", "Combate tático: nenhum personagem está de pé. Narre o desfecho e chame `end_combat` nesta narração (derrota, captura ou o que fizer sentido)."]
    const block = tactical.block
    if (block?.kind === "npc" && block.actor) {
        return [
            "",
            `Combate tático — bloco de **${block.actor}**: SÓ ele age agora.${block.resumed ? " Conclua a narração dele com o resultado acima, sem repetir o que já foi narrado." : ""}`,
            block.resumed
                ? `Se ainda faltar algum ataque dos Ataques Múltiplos de ${block.actor}, chame \`monster_action\` antes de narrar.`
                : `Primeiro chame \`monster_action\` (Ataques Múltiplos = uma chamada por ataque, em sequência) ou \`apply_effect\`, ANTES de escrever; só depois narre, em um ou dois parágrafos, o que ${block.actor} fez e o resultado. Se ele não atacar (move-se, foge, usa Disparada), apenas narre, sem ferramentas.`,
            ...(!block.resumed && block.opexDecision ? [opexNpcDecisionLine(block.opexDecision)] : []),
            "Não narre outros adversários nem decida o que os personagens fazem.",
            block.remaining.length
                ? `Depois dele, cada um no próprio bloco: ${block.remaining.join(", ")}. Termine no fim da ação de ${block.actor}.`
                : tactical.next
                  ? `Depois dele é a vez de **${tactical.next}**: termine passando a vez a esse personagem (sem decidir o que ele faz).`
                  : "",
        ].filter(Boolean)
    }
    if (block?.kind === "character") {
        return [
            "",
            "Combate tático — nesta narração NENHUM adversário age: narre só o que já aconteceu (a vez que fechou ou o começo da luta) e não chame `monster_action`.",
            tactical.queue.length
                ? `Depois, cada adversário age no próprio bloco, nesta ordem: ${tactical.queue.join(", ")}. Termine no instante antes de eles agirem.`
                : tactical.next
                  ? `Depois é a vez de **${tactical.next}**: termine passando a vez a esse personagem (sem decidir o que ele faz).`
                  : "",
        ].filter(Boolean)
    }
    return [
        "",
        tactical.queue.length
            ? `Combate tático — agem agora, nesta ordem: ${tactical.queue.join(", ")}. Conduza cada um com \`monster_action\` (veja get_combat para as ações e os alvos) e narre os resultados.`
            : "Combate tático — nenhum adversário age antes da próxima vez.",
        tactical.next ? `Depois deles é a vez de **${tactical.next}**: termine a narração passando a vez a esse personagem (sem decidir o que ele faz).` : "",
    ].filter(Boolean)
}

/**
 * Linha de tamanho das narrações (DND-22), pela densidade da campanha. Vai no texto da tarefa (não nas instruções) para
 * valer só nas narrações, nunca nas respostas às perguntas, e para a mudança valer já na próxima narração mesmo com a
 * sessão do OpenCode reaproveitada.
 */
export function narrationDensityLine(density: MaddoxDensityLevel): string {
    const def = MADDOX_DENSITY_LEVEL_DEFS[density] ?? MADDOX_DENSITY_LEVEL_DEFS[MADDOX_DEFAULT_DENSITY]
    return `Tamanho desta narração (densidade **${def.label}**): ${def.size}. Ajuste o nível de detalhe a esse tamanho, sem deixar de narrar a consequência de cada declaração e sem cortar a cena no meio.`
}

/**
 * Linha da dificuldade dos combates (DND-42), pela campanha: vai no texto da tarefa das narrações dos graus táticos sem
 * combate em andamento (onde `start_combat` pode ser chamado), para valer já no próximo combate mesmo com a sessão do
 * OpenCode reaproveitada. Com o combate em andamento vai a versão curta (`combatDifficultyReinforcementLine`). Orienta o
 * balanceamento; não é validador.
 */
export function combatDifficultyLine(level: MaddoxCombatDifficultyLevel): string {
    const def = MADDOX_COMBAT_DIFFICULTY_LEVEL_DEFS[level] ?? MADDOX_COMBAT_DIFFICULTY_LEVEL_DEFS[MADDOX_COMBAT_DIFFICULTY_DEFAULT]
    return [
        `Dificuldade dos combates desta campanha (**${def.label}**): se um combate começar (\`start_combat\`) ou receber reforços (\`update_combat\`), monte os adversários assim — ${def.encounter}`,
        "Conte os personagens do grupo e o nível deles antes de escolher a quantidade e o monstro; no Fiel ao D&D os monstros vêm só do catálogo, então o ajuste é pela quantidade, pela escolha do monstro e pelas condições.",
        "Adversários enfraquecidos (bêbados, sonolentos, feridos, desprevenidos) só quando a cena justificar (uma taverna, a madrugada, um acampamento atacado, a fuga de outra luta), variando o motivo: nunca enfraqueça todos os adversários em todo combate. Sem motivo na ficção, ajuste pela quantidade ou pela escolha de um monstro mais fraco ou mais forte.",
    ].join(" ")
}

/**
 * Versão curta da dificuldade (DND-42) para as narrações com combate tático em andamento: os reforços (`update_combat`)
 * seguem o mesmo nível, sem enfraquecer todos por conveniência.
 */
export function combatDifficultyReinforcementLine(level: MaddoxCombatDifficultyLevel): string {
    const def = MADDOX_COMBAT_DIFFICULTY_LEVEL_DEFS[level] ?? MADDOX_COMBAT_DIFFICULTY_LEVEL_DEFS[MADDOX_COMBAT_DIFFICULTY_DEFAULT]
    return `Dificuldade dos combates desta campanha (**${def.label}**): reforços só se a ficção pedir; se chamar \`update_combat\` com novos adversários, o encontro somado (os que ainda estão de pé mais os novos) continua neste nível — ${def.encounter} Enfraquecer um adversário (bêbado, sonolento, ferido) só quando a cena justificar, nunca todos.`
}

/**
 * Linha das sugestões de ação (DND-30): vai no texto da tarefa das narrações em que a ferramenta `suggest_actions` é oferecida
 * (nunca nas respostas nem no combate tático), para valer mesmo com a sessão do OpenCode reaproveitada.
 */
export const MADDOX_ACTION_OPTIONS_TASK_LINE = `Se a narração terminar no ponto de decisão (sem testes pedidos), chame \`suggest_actions\` antes de escrever a narração, com 2 a ${MADDOX_ACTION_OPTIONS_MAX} ações curtas, plausíveis e variadas para cada personagem, em primeira pessoa, como o jogador declararia ("Examino a porta…"). Não cite as sugestões na narração.`

/**
 * Seção "NPCs Opex" (DND-27) da tarefa das narrações (nunca das respostas): quem é NPC Opex e a regra de consultar o agente
 * antes de narrar a fala ou a ação dele.
 */
export function opexNpcsTaskSection(names: readonly string[]): string | null {
    if (!names.length) return null
    return [
        "## NPCs Opex",
        `NPCs Opex desta campanha: ${names.join(", ")}.`,
        "Se algum deles aparece ou interage com os personagens nesta narração, chame `consultar_npc_opex` ANTES de narrar a fala ou a ação dele e siga a decisão (você resolve os resultados). Se a consulta falhar, decida você o que ele fala e faz.",
    ].join("\n")
}

/**
 * Texto da tarefa da geração; com `density`, as narrações (não as respostas) recebem a linha de tamanho; com
 * `combatDifficulty`, a da dificuldade dos combates (DND-42: completa fora do combate tático, curta para reforços nele); com
 * `actionOptions`, a linha das sugestões de ação; com `opexNpcs`, a seção dos NPCs Opex (DND-27).
 */
export function narratorTaskText(task: NarratorTask, options: { density?: MaddoxDensityLevel | null; combatDifficulty?: MaddoxCombatDifficultyLevel | null; actionOptions?: boolean; opexNpcs?: readonly string[] } = {}): string {
    if (task.kind === "answer" || task.kind === "rest-exchange") return taskBody(task)
    return [
        taskBody(task),
        options.density ? narrationDensityLine(options.density) : null,
        options.combatDifficulty ? (task.tactical ? combatDifficultyReinforcementLine(options.combatDifficulty) : combatDifficultyLine(options.combatDifficulty)) : null,
        options.actionOptions ? MADDOX_ACTION_OPTIONS_TASK_LINE : null,
        opexNpcsTaskSection(options.opexNpcs ?? []),
    ]
        .filter(Boolean)
        .join("\n\n")
}

function taskBody(task: NarratorTask): string {
    const tactical = task.kind === "narration" || task.kind === "continuation" ? task.tactical : null
    const block = tactical?.block
    if (block?.kind === "npc" && !block.resumed && !tactical?.enemiesDown && !tactical?.charactersDown) {
        return [`# Turno ${task.turnNumber} do mestre — vez de ${block.actor}`, ...tacticalTaskLines(tactical), "", "Depois grave o que mudou."].join("\n")
    }
    if (task.kind === "continuation") {
        const last = task.lastRound ?? task.round >= MADDOX_CHECK_ROUNDS_MAX - 1
        return [
            `# Turno ${task.turnNumber} do mestre — resultado ${task.combatResults?.length && !task.results.length ? "das rolagens" : "dos testes"}`,
            ...(task.declarations.length ? ["Declarações do turno dos jogadores que está sendo resolvido:", ...declarationLines(task.declarations), ""] : []),
            ...(task.results.length ? ["Resultado dos testes que você pediu (rolagens reais dos jogadores):", ...task.results.map((result) => `- ${checkResultLine(result)}`)] : []),
            ...(task.combatResults?.length ? ["Resultado das rolagens e reações do combate (já aplicados pelo servidor):", ...task.combatResults.map((line) => `- ${line}`)] : []),
            ...tacticalTaskLines(task.tactical),
            "",
            "Continue a narração exatamente de onde parou: narre a consequência de cada teste na ficção, sem recitar números e sem repetir o que já foi narrado, e as reações do mundo.",
            last
                ? "Este é o último pedido de testes deste turno: resolva o que faltar sem novos testes, termine no próximo ponto de decisão e grave o que mudou."
                : "Se a situação pedir um novo teste, peça-o e pare de novo; senão, termine no próximo ponto de decisão. Depois grave o que mudou.",
        ].join("\n")
    }
    if (task.kind === "rest-exchange") {
        const thread = task.thread ?? []
        const rest = task.restType === "long" ? "descanso longo" : "descanso curto"
        return [
            `# Trocas depois do ${rest} (turno ${task.turnNumber})`,
            ...(thread.length ? ["Conversa até aqui:", ...thread.map((entry) => (entry.role === "maddox" ? `- Maddox: ${entry.content.trim()}` : `- **${entry.characterName ?? task.characterName}**: ${entry.content.trim()}`)), ""] : []),
            `**${task.characterName}** pede: ${task.request.trim()}`,
            "",
            MADDOX_REST_EXCHANGE_TASK_RULES,
        ].join("\n")
    }
    if (task.kind === "answer" && task.talk) {
        const thread = task.thread ?? []
        return [
            `# Conversa com o mestre (turno ${task.turnNumber}) — fora da mesa`,
            "O JOGADOR (não o personagem) fala com você, o mestre, fora da ficção. Não é uma ação do personagem: não gasta Ação, Ação bônus nem movimento e não encerra nem devolve o turno.",
            ...(thread.length ? ["", "Conversa até aqui (esta mensagem continua a mesma conversa):", ...thread.map((entry) => (entry.role === "maddox" ? `- Maddox: ${entry.content.trim()}` : `- Jogador de **${entry.characterName ?? task.characterName}**: ${entry.content.trim()}`)), ""] : [""]),
            `${task.reminderRef ? `[${task.reminderRef}] ` : ""}Jogador de **${task.characterName}**: ${task.question.trim()}`,
            ...(task.declarations.length ? ["", "Declarações já feitas neste turno (ainda não resolvidas):", ...declarationLines(task.declarations)] : []),
            ...talkCheckLines(task.checks ?? [], Boolean(task.checkFix)),
            "",
            MADDOX_TALK_TASK_RULES,
            `Se o jogador diz que o personagem usa uma magia ou recurso que soma dado a testes (Orientação, Inspiração de Bardo), registre já com \`${MADDOX_CHECK_EFFECT_TOOL_NAMES.apply}\` (o dado entra nos próximos testes pedidos e no teste ainda não rolado); se a ferramenta recusar, diga o motivo ao jogador. Nunca diga que o efeito vale sem o retorno dela.`,
            ...(task.reminderRef ? [`Ao terminar, chame \`resolve_reminder\` com o id \`${task.reminderRef}\`: \`guardar: true\` (com \`tipo\`, \`titulo\`, \`texto\` e \`visibility\`) só quando for um fato durável da campanha; quando o pedido for uma lembrança, informe também \`resultado\` (o que fica valendo, em uma frase curta).`] : []),
            ...(task.sheetFix ? ["", MADDOX_SHEET_FIX_TASK_RULES] : []),
            ...(task.combatFix ? ["", MADDOX_COMBAT_FIX_TASK_RULES] : []),
            "",
            MADDOX_STATE_OR_SILENCE_RULE,
        ].join("\n")
    }
    if (task.kind === "answer") {
        const thread = task.thread ?? []
        return [
            `# Pergunta ao mestre (turno ${task.turnNumber}, turno dos jogadores)`,
            ...(thread.length ? ["Conversa até aqui (esta pergunta continua a mesma conversa):", ...thread.map((entry) => (entry.role === "maddox" ? `- Maddox: ${entry.content.trim()}` : `- **${entry.characterName ?? task.characterName}**: ${entry.content.trim()}`)), ""] : []),
            `**${task.characterName}** pergunta: ${task.question.trim()}`,
            ...(task.declarations.length ? ["", "Declarações já feitas neste turno (ainda não resolvidas):", ...declarationLines(task.declarations)] : []),
            "",
            "Responda diretamente, em poucas frases, só com o que o personagem pode perceber, lembrar ou saber. NÃO avance a cena, não resolva declarações e não atribua ações a ninguém: o turno continua aberto. Se a resposta estabelecer um fato novo do mundo, grave-o.",
            ...(task.sheetFix ? ["", MADDOX_SHEET_FIX_TASK_RULES] : []),
            ...(task.combatFix ? ["", MADDOX_COMBAT_FIX_TASK_RULES] : []),
            "",
            MADDOX_STATE_OR_SILENCE_RULE,
        ].join("\n")
    }
    if (task.declarations.length === 0 && task.tactical?.phase === "running") {
        return [`# Turno ${task.turnNumber} do mestre — vez dos adversários`, ...tacticalTaskLines(task.tactical), "", "Depois grave o que mudou."].join("\n")
    }
    if (task.declarations.length === 0) {
        return [
            `# Abertura da campanha (turno ${task.turnNumber})`,
            "Abra a história a partir da situação inicial combinada: situe os personagens dos jogadores na cena, apresente o que os coloca em movimento e termine perguntando o que eles fazem. Grave o estado inicial da história (cena, local, situação e decisão aguardada) e os NPCs e locais que aparecerem.",
        ].join("\n")
    }
    return [
        `# Turno ${task.turnNumber} do mestre`,
        "Declarações do turno dos jogadores que acabou de fechar:",
        ...declarationLines(task.declarations),
        ...(task.combatHint === "start" ? ["_(o JEV indica que estas ações provavelmente começam um combate; você decide e, se começar, chame `start_combat`)_"] : []),
        ...(task.combatHint === "end" ? ["_(o JEV indica que estas ações provavelmente encerram o combate; você decide e, se terminar, chame `end_combat`)_"] : []),
        ...tacticalTaskLines(task.tactical),
        "",
        "Narre o resultado dessas tentativas e as reações do mundo, desenvolva a situação e termine no próximo ponto de decisão. Depois grave o que mudou.",
    ].join("\n")
}

/**
 * DND-51: o "Pergunte ao mestre" é o canal de correção da campanha. Regras fixas no código (valem com qualquer instrução
 * salva na aba Agente Maddox).
 */
export const MADDOX_SHEET_FIX_TASK_RULES = [
    "## Correções pedidas pelo jogador",
    `Se o jogador pedir para corrigir a ficha, as ações, os PV ou o estado do personagem, CORRIJA de fato (não só narre): leia a ficha com \`${MADDOX_SHEET_FIX_TOOL_NAMES[0]}\` e o que ele escolheu na entrevista com \`${MADDOX_SHEET_FIX_TOOL_NAMES[1]}\`, consulte a regra no catálogo e grave com \`${MADDOX_SHEET_FIX_TOOL_NAMES[2]}\` (atributos, atributo de conjuração, truques e magias, ataques, talentos, características, itens, espaços de magia, cargas e moedas — \`{"type":"coins"}\`, nunca item), \`update_character_coins\` (moedas: somar e subtrair), \`update_character_hit_points\` (PV), \`${MADDOX_ARMOR_CLASS_TOOL_NAMES.add}\`/\`${MADDOX_ARMOR_CLASS_TOOL_NAMES.remove}\` (bônus de CA temporários: magia, cobertura, situação) e \`update_character_state\` (como o personagem está na história, fora do combate tático: texto do Diário, que não muda nenhum dado). Depois diga ao jogador, em uma ou duas frases, o que mudou.`,
    "Toda correção de regra leva a fonte do catálogo (`source`: a entidade lida e o trecho exato dela).",
    "NUNCA escolha pelo jogador o que a regra manda ele escolher (o atributo de conjuração de uma lista como \"Inteligência, Sabedoria ou Carisma\", os truques ou a magia escolhidos de uma lista). Grave a escolha só quando ele a disse, com o trecho literal da mensagem dele em `choice.quote`. Se ele ainda não disse, PERGUNTE e não grave: a resposta dele chega como uma nova pergunta nesta conversa.",
    "Se faltar um dado para corrigir (qual truque, qual item, quanto), pergunte antes de gravar. A correção nunca gasta a Ação do personagem nem fecha o turno.",
].join("\n")

/**
 * DND-59: correções do combate tático na resposta a uma pergunta ou a um lembrete (regras fixas no código). Elas gravam na
 * hora; o texto livre do Diário (`update_character_state`, `update_campaign_state`) não muda nenhum dado do combate.
 */
export const MADDOX_COMBAT_FIX_TASK_RULES = [
    "## Correções do combate tático (há um combate em andamento)",
    `Tudo do combate muda SÓ por estas ferramentas, que gravam na hora: leia com \`${MADDOX_COMBAT_FIX_TOOL_NAMES[0]}\`; condição (inclusive Invisível do Esconder-se, com \`esconderse: true\` e \`cd\` = total da Furtividade) com \`${MADDOX_COMBAT_FIX_TOOL_NAMES[1]}\`; card de ação ainda não rolado (vantagem/desvantagem da situação, alvo, cancelar) com \`${MADDOX_COMBAT_FIX_TOOL_NAMES[2]}\`; PV, CA ou "fora de combate" de adversário com \`${MADDOX_COMBAT_FIX_TOOL_NAMES[3]}\`; Ação, Ação bônus, Reação, ataques e marcas (Esquivar, Desengajar, Disparada, Ajudado) de personagem com \`${MADDOX_COMBAT_FIX_TOOL_NAMES[4]}\`. PV de personagem jogador: \`update_character_hit_points\`. CA de personagem jogador (Escudo da Fé, cobertura): \`${MADDOX_ARMOR_CLASS_TOOL_NAMES.add}\`/\`${MADDOX_ARMOR_CLASS_TOOL_NAMES.remove}\`, que gravam na ficha e valem no próximo ataque.`,
    "Se o jogador aponta que o estado está errado e a regra confirma (ex.: venceu a Furtividade e não está Invisível; o card vai rolar sem a vantagem devida), corrija o estado E o card pendente agora, antes da rolagem. A vantagem e a desvantagem das condições o servidor aplica sozinho no card; use o `modo` do card só para a situação (terreno, surpresa, ajuda narrada).",
    "Rolagem já feita é definitiva: nunca diga que ela não vale nem peça para rolar de novo. O que você corrigir vale dali em diante.",
    `Sobre o card de ações (Ação, Ação bônus, Encerrar turno) ou de quem é a vez: só afirme o que \`${MADDOX_COMBAT_FIX_TOOL_NAMES[0]}\` devolveu em \`vez\` — nunca diga que o card está aberto ou que a vez começou sem essa leitura. Se \`vez.aberta\` for false e o motivo mandar retomar, chame \`${MADDOX_COMBAT_FIX_TOOL_NAMES[5]}\` e diga só o que ela devolveu.`,
].join("\n")

/** DND-74: um teste do turno na tarefa da conversa com o mestre. */
export interface NarratorTalkCheck {
    ref: string
    characterName: string
    title: string
    dc: number
    mode: "normal" | "advantage" | "disadvantage"
    reason: string
    status: "pending" | "rolled" | "cancelled"
    total: number | null
}

const TALK_CHECK_MODE: Record<NarratorTalkCheck["mode"], string> = { normal: "normal", advantage: "com vantagem", disadvantage: "com desvantagem" }

/** Testes do turno na tarefa da conversa: os pendentes com o id para as ferramentas; os rolados, marcados como definitivos. */
export function talkCheckLines(checks: readonly NarratorTalkCheck[], checkFix: boolean): string[] {
    if (!checks.length) return []
    return [
        "",
        "Testes deste turno:",
        ...checks.map((check) => {
            const head = `- [${check.ref}] ${check.title} de **${check.characterName}**, CD ${check.dc}, ${TALK_CHECK_MODE[check.mode]} — ${check.reason}`
            if (check.status === "pending") return `${head} · PENDENTE (o card mostra o Rolar)`
            if (check.status === "cancelled") return `${head} · cancelado`
            return `${head} · JÁ ROLADO${check.total !== null ? ` (total ${check.total})` : ""}: o resultado fica, não se altera`
        }),
        ...(checkFix && checks.some((check) => check.status === "pending")
            ? [
                  `Teste pendente que precisa mudar (quem rola, CD, vantagem/desvantagem, motivo) muda SÓ com \`${MADDOX_CHECK_FIX_TOOL_NAMES.update}\`; teste pendente que não vale mais é cancelado SÓ com \`${MADDOX_CHECK_FIX_TOOL_NAMES.cancel}\` (o card perde o Rolar e a narração segue sem ele). Nunca diga que o teste mudou ou não vale sem o retorno da ferramenta.`,
              ]
            : []),
    ]
}

/**
 * DND-74: regras fixas da conversa com o mestre (valem com qualquer instrução salva na aba Agente Maddox): o mestre
 * classifica o pedido e EXECUTA; o balão de texto é opcional quando a correção resolve.
 */
export const MADDOX_TALK_TASK_RULES = [
    "## Como tratar a conversa",
    "Classifique o pedido e aja na hora, com as ferramentas que você tem:",
    "- PERGUNTA (o que o personagem vê, sabe ou lembra; uma regra): responda em poucas frases, só com o que o personagem pode perceber ou saber, sem pedir rolagem. Se a resposta estabelecer um fato novo do mundo, grave-o.",
    "- CORREÇÃO (ficha, PV, condição, teste pendente, combate, itens e moedas, memórias): EXECUTE com a ferramenta certa e só então diga o resultado. Quando a correção resolve o pedido, você pode NÃO escrever texto nenhum: a mesa já vê a linha da correção.",
    "- LEMBRANÇA (algo que você deve considerar agora ou sempre): registre o efeito no estado quando houver ferramenta para isso (efeito de teste, condição, bônus de CA) e decida a lembrança com `resolve_reminder`, com `resultado`.",
    "- Se a regra não permitir o pedido, diga por quê em UMA frase e não mude nada.",
    "Escolha que a regra manda o jogador fazer (o atributo de conjuração de uma lista, um truque) você não faz por ele: se faltar, pergunte.",
    "NÃO avance a cena, não resolva declarações, não peça teste novo e não atribua ações a ninguém.",
].join("\n")

/** DND-59: estado ou silêncio — a resposta só afirma uma mudança que a ferramenta gravou. */
export const MADDOX_STATE_OR_SILENCE_RULE =
    "Só diga que registrou, aplicou, removeu ou corrigiu algo depois que a ferramenta correspondente voltou SEM erro (e com o que ela devolveu). Se a ferramenta recusar, faltar ou você não a chamar, diga claramente que não foi possível e por quê; nunca afirme uma mudança de estado que só existe no seu texto."

/** DND-58: regras fixas das trocas depois do descanso (valem com qualquer instrução salva na aba Agente Maddox). */
export const MADDOX_REST_EXCHANGE_TASK_RULES = [
    "## Como avaliar as trocas",
    `O jogador diz, em linguagem natural, o que o personagem quer trocar depois deste descanso (magias preparadas, truques, invocações, manobras, maestrias de arma, o que a classe permitir). Leia a ficha com \`${MADDOX_SHEET_FIX_TOOL_NAMES[0]}\`, consulte no catálogo a classe, a subclasse e a característica que permite a troca (nível e tipo de descanso) e decida PELAS REGRAS DO CATÁLOGO.`,
    `Aplique com \`${MADDOX_SHEET_FIX_TOOL_NAMES[2]}\` só o que a regra permite depois deste tipo de descanso: aceite tudo, parte ou recuse. Toda alteração de regra leva \`source\` (a entidade lida e o trecho exato). As magias preparadas que o jogador não citou ficam como estão.`,
    "Na recusa, diga o motivo em uma frase (o jogador pode pedir de novo). Se o pedido for ambíguo (qual magia sai, qual entra), PERGUNTE e não aplique nada.",
    "Responda em poucas frases, falando com o jogador: o que mudou e o que não mudou. Não avance a cena nem narre o que os outros fazem.",
].join("\n")

/**
 * DND-58: descanso conduzido pelo Maddox (graus com ficha). O servidor faz a recuperação e as partes dos jogadores; o
 * Maddox só decide se a cena permite, o tipo, quem descansa e o desfecho.
 */
export const MADDOX_REST_RULE = [
    "## Descanso",
    "- Só você inicia o descanso, quando os jogadores pedem e a cena permite (lugar seguro o bastante, tempo). Chame `start_rest` com o tipo (curto: 1 hora; longo: 8 horas), quem descansa (vazio = o grupo), o desfecho já decidido e uma frase do momento. Nunca use `update_character_hit_points` para descansar.",
    "- Interrompido (emboscada, alarme, o tempo não deu): `desfecho: \"interrompido\"` com o motivo; nada é recuperado. Se a cena começar um combate, o descanso é interrompido sozinho.",
    "- Concluído: o servidor prepara as fichas pela regra e pelo catálogo, os jogadores rolam os dados de vida (curto) e pedem as trocas que a classe permite; você só narra o descanso. Não use durante um combate.",
    "## Exaustão",
    "- A exaustão (0 a 6) fica na ficha: cada nível tira 2 de todo teste de d20, e no nível 6 o personagem morre. Quando a história causar ou aliviar exaustão (marcha forçada, fome, frio, magia), chame `update_character_exhaustion` com a variação e o motivo. O descanso longo concluído já tira 1 nível.",
    MADDOX_ARMOR_CLASS_RULE,
    MADDOX_CHECK_EFFECT_RULE,
].join("\n")

// ── Transcrição recente ────────────────────────────────────────────────────────

export interface NarratorTranscriptMessage {
    turnNumber: number
    kind: MaddoxGameMessageKind
    characterName: string | null
    content: string
}

/** Transcrição dos últimos acontecimentos, das mais recentes para trás, até `maxChars`, em ordem cronológica. */
export function narratorTranscript(messages: readonly NarratorTranscriptMessage[], maxChars: number): string {
    const lines: string[] = []
    let size = 0
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index]!
        const content = message.content.trim()
        if (!content && message.kind !== "pass") continue
        const who = message.characterName ?? "Personagem"
        const line =
            message.kind === "narration"
                ? `[Turno ${message.turnNumber} — Maddox narra]\n${content}`
                : message.kind === "answer"
                  ? `[Turno ${message.turnNumber} — Maddox responde]\n${content}`
                  : message.kind === "question"
                    ? `[Turno ${message.turnNumber} — ${who} pergunta] ${content}`
                    : message.kind === "check"
                      ? `[Turno ${message.turnNumber} — teste] ${content}`
                      : message.kind === "combat"
                        ? `[Turno ${message.turnNumber} — ${content}]`
                      : message.kind === "combat-action" || message.kind === "combat-roll" || message.kind === "combat-reaction"
                        ? `[Turno ${message.turnNumber} — combate] ${content}`
                      : message.kind === "hit-points" || message.kind === "sheet-change"
                        ? `[Turno ${message.turnNumber} — ficha] ${content}`
                      : message.kind === "combat-fix"
                        ? `[Turno ${message.turnNumber} — combate corrigido] ${content}`
                      : message.kind === "rest"
                        ? `[Turno ${message.turnNumber} — descanso] ${content}`
                      : message.kind === "rest-request"
                        ? `[Turno ${message.turnNumber} — ${who} pede uma troca depois do descanso] ${content}`
                      : message.kind === "pass"
                        ? `[Turno ${message.turnNumber} — ${who} não fez nada]`
                        : `[Turno ${message.turnNumber} — ${who} declara] ${content}`
        if (size + line.length > maxChars && lines.length > 0) break
        lines.unshift(line)
        size += line.length + 2
    }
    return lines.join("\n\n")
}
