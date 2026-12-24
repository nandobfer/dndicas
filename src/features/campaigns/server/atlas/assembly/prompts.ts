import { ATLAS_LEVEL_LABELS, ATLAS_LEVELS } from "../../../atlas/constants"
import { DATA_ONLY, fenced, join, JSON_ONLY, line } from "../../structure/prompts"
import type { MapPage, PlaceText, SceneText } from "./context"

/** Pedidos da montagem do atlas (DND-155). São próprios: os da estruturação não mudam, e o que já foi pago neles continua valendo. */

const LEVELS = ATLAS_LEVELS.map((level) => `${level} (${ATLAS_LEVEL_LABELS[level]})`).join(", ")

export const placesInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Organize os lugares de uma campanha de RPG num atlas: diga o que fica fisicamente dentro do quê. Trabalhe só com o que os textos dizem.
${JSON_ONLY} Formato:
{"places":[{"code":"L1","level":"city","number":"","top":"","links":[{"to":"L2","type":"inside","quote":""}]}],"scenes":[{"code":"C1","place":"L1","quote":""}]}
- places: um item para cada lugar de <lugares>, com os códigos de <lista>. Nunca invente um código.
- level: ${LEVELS} ou null se não der para saber.
- number: o número ou a letra da área no mapa, só se o texto disser ("área 4"); senão, vazio.
- top: só quando o texto mostrar que este lugar é o nível mais alto da campanha (o mundo, o continente ou a região onde tudo se passa, ou o cenário único da aventura), a cópia exata do pedaço curto que mostra isso. Vazio se o texto não disser: não achar quem o contém não faz dele o mais alto.
- links: cada relação deste lugar com outro da lista. type:
  - inside: este lugar fica fisicamente dentro do outro ("fica em", "dentro de", "bairro de", "sala de").
  - contains: o outro fica dentro deste ("contém", "abriga").
  - path: há um caminho entre eles ("leva a", "estrada para", "liga a").
  - portal: ligação mágica ("destino do portal", "teleporta para").
  - near: estão perto ou a uma distância ("a um dia de viagem de", "ao norte de", "vizinho de").
  - unsure: talvez um fique dentro do outro, mas o texto não deixa claro.
- Caminho, portal e distância nunca querem dizer que um fica dentro do outro.
- quote: cópia exata do pedaço curto do texto que diz isso.
- Se o texto só diz a região distante, use a relação com o lugar mais próximo que ele citar.
- scenes: para cada cena de <cenas>, o lugar da lista em que ela se passa e o trecho que mostra isso; place null se não estiver claro.`,
    )
export const placesPrompt = (book: readonly { code: string; title: string }[], batch: readonly (PlaceText & { code: string })[], scenes: readonly (SceneText & { code: string })[]) =>
    join(
        fenced("lista", book.map((row) => `${row.code} | ${line(row.title)}`).join("\n")),
        fenced("lugares", batch.map((row) => `[${row.code}] ${line(row.title)}\n${row.text}`).join("\n\n")),
        fenced("cenas", scenes.map((row) => `[${row.code}] ${line(row.title)}\n${row.text}`).join("\n\n")),
    )

export const mapsInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Cada página abaixo tem um mapa. Diga qual lugar da campanha cada mapa mostra por inteiro: o mapa de uma masmorra mostra a masmorra, não uma sala dela; o mapa de uma região mostra a região, não uma cidade que aparece nele.
${JSON_ONLY} Formato:
{"pages":[{"code":"P1","place":"L1","name":"","level":"dungeon","sure":true}]}
- pages: um item para cada página.
- place: o código do lugar em <lista>, ou null se ele não estiver nela.
- name: só quando place for null e o mapa mostrar um lugar com nome próprio que não está na lista; senão, vazio.
- level: ${LEVELS} ou null.
- sure: true só se o título, a descrição ou o texto da página deixarem claro.`,
    )
/** O que vai de cada pedido de mapas: a lista de lugares, com as páginas de onde saíram, e o texto de cada página. A confirmação do mestre vale para estes textos. */
export const mapsList = (book: readonly { code: string; title: string; place: PlaceText }[]) =>
    book.map(({ code, title, place: { pages } }) => [code, line(title), pages.length && `páginas ${[...new Set(pages.map((ref) => ref.page))].slice(0, 6).join(", ")}`].filter(Boolean).join(" | ")).join("\n")
export const mapsPage = (row: MapPage) => [`${line(row.title)}, ${line(row.label)}`, row.headings.length && `Títulos: ${row.headings.slice(0, 6).map(line).join("; ")}`, `Imagem: ${line(row.description)}`, row.text && `Texto: ${row.text}`].filter(Boolean).join("\n")
export const mapsPrompt = (list: string, pages: readonly { code: string; content: string }[]) => join(fenced("lista", list), fenced("paginas", pages.map((row) => `[${row.code}] ${row.content}`).join("\n\n")))

export const READING_PROMPT = `Esta é uma página de um material de RPG com um mapa. Ache a área do mapa e os nomes e números escritos nele.
Responda só JSON: {"map":[x0,y0,x1,y1]|null,"labels":[{"text":"","area":[x0,y0,x1,y1]|null,"point":[x,y]|null,"sure":true}]}.
Coordenadas em milésimos de cada eixo, de 0 a 1000, a partir do canto superior esquerdo da página.
map: a área do mapa, sem margens, títulos nem texto corrido em volta. null se for a página inteira.
labels: cada nome de lugar, número ou letra de sala escrito dentro do mapa, exatamente como está. Deixe de fora a legenda, a escala e os títulos.
area: onde o texto está escrito. point: o símbolo ou o meio do lugar que ele nomeia; null se não houver um símbolo próprio. Nunca repita em point a posição do texto.
sure: false quando a leitura ou a posição for duvidosa. Não invente nomes nem posições.`
