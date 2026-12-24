import { DATA_ONLY, fenced, join, JSON_ONLY, line } from "../../structure/prompts"

/** Pedido do posicionamento do elenco num mapa (DND-157). Participantes e tokens entram por códigos curtos: nenhum id sai daqui. */

export interface PersonRow {
    code: string
    name: string
    /** Lado, em casas. */
    side: number
    /** Cenas do roteiro em que ele aparece, pelo número. */
    places: number[]
    /** O que o encontro já decidiu. */
    rules: string[]
}
export interface PlacementSubject {
    places: { title: string; summary: string; script: string[] }[]
    map: string
    rows: string[]
    /** Paredes entre casas livres e portas, que o desenho não mostra. */
    barriers: string[]
    landmarks: string[]
    fixed: string[]
    people: PersonRow[]
}

export const placementInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Posicione o elenco de uma cena de RPG no mapa dela, para o mestre conferir.
${JSON_ONLY} Formato:
{"people":[{"code":"P1","presence":"here","cell":[12,7],"hidden":false,"reason":"","sure":true}]}
- Responda uma vez para cada código de <participantes>, e só para eles.
- presence: "here", está no lugar do mapa quando a cena começa; "later", chega depois; "cited", só falam dele; "away", está em outro lugar (atrás de uma porta que não aparece no mapa, em outra casa, em outra cidade).
- cell: coluna e linha do desenho, a partir de 1. Use casas "." de <mapa>; "~" (água, perigo ou entrada do grupo) só quando a cena pedir; nunca "#". Em "cited" e "away", null.
- <paredes> lista as paredes entre casas livres e as portas: quem está de um lado não está no outro, nem à vista por uma porta fechada.
- Quem ocupa mais de uma casa precisa de espaço em volta. Nunca ponha dois na mesma casa nem em cima de quem está em <fixos>.
- Leia o texto da cena: guardas ficam junto do que guardam, quem conversa fica perto, quem embosca fica fora de vista.
- hidden: true para quem os jogadores ainda não podem ver: escondido, disfarçado de objeto, emboscado ou que chega depois.
- reason: o motivo, tirado do texto, em até 160 caracteres.
- sure: false quando o texto não diz se ele está no lugar. Não chute.
- As regras do encontro escritas em cada participante valem mais que a sua leitura.`,
    )

export const placementPrompt = ({ places, map, rows, barriers, landmarks, fixed, people }: PlacementSubject) =>
    join(
        ...places.map(({ title, summary, script }, i) => fenced("cena", [`Cena ${i + 1}: ${line(title)}`, summary, ...script].filter(Boolean).join("\n"))),
        fenced("mapa", [map, ...rows].join("\n")),
        fenced("paredes", barriers.join("\n")),
        fenced("lugares", landmarks.join("\n")),
        fenced("fixos", fixed.join("\n")),
        fenced("participantes", people.map(({ code, name, side, places: at, rules }) => [code, line(name), `ocupa ${Math.max(1, Math.ceil(side))}x${Math.max(1, Math.ceil(side))}`, at.length ? `cena ${at.join(", ")}` : "sessão inteira", ...rules].join(" | ")).join("\n")),
    )
