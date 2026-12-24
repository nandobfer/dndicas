import { HISTORY_ENTITIES } from "../../history/constants"
import { HISTORY_FACTS } from "../../history/schema"
import { DATA_ONLY, fenced, join, JSON_ONLY, line, type FactRow } from "../structure/prompts"
import type { HistoryBlock } from "./sources"

/**
 * Pedidos da reconstrução (DND-145). Tudo o que o mestre juntou entra como dado delimitado; a resposta só vale depois do esquema e da
 * conferência das citações, dos códigos e das datas.
 */
export interface DatedFact extends FactRow {
    /** Data dita pela fonte, com as palavras dela. */
    when: string
}
const NO_GUESS = "Não invente nada: o que as fontes não dizem fica de fora. Nunca escreva uma data que não esteja nos fatos."
const facts = (rows: readonly DatedFact[]) => rows.map((fact) => `${fact.code} | ${fact.kind} | ${line(fact.name) || "—"} | ${line(fact.text)}${fact.when ? ` | data: ${line(fact.when)}` : ""} | ${line(fact.label)}`).join("\n")
const FACT_HELP = "Cada fato tem código | tipo | nome | texto | data, se houver | fonte."

export const readInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Leia os trechos e liste os fatos: o que aconteceu, quem e o que aparece, onde, e em que situação as coisas ficaram. Deixe de fora regras do jogo, estatísticas e textos editoriais.
${JSON_ONLY} Formato:
{"facts":[{"kind":"","name":"","text":"","passage":"S1","quote":"","when":""}]}
- kind: ${HISTORY_FACTS.join(", ")}. event: algo que aconteceu; state: como as coisas estão agora; loose: o que ficou sem resolver; character: personagem de jogador.
- name: o nome próprio de quem ou do que se trata, como a fonte escreve; vazio se não houver.
- text: o fato em uma ou duas frases suas, completo por si só e com os nomes de quem participou.
- passage: o código do trecho de onde saiu.
- quote: cópia exata de uma frase curta desse trecho que comprove o fato, sem mudar nenhuma palavra.
- when: cópia exata da data da SESSÃO DE JOGO, se o trecho disser ("12/03/2024", "verão de 2024"). Datas do mundo da história não contam. Vazio se não houver.
No máximo 80 fatos.`,
    )
export const readPrompt = (block: HistoryBlock) => join(`Fonte: ${line(block.title)}`, ...block.passages.map((passage) => fenced("material", `[${passage.code}] ${line(passage.label)}\n${passage.text}`)))

export const outlineInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Organize os fatos de uma campanha já jogada em sessões de jogo, da mais antiga para a mais nova. ${FACT_HELP} ${NO_GUESS}
${JSON_ONLY} Formato:
{"sessions":[{"is":null,"title":"","summary":"","facts":["E1"],"date":null}],"contradictions":[{"topic":"","reason":"","a":{"text":"","facts":["E1"]},"b":{"text":"","facts":["E2"]}}],"point":{"title":"","text":"","facts":["E9"],"loose":[{"text":"","facts":["E8"]}]}}
- sessions: se as fontes não separam as sessões, agrupe só pelo que elas deixam claro; prefira poucas sessões a inventar divisões. Fato que não dá para situar fica fora de todas.
- is: o código da sessão registrada (J1…) quando for a mesma; senão, null.
- summary: até três frases.
- date: o código do fato que diz a data daquela sessão, ou null.
- contradictions: só quando duas fontes afirmam coisas que não podem ser verdade ao mesmo tempo.
- point: onde o grupo está agora e o que ficou sem resolver, pelo que as fontes mais recentes dizem; null se elas não disserem.`,
    )
export const outlinePrompt = (rows: readonly DatedFact[], plays: string) => join(fenced("sessoes-registradas", plays), fenced("fatos", facts(rows)))

export const eventsInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Escreva os acontecimentos de cada sessão, na ordem em que ocorreram, juntando num só os fatos que contam a mesma coisa. ${FACT_HELP} ${NO_GUESS}
${JSON_ONLY} Formato:
{"events":[{"session":"J1","is":null,"title":"","text":"","facts":["E1"],"involved":["Nome"],"deduced":false}]}
- session: o código da sessão a que os fatos pertencem.
- is: o código do acontecimento já registrado (Y1…) quando for o mesmo. Nesse caso, text traz só o que o registro ainda não diz, ou vazio.
- text: um ou dois parágrafos, no passado.
- facts: só os fatos que dizem aquilo.
- involved: nomes próprios de quem e do que participou, como estão nos fatos.
- deduced: true se você teve de deduzir algo que nenhum fato diz.`,
    )
export const eventsPrompt = (sessions: readonly { code: string; title: string; facts: readonly DatedFact[] }[], known: string) => join(fenced("acontecimentos-registrados", known), ...sessions.map((row) => fenced("sessao", `[${row.code}] ${line(row.title)}\n${facts(row.facts)}`)))

export const identitiesInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Diga quem é quem. Cada nome citado nas fontes tem um código (N1…); os registros que a campanha já tem têm outro (R1…). ${FACT_HELP} ${NO_GUESS}
${JSON_ONLY} Formato:
{"names":[{"code":"N1","kind":"npc","is":null,"same":null,"text":"","facts":["E1"],"reason":""}]}
- kind: ${HISTORY_ENTITIES.join(", ")}. character: personagem de jogador.
- is: o código do registro da campanha que é a mesma pessoa, lugar ou coisa, ou null.
- same: o código de outro nome desta lista que é a mesma pessoa, só quando os fatos indicarem isso, ou null.
- reason: por que você acha que são os mesmos; vazio se is e same forem null.
- text: o que as fontes dizem dele, em até um parágrafo. Se já houver registro, só o que ele ainda não diz, ou vazio.
Responda uma vez para cada nome da lista.`,
    )
export const identitiesPrompt = (names: string, records: string, rows: readonly DatedFact[]) => join(fenced("nomes", names), fenced("registros", records), fenced("fatos", facts(rows)))

export const relateInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Compare o que aconteceu com o que estava planejado e com o livro da campanha. ${NO_GUESS}
${JSON_ONLY} Formato:
{"links":[{"item":"V1","node":"K1","reason":"","facts":["B1"]}],"current":null}
- item: o código de uma sessão (J…) ou de um acontecimento (V…).
- node: o código do item do plano que ele realizou, ou null.
- reason: o que aconteceu de diferente do plano ou do livro; vazio se foi como planejado.
- facts: os fatos do livro (B…) que mostram a diferença.
- current: o código do item do plano em que o grupo está agora, ou null se não der para saber.
Liste só os itens que tenham node ou reason.`,
    )
export const relatePrompt = (happened: string, plan: string, book: string, point: string) => join(fenced("aconteceu", happened), fenced("ponto-atual", point), fenced("plano", plan), fenced("livro", book))

export const futureInstructions = (own: string, planned: boolean) =>
    join(
        own,
        DATA_ONLY,
        planned
            ? `O mestre confirmou até onde a campanha chegou. Diga o que mudou para a próxima sessão planejada: o que não vale mais, o que ficou em aberto e o que ele precisa ajustar.
${JSON_ONLY} Formato: {"changes":""}
- changes: até três parágrafos curtos. Não reescreva o plano.`
            : `O mestre confirmou até onde a campanha chegou, e não há um plano para o que vem depois. Sugira o caminho, em linhas gerais.
${JSON_ONLY} Formato: {"chapters":[{"title":"","text":""}],"next":{"title":"","text":""}}
- chapters: de um a três capítulos, cada um em até quatro frases, partindo das pontas soltas.
- next: só a próxima sessão, em até dois parágrafos: situação inicial, objetivo e o que pode dar errado. Não prepare as outras.`,
    )
export const futurePrompt = (point: string, recent: string, planned: string) => join(fenced("ponto-atual", point), fenced("aconteceu", recent), fenced("proxima-sessao-planejada", planned))
