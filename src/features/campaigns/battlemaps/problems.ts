import type { z } from "zod"

/**
 * O que reprovou uma planta (DND-158), sempre por códigos fixos: serve à tela, ao pedido de correção e ao registro sem levar junto
 * o valor recebido nem qualquer trecho da resposta da IA.
 */
export const MAX_PROBLEMS = 5
const FORMAT = ["missing", "type", "choice", "few", "many", "range"] as const
const GEOMETRY = ["empty", "crossing", "overlap", "narrow", "access", "outside", "crowded", "arrival", "isolated", "segments", "touching", "changed"] as const
export type ProblemReason = (typeof FORMAT)[number] | (typeof GEOMETRY)[number]
export type Problem = { phase: "format" | "geometry"; path: string; reason: ProblemReason }

export const SHAPES = ["polygon", "ellipse", "rect", "tunnel"] as const
export const SOLID_KINDS = ["pillar", "rock", "wall", "building"] as const
export const FEATURE_KINDS = ["object", "vegetation", "water", "slope", "chasm", "rune"] as const
export const ACCESS_KINDS = ["mouth", "passage", "door", "locked", "secret", "stairs", "hatch", "arrival"] as const

/** As únicas chaves que podem aparecer num caminho. Qualquer outra viria da resposta da IA. */
const LISTS: Record<string, string> = { floors: "Piso", solids: "Bloqueio", features: "Elemento", accesses: "Acesso", barriers: "Barreira", paths: "Caminho", lights: "Luz" }
const FIELDS: Record<string, string> = {
    name: "nome",
    group: "grupo",
    shape: "forma",
    points: "pontos",
    curve: "curva",
    natural: "contorno natural",
    kind: "tipo",
    blocks: "bloqueio de passagem",
    x: "posição horizontal",
    y: "posição vertical",
    w: "largura",
    h: "altura",
    rx: "raio horizontal",
    ry: "raio vertical",
    width: "largura",
}

/** Em linguagem de mestre: o que está errado, sem jargão de formato. */
const TEXTS: Record<ProblemReason, string> = {
    missing: "falta uma informação obrigatória",
    type: "uma informação veio em formato inesperado",
    choice: "o valor não é um dos aceitos",
    few: "há itens de menos",
    many: "há itens demais",
    range: "a medida está fora dos limites do mapa",
    empty: "não há piso onde andar",
    crossing: "o contorno cruza a si mesmo",
    overlap: "ocupa o mesmo espaço que outro ambiente",
    narrow: "a passagem tem menos de uma célula",
    access: "não encosta em nenhuma parede ou piso",
    outside: "abre para dentro da rocha ou da parede, sem piso nem borda do mapa do outro lado",
    crowded: "não cabe na parede em que foi colocado",
    arrival: "não há por onde entrar no lugar",
    isolated: "não tem ligação com a entrada",
    segments: "o contorno tem detalhes demais para a mesa",
    touching: "há formas que se tocam de um jeito que a mesa não consegue representar",
    changed: "a correção mudou o que já estava certo",
}
const RULES: Record<ProblemReason, string> = {
    missing: "O campo é obrigatório.",
    type: "Use o tipo de dado pedido no formato.",
    choice: "Use só um dos valores aceitos no formato.",
    few: "Informe a quantidade mínima de itens pedida no formato.",
    many: "Respeite a quantidade máxima de itens do formato.",
    range: "Use números positivos e dentro dos limites do mapa.",
    empty: "Declare em floors todo o piso por onde se anda.",
    crossing: "O contorno de cada polígono não pode cruzar a si mesmo.",
    overlap: "Pisos de grupos diferentes só se encostam. Para formar um piso contínuo, use o mesmo group.",
    narrow: "Toda passagem precisa de pelo menos 1 célula livre de largura.",
    access: "mouth, passage, door, locked e secret ficam sobre o contorno de um piso; stairs, hatch e arrival ficam dentro do piso.",
    outside: "Uma saída para fora fica na borda do mapa, com o piso chegando até ela. Dentro do mapa, um vão liga dois pisos que se encostam; para chegar pelo meio do piso, use stairs, hatch ou arrival.",
    crowded: "O trecho de contorno precisa ter pelo menos a largura do acesso, sem dividir espaço com outro acesso.",
    arrival: "Declare em accesses pelo menos uma forma de chegar: mouth, porta para fora, stairs, hatch ou arrival.",
    isolated: "Todo piso se liga à entrada por contato no mesmo group ou por um acesso. Só uma barreira com blocks true pode isolar. Um abismo (chasm) não liga os dois lados: passe um path por cima como ponte ou declare outra chegada.",
    segments: "Use menos pontos e formas mais simples.",
    touching: "Formas que se encostam só num ponto devem se afastar pelo menos meia célula ou se sobrepor no mesmo group.",
    changed: "Mantenha iguais os elementos que não foram apontados.",
}
const CHOICES: Record<string, readonly string[]> = { "floors.shape": SHAPES, "solids.shape": SHAPES, "features.shape": SHAPES, "barriers.shape": [...SHAPES, "line"], "solids.kind": SOLID_KINDS, "features.kind": FEATURE_KINDS, "accesses.kind": ACCESS_KINDS }

const steps = (path: string) => /^(\w+)(?:\[(\d+)\])?(?:\.(\w+))?/.exec(path)
/** Regra esperada, para quem corrige a planta. */
export function ruleOf({ path, reason }: Problem) {
    const [, list, , field] = steps(path) ?? []
    const choices = reason === "choice" && CHOICES[`${list}.${field}`]
    return choices ? `Valores aceitos: ${choices.join(", ")}.` : RULES[reason]
}
/** Frase para o mestre: "Acesso 3 (tipo): o valor não é um dos aceitos." */
export function describeProblem({ path, reason }: Problem) {
    const [, list, index, field] = steps(path) ?? []
    const name = LISTS[list ?? ""]
    if (!name) return `Planta: ${TEXTS[reason]}.`
    if (index === undefined) return `${name}: ${TEXTS[reason]}.`
    return `${name} ${+index + 1}${field && FIELDS[field] ? ` (${FIELDS[field]})` : ""}: ${TEXTS[reason]}.`
}

/** Caminho com índice, só com chaves do formato: `accesses[2].kind`. */
export function pathOf(path: readonly PropertyKey[]) {
    let text = ""
    for (const key of path) {
        if (typeof key === "number") text += `[${key}]`
        else if (typeof key === "string" && (key in LISTS || key in FIELDS)) text += (text ? "." : "") + key
        else break
    }
    return text
}
function reasonOf(issue: z.core.$ZodIssue): ProblemReason {
    if (issue.code === "invalid_type") return issue.input === undefined ? "missing" : "type"
    if (issue.code === "invalid_value" || issue.code === "invalid_union") return "choice"
    if (issue.code === "too_small" || issue.code === "too_big") {
        if (issue.origin === "number" || issue.origin === "int") return "range"
        return issue.code === "too_small" ? "few" : "many"
    }
    return "type"
}
/** Os erros do formato, sem mensagem do validador nem valor recebido. */
export const problemsOf = (error: z.ZodError): Problem[] =>
    limited(error.issues.map((issue) => ({ phase: "format", path: pathOf(issue.path), reason: reasonOf(issue) })))

export function limited(problems: Problem[]) {
    const seen = new Set<string>()
    return problems.filter(({ path, reason }) => !seen.has(path + reason) && seen.add(path + reason)).slice(0, MAX_PROBLEMS)
}

/** Planta legível, mas reprovada no formato ou na geometria. */
export class PlanError extends Error {
    readonly problems: Problem[]
    readonly phase: Problem["phase"]
    constructor(problems: Problem[]) {
        super("plan")
        this.problems = limited(problems)
        this.phase = this.problems[0]?.phase ?? "geometry"
    }
}
