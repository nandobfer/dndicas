import { DATA_ONLY, fenced, join, JSON_ONLY, line, type FactRow } from "../structure/prompts"

/** Pedido da escrita do final (DND-173). A leitura dos trechos usa o pedido da reconstrução do histórico. Tudo da campanha entra como dado delimitado. */
export const writeInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `A história terminou. A partir dos fatos já vividos, sugira os textos do final para o mestre revisar. Cada fato tem código | tipo | nome | texto | fonte, do mais antigo ao mais novo.
${JSON_ONLY} Formato:
{"summary":{"title":"","text":"","facts":["E1"]},"consequences":[{"title":"","text":"","facts":["E2"]}],"npcs":[{"npc":"N1","title":"","text":"","facts":["E3"]}],"moments":[{"title":"","text":"","facts":["E4"]}],"epilogues":[{"character":"C1","title":"","text":"","facts":["E5"]}]}
- summary: como a história terminou, em até quatro parágrafos.
- consequences: o que mudou no mundo por causa do grupo, só o que os fatos sustentam. Até 6.
- npcs: o fim que os fatos mostram para quem está na lista de NPCs. Quem não tem um desfecho nos fatos fica de fora.
- moments: as cenas mais marcantes, contadas em um parágrafo. Até 6.
- epilogues: um para cada personagem da lista, com o que pode acontecer com ele depois do fim. É criação: seja coerente com os fatos e não contradiga nenhum.
- facts: os códigos dos fatos em que o texto se baseia. Só o epílogo pode vir sem nenhum; os outros sem fato são descartados.
- Não conte num epílogo o que os fatos mostram como segredo do mestre ou desconhecido por aquele personagem.
- Escreva em português do Brasil, sem códigos nem links dentro dos textos.`,
    )
export const writePrompt = (facts: readonly FactRow[], characters: readonly string[], npcs: readonly string[]) =>
    join(
        fenced("personagens", characters.map((name, i) => `C${i + 1} | ${line(name)}`).join("\n")),
        fenced("npcs", npcs.map((name, i) => `N${i + 1} | ${line(name)}`).join("\n")),
        fenced("fatos", facts.map((fact) => `${fact.code} | ${fact.kind} | ${line(fact.name) || "—"} | ${line(fact.text)} | ${line(fact.label)}`).join("\n")),
    )
