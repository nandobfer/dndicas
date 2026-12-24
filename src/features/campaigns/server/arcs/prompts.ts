import { TIME_UNITS } from "../../arcs/answers"
import { ARC_LIMITS as L } from "../../arcs/constants"
import { DATA_ONLY, fenced, join, JSON_ONLY, line } from "../structure/prompts"

/** Pedidos da leitura de arcos (DND-141). Textos entram como dados delimitados; a IA só cita códigos que recebeu e nunca soma nem converte. */
const EVIDENCE = `- quote: cópia exata de um trecho curto do texto que comprova o que você disse, sem mudar nenhuma palavra. Sem um trecho assim, deixe de fora.
- why: uma ou duas frases explicando a leitura.
- confidence: "sure" quando o texto diz isso claramente; "likely" quando dá para entender pelo contexto; "unsure" quando é só uma suspeita.`

export const timeInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Leia o que aconteceu em sessões de uma campanha de RPG de mesa e diga quanto tempo passou DENTRO DA HISTÓRIA em cada uma: viagens, descansos, esperas e saltos no tempo.
${JSON_ONLY} Formato:
{"sessions":[{"session":"S1","parts":[{"count":4,"unit":"day","approximate":false,"quote":""}],"why":"","confidence":"likely"}]}
- parts: uma para cada passagem de tempo que o texto conta, na unidade em que ele a conta. Não some nem converta.
- count: o número dito; null quando o texto diz que passou um tempo sem dizer quanto.
- unit: ${TIME_UNITS.join(", ")}.
- approximate: true para "cerca de", "alguns", "quase uma semana".
- Não conte a duração da partida no mundo real, o tempo que passou entre as partidas, prazos futuros, lembranças nem o passado dos personagens.
- O que aconteceu ao mesmo tempo em lugares diferentes conta uma vez só.
- Uma sessão sem nenhuma passagem de tempo no texto não entra na resposta. Não deduza pela distância nem pelo costume.
${EVIDENCE}`,
    )
export const timePrompt = (sessions: readonly { code: string; title: string; text: string }[]) => join(...sessions.map((row) => fenced("sessao", `${row.code} | ${line(row.title)}\n${row.text}`)))

export const hitInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `O mestre de uma campanha de RPG de mesa descreveu fatos que movem os relógios dele. Leia o que já aconteceu e diga quais desses acontecimentos atendem a cada gatilho.
${JSON_ONLY} Formato:
{"hits":[{"fact":"F1","trigger":"G1","quote":"","why":"","confidence":"likely"}]}
- Só vale o que o fato diz que aconteceu. Intenção, ameaça, plano ou tentativa que falhou não atende a um gatilho que pede o feito.
- Falar da mesma pessoa ou lugar não basta: o fato precisa ser aquilo que o gatilho descreve.
- Um fato pode atender a mais de um gatilho. Se nenhum for atendido, devolva a lista vazia.
${EVIDENCE}`,
    )
export const hitPrompt = (triggers: readonly { code: string; clock: string; text: string }[], facts: readonly { code: string; title: string; text: string }[]) =>
    join(
        fenced("gatilhos", triggers.map((row) => `${row.code} | ${line(row.clock)} | ${line(row.text)}`).join("\n")),
        fenced("fatos", facts.map((row) => `${row.code} | ${line(row.title)} | ${line(row.text) || "—"}`).join("\n")),
    )

export const ideasInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Um arco de uma campanha de RPG de mesa acontece longe do grupo. Sugira maneiras de os personagens dos jogadores entrarem nele, a partir do que se sabe deles.
${JSON_ONLY} Formato:
{"ideas":["",""]}
- De 3 a ${L.ideas} ideias diferentes entre si, cada uma com duas ou três frases.
- Diga qual personagem é tocado e por quê: um laço, uma dívida, um segredo, um objetivo dele.
- Ofereça oportunidades, não obrigações: o grupo pode recusar, e a história continua.
- Use só pessoas, lugares e fatos dos textos. Não diga que algo já aconteceu nem decida o que os personagens fazem.`,
    )
export const ideasPrompt = (arc: string, characters: readonly { title: string; text: string }[], recent: readonly string[]) =>
    join(fenced("arco", arc), fenced("personagens", characters.map((row) => `${line(row.title)}: ${line(row.text) || "sem história escrita"}`).join("\n")), fenced("acontecimentos", recent.map(line).join("\n")))
