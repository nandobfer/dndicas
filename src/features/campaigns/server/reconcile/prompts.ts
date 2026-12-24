import { DATA_ONLY, fenced, join, JSON_ONLY, line } from "../structure/prompts"

/** Pedidos dos ajustes (DND-134). Tudo entra como dado delimitado, e a IA só cita códigos que recebeu. */
export interface CauseLine {
    code: string
    title: string
    cause: string
    effect: string
    facts: string[]
}
export interface ItemLine {
    item: string
    kind: string
    place: string
    causes: { code: string; how: string }[]
    canArchive: boolean
    fields: { field: string; label: string; text: string }[]
    earlier?: { field: string; text: string }[][]
}
export interface FixedLine {
    kind: string
    title: string
    why: string
    text: string
}
export interface AdaptRequest {
    place: string
    causes: readonly CauseLine[]
    items: readonly ItemLine[]
    fixed: readonly FixedLine[]
    around: readonly { kind: string; title: string; text: string }[]
    guidance?: string
}

const RULES = `Regras:
- Os acontecimentos são o que o mestre confirmou que a mesa jogou. A preparação é só plano: adapte-a ao que aconteceu, e nunca o contrário.
- Não empurre o grupo de volta ao roteiro. Se o que estava previsto perdeu o sentido, mude o papel dele ou proponha arquivar.
- Mude o mínimo: só os campos que os acontecimentos afetam, mantendo o tamanho, o tom e tudo o que continua valendo. Aproveite pessoas, lugares, pistas e combates que ainda servem.
- Não invente acontecimentos passados, nem afirme que algo foi jogado se não estiver em <acontecimentos>.
- O que está em <fixo> não muda. Adapte o resto em volta dele, sem supor que o grupo chegará lá.
- Links aparecem como [nome](L1). Ao falar da mesma pessoa ou lugar, mantenha o link com o mesmo código. Não crie códigos.
- why: uma ou duas frases para o mestre, dizendo o que mudou e por quê.
- causes: os códigos dos acontecimentos que justificam a proposta, só entre os que o item lista.`

const FORMAT = `${JSON_ONLY} Formato:
{"items":[{"item":"T1","action":"adapt","fields":[{"field":"1","text":""}],"why":"","causes":["C1"]}]}
- action: "adapt" muda os campos em fields, cada um com o texto novo inteiro; "keep" quando o item continua servindo como está; "archive" quando ele não tem mais função e não vale adaptar, só se canArchive for true.
- fields: só os campos que mudam, pelo código deles. Em "keep" e "archive", lista vazia.
- Responda uma vez por item, usando só os itens recebidos.`

export const adaptInstructions = (own: string) => join(own, DATA_ONLY, `Uma sessão de RPG de mesa mudou o rumo da campanha. Revise a parte da preparação que ainda não foi jogada e proponha os ajustes para o mestre conferir.\n${FORMAT}\n${RULES}`)
export const anotherInstructions = (own: string) => join(own, DATA_ONLY, `Uma sessão de RPG de mesa mudou o rumo da campanha. O mestre não quis as propostas anteriores para este item, que estão em earlier. Proponha uma saída diferente delas.\n${FORMAT}\n${RULES}`)

const json = (rows: readonly unknown[]) => (rows.length ? JSON.stringify(rows, null, 1) : "")
export const adaptPrompt = ({ place, causes, items, fixed, around, guidance }: AdaptRequest) =>
    join(
        `Lugar: ${line(place)}`,
        fenced("acontecimentos", causes.map((row) => [`${row.code} | ${line(row.title)} | ${line(row.cause)} | ${line(row.effect)}`, ...row.facts.map((fact) => `  - ${line(fact)}`)].join("\n")).join("\n")),
        fenced("fixo", json(fixed)),
        fenced("ao-redor", json(around)),
        fenced("preparacao", json(items)),
        guidance && fenced("orientacao-do-mestre", guidance),
    )
