import { DEFAULT_ENVIRONMENT, ENVIRONMENT_LABELS, isOpen, type Environment } from "../../battlemaps/environment"
import { frame } from "../../battlemaps/geometry"
import type { Draft, Feature } from "../../battlemaps/schema"
import type { CampaignRatio } from "@/lib/ai/providers"
import { dimensions, drawn, DRAWN_STEP } from "./artwork"

/** Pedidos da planta e da arte conforme o ambiente que o mestre confirmou (DND-154). */
const environmentOf = (d: Draft): Environment => d.settings.environment ?? DEFAULT_ENVIRONMENT

const CLOSED = `JSON {"rooms":[{"name":"salão","x":0,"y":0,"w":8,"h":8}],"openings":[{"axis":"x","x":2,"y":0,"width":2,"kind":"entry"}],"lights":[{"x":3,"y":3,"range":6,"description":"tocha intensa"}]}. Retângulos em células inteiras, largura e altura mínimas 2, sem sobreposição. Inclua corredores como retângulos contíguos. Cada abertura começa em x,y e cresce no eixo axis. entry na borda exterior; passage, door, locked ou secret em borda compartilhada por duas salas. Todos os ambientes devem conectar a uma entrada. Respeite columns e rows.`

const TERRAIN = `O mapa inteiro é terreno contínuo até a borda. paths são caminhos, ruas e trilhas: linhas com pontos em células (aceitam frações, curvas e diagonais) e width em células; o que sai do mapa termina exatamente na borda. features são elementos desenhados que não bloqueiam ninguém: kind object, vegetation, water ou slope. solids são só obstáculos físicos altos que impedem a passagem e a visão: kind building (construção fechada, vista por fora), rock ou wall (muro), em células inteiras. Deixe circulação livre em volta deles e nunca coloque um solid sobre um caminho. Não represente lugares fora do enquadramento, nem o interior de construções vistas por fora. Não acrescente construções que a descrição não cita. Respeite columns e rows.`
const LIGHTS = `"lights":[{"x":3,"y":3,"range":6,"description":"fogueira"}]`
const NATURE = `"paths":[{"name":"estrada de terra","width":2,"points":[{"x":0,"y":3},{"x":12,"y":2}]}],"features":[{"name":"quadro de avisos","kind":"object","x":6,"y":1,"w":1,"h":0.5}],"solids":[{"name":"rochedo","kind":"rock","x":13,"y":0,"w":2,"h":2}]`
const OUTDOOR = `JSON {${NATURE},${LIGHTS}}. Não há salas, corredores, portas nem paredes de contorno: não os inclua. Envie sempre paths, features e solids, mesmo vazias. ${TERRAIN}`
const MIXED = `JSON {${NATURE},"rooms":[{"name":"estábulo","x":1,"y":5,"w":4,"h":3}],"openings":[{"axis":"x","x":2,"y":5,"width":2,"kind":"door"}],${LIGHTS}}. rooms são só os cômodos de construções em que se pode entrar: retângulos em células inteiras, lados mínimos 2, sem sobreposição. Cada construção precisa de ao menos uma abertura para o terreno. openings começam em x,y, crescem no eixo axis e ficam na borda entre um cômodo e o terreno ou entre dois cômodos: kind passage, door, locked ou secret. Nenhum cômodo fica sobre um caminho. Envie sempre paths, features, solids, rooms e openings, mesmo vazias. ${TERRAIN}`

/** O nome do mapa não vai: "A estrada até a cervejaria" traria o destino para dentro da planta. */
export function planPrompt(d: Draft) {
    const { description, style, columns, rows, distance, unit } = d.settings,
        chosen = environmentOf(d)
    const rules = chosen === "outdoor" ? OUTDOOR : chosen === "mixed" ? MIXED : CLOSED
    return `Planeje ${JSON.stringify({ environment: ENVIRONMENT_LABELS[chosen], description, style, columns, rows, distance, unit })}. ${rules}`
}
export const planInstructions = (d: Draft) =>
    ` O ambiente confirmado pelo mestre é ${ENVIRONMENT_LABELS[environmentOf(d)]} e prevalece sobre qualquer instrução anterior.${isOpen(d.settings.environment) ? " Não exija salas nem ambientes conectados." : ""} Represente somente o que a descrição situa neste lugar.`

export const planFailure = (d: Draft) =>
    environmentOf(d) === "outdoor"
        ? "Não foi possível obter uma planta válida para o terreno. Confira a descrição e tente novamente."
        : environmentOf(d) === "mixed"
          ? "Não foi possível obter uma planta válida. Confira a descrição das construções e dos acessos a elas e tente novamente."
          : "Não foi possível obter uma planta válida. Confira conexões, dimensões e entradas e tente novamente."

/**
 * Onde fica a faixa que será recortada e cada forma da referência, em porcentagem da imagem inteira que a IA recebe e devolve. As
 * posições saem do retângulo desenhado na referência, com as casas decimais que o menor passo dele exige nesta grade: dois centros
 * diferentes na referência nunca viram o mesmo ponto no texto.
 */
function places(d: Draft, ratio: CampaignRatio) {
    const plan = d.current.plan,
        image = dimensions(ratio),
        box = frame(d.settings.columns, d.settings.rows, image),
        // O centro soma meia largura ao canto, então anda em meios passos.
        step = (((DRAWN_STEP / 2) * box.size) / Math.max(image.width, image.height)) * 100,
        decimals = Math.ceil(-Math.log10(step)),
        percent = (value: number, total: number) => +((value / total) * 100).toFixed(decimals),
        across = (x: number) => percent(box.left + x * box.size, image.width),
        down = (y: number) => percent(box.top + y * box.size, image.height)
    const at = ({ name, x, y, w, h }: Pick<Feature, "name" | "x" | "y" | "w" | "h">) =>
        `${name} (${across(drawn(x) + drawn(w) / 2)}% da largura, ${down(drawn(y) + drawn(h) / 2)}% da altura)`
    const list = (title: string, items: string[]) => (items.length ? ` ${title}: ${items.join("; ")}.` : "")
    return (
        ` Área do mapa: de ${across(0)}% a ${across(d.settings.columns)}% da largura e de ${down(0)}% a ${down(d.settings.rows)}% da altura da imagem inteira. Só ela será aproveitada: o resto será cortado. Mantenha dentro dela todos os caminhos, elementos e obstáculos, sem ampliar nem deslocar a cena; fora dela, apenas continue o terreno. As posições a seguir são da imagem inteira.` +
        list("Caminhos em ocre", plan?.paths?.map((row) => row.name) ?? []) +
        list("Elementos", plan?.features?.map(at) ?? []) +
        list("Obstáculos sólidos", plan?.solids?.map(at) ?? []) +
        list("Cômodos em bege, vistos sem telhado", plan?.rooms.map(at) ?? [])
    )
}
export function imagePrompt(d: Draft, ratio: CampaignRatio) {
    const { description, style, controlled } = d.settings,
        base = `${description}\n${style}\nBattlemap ortográfico visto de cima.`,
        never = "Sem grade, letras, legendas, símbolos, portas secretas visíveis, criaturas ou perspectiva."
    // A planta manda: é ela que a referência mostra.
    const chosen = d.current.plan?.environment ?? environmentOf(d)
    if (!isOpen(chosen))
        return `${base} Preserve exatamente as margens, pisos, paredes e vãos da referência. ${chosen === "underground" ? "Ambiente subterrâneo, sem céu nem terreno aberto. " : ""}${never} ${controlled ? "Priorize texturas de piso e decoração discreta. A estrutura será reforçada depois." : ""}`
    const limit =
        chosen === "outdoor"
            ? "Lugar ao ar livre: não desenhe salas, interiores, porões, corredores nem paredes de contorno. Construções aparecem só por fora, com telhado."
            : "Lugar ao ar livre com construções: só os cômodos da referência aparecem por dentro. As demais construções aparecem por fora, com telhado. Não desenhe paredes de contorno no mapa."
    return `${base} Preserve exatamente a posição e o tamanho dos caminhos, elementos e obstáculos da referência. O terreno em verde continua sem interrupção até a borda da imagem, sem moldura nem margem escura; troque a cor chapada pela textura do lugar descrito. ${limit}${places(d, ratio)} ${never}`
}
