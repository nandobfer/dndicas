import { DEFAULT_ENVIRONMENT, ENVIRONMENT_LABELS, isOpen, type Environment } from "../../battlemaps/environment"
import { frame } from "../../battlemaps/geometry"
import { isFree, type FreePlan } from "../../battlemaps/plan-v2"
import type { Draft } from "../../battlemaps/schema"
import { marksOf, type Mark } from "../../battlemaps/terrain"
import type { CampaignRatio } from "@/lib/ai/providers"
import { dimensions, drawn, DRAWN_STEP } from "./artwork"

/** Pedidos da planta e da arte conforme o ambiente que o mestre confirmou (DND-154). */
const environmentOf = (d: Draft): Environment => d.settings.environment ?? DEFAULT_ENVIRONMENT

/** Formato único das plantas por contornos (DND-158); cada ambiente diz quais listas usa. */
const SHAPES = `Medidas em células, com decimais, a partir do canto superior esquerdo; a grade é só escala, não molde. Toda forma tem shape: polygon {"points":[{"x":1,"y":1},…]} (3 a 60 pontos na ordem do contorno, sem cruzar a si mesmo), ellipse {"x","y","rx","ry"} (x,y no centro), rect {"x","y","w","h"} ou tunnel {"points":[…],"width":2} (faixa que segue a linha). curve true em polygon e tunnel arredonda o traço entre os pontos.`
const FLOORS = `floors é todo o piso por onde se anda; o que fica fora dele é maciço. Pisos com o mesmo group se unem sem parede entre eles; com groups diferentes, só se encostam e há parede entre os dois. natural true é rocha ou terra, sem alvenaria. Toda passagem tem pelo menos 1 célula livre de largura.`
const SOLIDS = `solids são obstáculos altos que impedem a passagem e a visão, também dentro do piso: kind pillar, rock, wall ou building. features são elementos que não bloqueiam ninguém: kind object, vegetation, water, slope, chasm (abismo ou vazio, onde não se anda; um path por cima dele é ponte) ou rune (marca, círculo ou símbolo no chão). barriers são barreiras que a descrição cita, com qualquer shape ou line {"points":[…]}: blocks true só se a descrição diz que impedem a passagem, senão false. Uma runa ou um círculo desenhado no chão é feature, nunca parede.`
/** Em terreno aberto, a construção vista por fora mostra o telhado (DND-162). */
const OUTSIDE = SOLIDS.replace("impedem a passagem e a visão, também dentro do piso", "impedem a passagem, e também a visão quando não são telhado")
const ACCESSES = `accesses são os acessos, com x,y no meio do vão e width em células. Sobre o contorno do piso: mouth (boca natural ou vão livre para fora), passage (ligação livre entre dois pisos), door, locked ou secret (portas de verdade). Em lugar fechado, mouth e portas para fora ficam na borda do mapa, com o piso chegando até ela; dentro do mapa, um vão sempre liga dois pisos que se encostam, nunca um piso e a rocha. Dentro do piso: stairs, hatch ou arrival (escada, alçapão ou ponto por onde se chega). Use só o que existe no lugar: não invente portas nem entradas que a descrição não sustenta.`
const LIGHTS = `"lights":[{"x":3,"y":3,"range":6,"description":"fogueira"}]`
const FAITHFUL = `Desenhe só o que fica dentro deste mapa; lugares apenas mencionados ficam de fora. Dê nomes curtos. Respeite columns e rows.`

const CAVE = `Exemplo num mapa de 15 × 12: JSON {"floors":[{"name":"gruta","group":"gruta","shape":"polygon","natural":true,"curve":true,"points":[{"x":2,"y":3},{"x":7,"y":1.5},{"x":11,"y":4},{"x":9,"y":9},{"x":4,"y":8}]},{"name":"túnel","group":"gruta","shape":"tunnel","natural":true,"curve":true,"width":1.5,"points":[{"x":9,"y":7},{"x":12,"y":10},{"x":15,"y":11}]}],"accesses":[{"kind":"mouth","x":15,"y":11,"width":1.5}],"solids":[{"name":"coluna de pedra","kind":"pillar","shape":"ellipse","x":6,"y":5,"rx":0.6,"ry":0.6}],"features":[{"name":"runas","kind":"rune","shape":"ellipse","x":5,"y":4,"rx":1,"ry":1}],"barriers":[],${LIGHTS}}. ${SHAPES} ${FLOORS} Siga a natureza do lugar: grutas e túneis escavados têm contorno irregular, curvo, diagonal ou ramificado e piso contínuo no mesmo group, sem paredes internas nem portas inventadas; só o que foi construído (porão, cripta, santuário) usa formas regulares e natural false. Um lugar pode misturar os dois. ${SOLIDS} ${ACCESSES} Todo piso se liga a pelo menos um acesso por onde se chega, a não ser que uma barreira com blocks true o isole de propósito. ${FAITHFUL}`
const INDOOR = `Exemplo num mapa de 14 × 8: JSON {"floors":[{"name":"salão","group":"salão","shape":"rect","x":0,"y":0,"w":8,"h":8},{"name":"torre","group":"torre","shape":"ellipse","x":11,"y":4,"rx":3,"ry":3}],"accesses":[{"kind":"door","x":4,"y":8,"width":2},{"kind":"passage","x":8,"y":4,"width":1}],"solids":[],"features":[{"name":"mesa","kind":"object","shape":"rect","x":2,"y":2,"w":2,"h":1}],"barriers":[],${LIGHTS}}. ${SHAPES} ${FLOORS} Cada cômodo tem o próprio group. Salas retas são o normal: prefira rect. Use as outras formas quando a descrição pedir torre circular, salão em L, alcova, parede oblíqua ou corredor curvo. Cômodos vizinhos se encostam na mesma linha, sem folga nem sobreposição. ${SOLIDS} ${ACCESSES} A entrada pode ser uma porta para fora, uma escada, um alçapão ou uma passagem; trancas e segredos são locked e secret. Todos os cômodos se ligam a pelo menos um acesso por onde se chega. ${FAITHFUL}`

const TERRAIN = `O mapa inteiro é terreno contínuo até a borda, sem parede de contorno. paths são caminhos, ruas e trilhas: linhas com pontos e width; o que sai do mapa termina exatamente na borda, e um caminho sempre abre passagem. Deixe circulação livre em volta dos solids e nunca coloque um deles sobre um caminho. Construção em que não se entra, vista por fora, é um solid building, com o contorno do telhado: "seeThrough":true quando se vê o telhado dela de cima (impede a passagem, mas não tapa a visão) e "seeThrough":false só para ruína sem teto ou massa opaca. Objetos, móveis, carroças e cercas baixas são features, nunca building. Não represente lugares fora do enquadramento, nem o interior de construções vistas por fora. Não acrescente construções que a descrição não cita.`
const NATURE = `"paths":[{"name":"estrada de terra","width":2,"points":[{"x":0,"y":3},{"x":12,"y":2}]}],"features":[{"name":"quadro de avisos","kind":"object","shape":"rect","x":6,"y":1,"w":1,"h":0.5}],"solids":[{"name":"rochedo","kind":"rock","shape":"polygon","points":[{"x":13,"y":0},{"x":15,"y":0.5},{"x":14.5,"y":2},{"x":13.2,"y":1.6}]}],"barriers":[]`
const OUTDOOR = `JSON {${NATURE},${LIGHTS}}. Não há salas, pisos, portas nem paredes de contorno: não os inclua. Envie sempre paths, features e solids, mesmo vazias. ${SHAPES} ${OUTSIDE} ${TERRAIN} ${FAITHFUL}`
const MIXED = `JSON {${NATURE},"floors":[{"name":"estábulo","group":"estábulo","shape":"rect","x":1,"y":5,"w":4,"h":3}],"accesses":[{"kind":"door","x":3,"y":5,"width":2}],${LIGHTS}}. ${SHAPES} ${FLOORS.replace("floors é todo o piso por onde se anda; o que fica fora dele é maciço.", "floors são só os cômodos das construções em que se pode entrar; o terreno em volta já é piso e não entra em floors.")} Construção em que se entra vai em floors, nunca em building. Cada construção em floors precisa de ao menos um acesso para o terreno. Nenhum piso fica sobre um caminho. Envie sempre paths, features, solids, floors e accesses, mesmo vazias. ${OUTSIDE} ${ACCESSES} ${TERRAIN} ${FAITHFUL}`

/** O nome do mapa não vai: "A estrada até a cervejaria" traria o destino para dentro da planta. */
export function planPrompt(d: Draft) {
    const { description, style, columns, rows, distance, unit } = d.settings,
        chosen = environmentOf(d)
    const rules = chosen === "outdoor" ? OUTDOOR : chosen === "mixed" ? MIXED : chosen === "underground" ? CAVE : INDOOR
    return `Planeje ${JSON.stringify({ environment: ENVIRONMENT_LABELS[chosen], description, style, columns, rows, distance, unit })}. ${rules}`
}
export const planInstructions = (d: Draft) =>
    ` O ambiente confirmado pelo mestre é ${ENVIRONMENT_LABELS[environmentOf(d)]} e prevalece sobre qualquer instrução anterior.${isOpen(d.settings.environment) ? " Não exija salas nem ambientes conectados." : ""} O formato descrito no pedido também prevalece sobre qualquer outro. Represente somente o que a descrição situa neste lugar.`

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
    const at = ({ name, box: b, at: p }: Mark) =>
        `${name} (${across(b ? drawn(b.x) + drawn(b.w) / 2 : drawn(p.x))}% da largura, ${down(b ? drawn(b.y) + drawn(b.h) / 2 : drawn(p.y))}% da altura)`
    const marks = plan ? marksOf(plan) : [],
        named = (kind: Mark["kind"], fits: (row: Mark) => boolean = () => true) => marks.filter((row) => row.kind === kind && fits(row)),
        open = isOpen(plan?.environment)
    const list = (title: string, items: string[]) => (items.length ? ` ${title}: ${items.join("; ")}.` : "")
    return (
        ` Área do mapa: de ${across(0)}% a ${across(d.settings.columns)}% da largura e de ${down(0)}% a ${down(d.settings.rows)}% da altura da imagem inteira. Só ela será aproveitada: o resto será cortado. Mantenha dentro dela todos os caminhos, elementos e obstáculos, sem ampliar nem deslocar a cena; fora dela, apenas continue ${open ? "o terreno" : "o fundo escuro"}. As posições a seguir são da imagem inteira.` +
        list("Caminhos em ocre", named("path").map((row) => row.name)) +
        list("Elementos", named("feature", (row) => row.detail !== "chasm").map(at)) +
        list("Abismos e vazios escuros", named("feature", (row) => row.detail === "chasm").map(at)) +
        list("Construções vistas pelo telhado, inteiras e cobertas", named("solid", (row) => row.roof === true).map(at)) +
        list("Construções sem telhado, que são ruínas abertas ou massas maciças: mostre as paredes ou a massa de pé, vistas de cima, e nunca as cubra", named("solid", (row) => row.roof === false).map(at)) +
        list("Obstáculos sólidos", named("solid", (row) => row.roof === undefined).map(at)) +
        list("Barreiras em azul-claro, com o aspecto que a descrição dá", named("barrier").map(at)) +
        list("Escadas e alçapões", named("access", (row) => row.detail === "stairs" || row.detail === "hatch").map((row) => at({ ...row, name: row.name || (row.detail === "hatch" ? "alçapão" : "escada") }))) +
        list(open ? "Cômodos em bege, vistos sem telhado" : "Pisos em bege", named("room").map(at))
    )
}
/** O piso natural não pode virar corredor de tijolo, nem a sala construída virar gruta. */
function walls(plan: FreePlan) {
    const natural = plan.floors.filter((row) => row.natural).length
    if (!natural) return "As paredes são construídas e seguem exatamente os contornos retos ou curvos da referência."
    const rock = "contorno de rocha ou terra, irregular e orgânico, sem alvenaria, tijolos, rodapés nem cantos retos"
    return natural === plan.floors.length ? `O limite do piso é ${rock}.` : `O limite dos pisos naturais é ${rock}; só os trechos com traço de parede na referência são construídos.`
}
export function imagePrompt(d: Draft, ratio: CampaignRatio) {
    const { description, style, controlled } = d.settings,
        base = `${description}\n${style}\nBattlemap ortográfico visto de cima.`,
        never = "Sem grade, letras, legendas, símbolos, portas secretas visíveis, criaturas ou perspectiva."
    // A planta manda: é ela que a referência mostra.
    const chosen = d.current.plan?.environment ?? environmentOf(d)
    if (!isOpen(chosen) && isFree(d.current.plan))
        return `${base} Preserve exatamente a posição, o tamanho e o contorno de cada piso, vão, elemento e obstáculo da referência, sem endireitar curvas nem alargar passagens. Tudo fora do piso é maciço e escuro, sem salas nem túneis a mais. ${walls(d.current.plan)} ${chosen === "underground" ? "Ambiente subterrâneo, sem céu nem terreno aberto. " : ""}${places(d, ratio)} ${never} ${controlled ? "Priorize texturas de piso e decoração discreta. A estrutura será reforçada depois." : ""}`
    if (!isOpen(chosen))
        return `${base} Preserve exatamente as margens, pisos, paredes e vãos da referência. ${chosen === "underground" ? "Ambiente subterrâneo, sem céu nem terreno aberto. " : ""}${never} ${controlled ? "Priorize texturas de piso e decoração discreta. A estrutura será reforçada depois." : ""}`
    // A planta separa o telhado da ruína aberta: a arte não pode cobrir as duas.
    const covered = isFree(d.current.plan) && d.current.plan.solids.some((row) => row.kind === "building" && row.seeThrough === false) ? "com telhado, exceto as listadas como sem telhado" : "com telhado"
    const limit =
        chosen === "outdoor"
            ? `Lugar ao ar livre: não desenhe salas, interiores, porões, corredores nem paredes de contorno. Construções aparecem só por fora, ${covered}.`
            : `Lugar ao ar livre com construções: só os cômodos da referência aparecem por dentro. As demais construções aparecem por fora, ${covered}. Não desenhe paredes de contorno no mapa.`
    return `${base} Preserve exatamente a posição e o tamanho dos caminhos, elementos e obstáculos da referência. O terreno em verde continua sem interrupção até a borda da imagem, sem moldura nem margem escura; troque a cor chapada pela textura do lugar descrito. ${limit}${places(d, ratio)} ${never}`
}
