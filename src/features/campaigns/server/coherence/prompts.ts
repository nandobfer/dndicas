import type { NpcUnit, QuestUnit, SceneUnit } from "../../coherence/units"
import { DATA_ONLY, fenced, join, JSON_ONLY, line } from "../structure/prompts"

/** Pedidos da leitura de coerência e da simulação (DND-143). Textos entram como dados delimitados; a IA só cita códigos que recebeu e nunca corrige nada. */
const CLAIM = `- quote: cópia exata de um trecho curto do texto citado que comprova o que você disse, sem mudar nenhuma palavra. Sem um trecho assim, deixe de fora.
- why: uma ou duas frases, para o mestre, explicando a leitura.
- confidence: "likely" quando dá para entender com clareza; "unsure" quando é só uma suspeita.
- Se não houver nada a apontar, devolva listas vazias. Isso é comum: não procure problema onde não há.`
const passages = (rows: readonly { title: string; label: string; text: string; shared: boolean }[]) => fenced("trechos", rows.map((row, i) => `T${i + 1} | ${line(row.title)} | ${line(row.label)} | ${row.shared ? "os jogadores ouvem ou recebem" : "só o mestre lê"}\n${row.text}`).join("\n\n"))

export const sceneInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Leia uma cena preparada por um mestre de RPG de mesa e confira duas coisas.
1. people: alguém de <ausentes> está morto ou desaparecido no diário. Aponte só quem o texto explica: aparece como fantasma, lembrança, corpo, disfarce, ressuscitado, prisioneiro a resgatar, ou só é assunto da conversa. Se o texto age como se a pessoa estivesse ali viva e presente, não a cite.
2. secrets: um trecho que os jogadores ouvem ou recebem conta, com outras palavras, algo de <segredos>. Citar a pessoa ou o lugar não basta: o trecho precisa entregar o que o segredo esconde.
${JSON_ONLY} Formato:
{"people":[{"person":"P1","passage":"T1","quote":"","why":"","confidence":"likely"}],"secrets":[{"secret":"S1","passage":"T2","quote":"","why":"","confidence":"likely"}]}
${CLAIM}`,
    )
export const scenePrompt = (unit: SceneUnit) =>
    join(
        passages(unit.passages),
        fenced("ausentes", unit.people.map((row, i) => `P${i + 1} | ${line(row.name)} | ${row.status === "dead" ? "morto" : "desaparecido"}`).join("\n")),
        fenced("segredos", unit.secrets.map((row, i) => `S${i + 1} | ${line(row.title)} | ${line(row.text)}`).join("\n")),
    )

export const npcInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Compare o que um NPC de uma campanha de RPG de mesa sabe com o que o roteiro diz que ele sabe, esconde e faz.
<sabe> traz cada informação com a posição dele: quem "acredita" ou "suspeita" pode estar errado, e quem "nega" pode estar mentindo.
clashes: só o que não cabe junto, como afirmar o contrário do que sabe, revelar o que não sabe ou ignorar algo que sabe e que mudaria o que ele faz. Um texto que não toca no assunto não é um choque. Quem mente ou esconde de propósito não está em choque.
${JSON_ONLY} Formato:
{"clashes":[{"known":"K1","passage":"T1","quote":"","why":"","confidence":"likely"}]}
${CLAIM}`,
    )
export const npcPrompt = (unit: NpcUnit) => join(fenced("npc", line(unit.name)), fenced("sabe", unit.known.map((row, i) => `K${i + 1} | ${line(row.stance)} | ${line(row.text)}${row.note ? ` | ${line(row.note)}` : ""}`).join("\n")), passages(unit.passages))

export const questInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Leia as etapas de uma missão de RPG de mesa e diga quais delas só podem ser cumpridas com uma pessoa de <pessoas> viva e ao alcance do grupo: falar com ela, escoltá-la, convencê-la, receber algo dela.
Ser só citada não conta. Encontrar o corpo, vingar ou enterrar alguém não precisa dela viva.
${JSON_ONLY} Formato:
{"needs":[{"step":"E1","person":"P1","why":"","confidence":"likely"}]}
- why: uma frase explicando por que a etapa precisa dela.
- confidence: "likely" quando a etapa diz isso com clareza; "unsure" quando é só uma suspeita.
- Se nenhuma etapa depender de alguém, devolva a lista vazia.`,
    )
export const questPrompt = (unit: QuestUnit) => join(fenced("missao", line(unit.title)), fenced("etapas", unit.steps.map((step, i) => `E${i + 1} | ${line(step)}`).join("\n")), fenced("pessoas", unit.people.map((row, i) => `P${i + 1} | ${line(row.name)}`).join("\n")))

export const simulationInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Um mestre de RPG de mesa quer pensar numa hipótese antes de decidir. NADA disto aconteceu: <hipotese> é uma suposição, e <impactos> é o que o sistema já encontrou que mudaria.
Aponte de 2 a 6 ideias que o sistema não listou, sempre no condicional.
${JSON_ONLY} Formato:
{"ideas":[{"group":"consequence","title":"","text":"","quote":""}]}
- group: "consequence" para algo que poderia acontecer; "path" para um caminho que manteria a história de pé.
- text: uma a três frases para o mestre.
- quote: cópia exata de um trecho curto de <impactos>, <hipotese> ou <contexto> em que a ideia se apoia, sem mudar nenhuma palavra.
- Use só pessoas, lugares e fatos dos textos. Não decida o que os personagens dos jogadores fazem.`,
    )
export const simulationPrompt = (title: string, context: string, impacts: string) => join(fenced("hipotese", title), fenced("contexto", context), fenced("impactos", impacts))
