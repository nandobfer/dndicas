import { z } from "zod"
import type { PlanNode } from "../../plan/types"
import type { PrepRef } from "../../session-prep/schema"
import { sameRef, textsOf, type PrepBlock } from "../../session-prep/types"
import { PREP_BLOCK_LABELS } from "../../session-prep/constants"
import { ROUTE_LABELS, ROUTE_LIMITS as L, SCENE_MODES, type EditableRoute } from "../../session-routes/constants"
import { cluesOf, fixedBy, paceOf, routeScenes, scenePrint } from "../../session-routes/effective"
import type { RouteClue, RouteExtra, RoutePlan, RouteScene, RouteScript } from "../../session-routes/types"
import { aiShape } from "../../structure/schema"
import { cut } from "../chapters/context"
import { withoutJournalLinks } from "../journal/markdown"
import type { StageRequest } from "../structure/ai"
import type { Budget } from "../structure/capacity"
import { StageError } from "../structure/job"
import { DATA_ONLY, fenced, join, JSON_ONLY, line } from "../structure/prompts"

/**
 * O pedido de um caminho de duração (DND-175). A IA vê cenas, pistas, pessoas e mapas por código e só pode citar os que existem: um código
 * desconhecido é descartado. Quem soma os minutos e confere o resultado é o servidor.
 */

export interface RouteInput {
    key: EditableRoute
    /** Quanto o caminho deve durar. */
    minutes: number | null
    planned: number | null
    session: { title: string; summary: string }
    script: RouteScript<PlanNode & { played: boolean }, PrepBlock>
    nodes: readonly PlanNode[]
    before: RoutePlan
    added: readonly string[]
    people: readonly { id: string; name: string }[]
    catalog: Readonly<Record<string, string>>
    maps: readonly { id: string; name: string }[]
    images: readonly { id: string; name: string }[]
}

const codeAt = (letter: string, position: number) => `${letter}${position + 1}`
/** O item de um código como `C2`; nulo se ele não existe. */
function byCode<T>(letter: string, rows: readonly T[], code: string | null | undefined): T | null {
    const match = new RegExp(`^\\[?${letter}(\\d{1,3})\\]?$`, "i").exec(code?.trim() ?? "")
    return match ? (rows[Number(match[1]) - 1] ?? null) : null
}

/** Quem ou o que leva às pistas, na ordem em que o pedido os lista: pessoas citadas primeiro, catálogo depois. */
function sourcesOf({ people, script, catalog }: RouteInput): { ref: PrepRef; name: string }[] {
    const list = people.map((row): { ref: PrepRef; name: string } => ({ ref: { type: "entry", id: row.id }, name: row.name }))
    for (const { content } of cluesOf(script.blocks))
        for (const { source } of content.ways) {
            const name = source?.type === "catalog" ? catalog[`${source.kind}:${source.id}`] : undefined
            if (source && name && !list.some((row) => sameRef(row.ref, source))) list.push({ ref: source, name })
        }
    return list
}

/* ------------------------------------------------------------------ pedido */

const GOALS: Record<EditableRoute, string> = {
    essential: `Monte o caminho ESSENCIAL: a mesma sessão numa noite mais curta. Condense primeiro e pule só o que a história dispensa. Nunca pule uma cena obrigatória. Se uma pista importante estava numa cena pulada, leve-a para uma cena mantida em que alguém possa revelá-la de um jeito natural.`,
    extended: `Monte o caminho ESTENDIDO: a mesma sessão numa noite mais longa. Amplie as cenas que têm mais a oferecer e, se ainda sobrar tempo, crie até ${L.extras} cenas novas com as pessoas, os mapas e os ganchos que já existem. Uma cena nova não pode ser necessária para entender a história: quem jogar o Planejado não a verá.`,
}

const instructions = (own: string, key: EditableRoute) =>
    join(
        own,
        DATA_ONLY,
        `Você ajuda o mestre de RPG de mesa a preparar a mesma sessão com outra duração. Só o mestre lê, e é ele quem decide usar.
${GOALS[key]}
${JSON_ONLY} Formato:
{"scenes":[{"scene":"C1","mode":"","minutes":20,"how":"","transition":""}],"clues":[{"clue":"P1","scene":"C2","how":"","source":"N1"}]${key === "extended" ? ',"extras":[{"after":"C2","title":"","summary":"","text":"","minutes":20,"people":["N1"],"map":"M1","image":"I1"}]' : ""}}
- scenes: só as que mudam. mode: ${SCENE_MODES.filter((mode) => key === "extended" || mode !== "expand").join(", ")} (keep = fica igual, condense = mais curta${key === "extended" ? ", expand = mais longa" : ""}, skip = não acontece).
- minutes: duração da cena neste caminho, inteiro; null só em skip e keep.
- how: em uma a três frases, o que muda na condução da cena.
- transition: como a história chega à cena seguinte. Obrigatória em skip: diga o que os jogadores ficam sabendo do que foi pulado.
- clues: só as pistas de cenas puladas. scene: onde ela passa a ser descoberta. how: como. source: quem ou o que leva a ela, da lista <pessoas>, ou null.${
            key === "extended"
                ? `
- extras: after é a cena que vem antes, ou null no começo. text: como conduzir. people, map e image: só códigos das listas; null ou vazio se nenhum serve.`
                : ""
        }
Use somente os códigos informados. Não crie pessoas, lugares, mapas nem fichas. Cenas marcadas como TRAVADA, JÁ JOGADA ou BLOQUEADA ficam como estão. Uma pista BLOQUEADA não muda de cena: se ela é importante, mantenha a cena em que é descoberta. Não faça uma cena mantida depender de algo pulado.
Cada texto tem até ${L.text} caracteres.`,
    )

const plain = (text: string, max: number) => cut(line(withoutJournalLinks(text)), max)

function promptOf(input: RouteInput, size: number): string {
    const { script, session, minutes, planned, key, before, nodes, maps, images } = input
    const code = new Map(script.scenes.map((scene, i) => [scene.id, codeAt("C", i)]))
    const titles = new Map(nodes.map((node) => [node.id, node.title]))
    const locked = new Set(before.scenes.flatMap((row) => (row.locked ? [row.id] : [])))
    const sources = sourcesOf(input)
    const sourceCode = (ref: PrepRef | null) => {
        const at = ref ? sources.findIndex((row) => sameRef(row.ref, ref)) : -1
        return at < 0 ? null : codeAt("N", at)
    }
    const scenes = script.scenes.map((scene) => {
        const pace = paceOf(script.blocks, scene.id)
        const fixed = fixedBy(scene, script.blocks)
        const needs = scene.requires.flatMap((group) => group.nodeIds.map((id) => code.get(id) ?? titles.get(id) ?? "")).filter(Boolean)
        const marks = [
            (pace?.required ?? true) ? "obrigatória" : "opcional",
            pace?.minutes ? `${pace.minutes} min` : "sem duração",
            needs.length > 0 && `depende de ${needs.join(", ")}`,
            locked.has(scene.id) && "TRAVADA",
            fixed === "played" && "JÁ JOGADA",
            fixed === "locked" && "BLOQUEADA",
        ].filter(Boolean)
        const own = script.blocks.filter((block) => block.sceneId === scene.id && block.content.kind !== "clue" && block.content.kind !== "pace").sort((a, b) => a.order - b.order)
        return [
            `${code.get(scene.id)} | ${line(scene.title)} | ${marks.join(" | ")}`,
            scene.summary && plain(scene.summary, size),
            scene.involved.length > 0 && `Quem participa: ${scene.involved.flatMap((id) => sourceCode({ type: "entry", id }) ?? []).join(", ")}`,
            ...own.map((block) => `- ${PREP_BLOCK_LABELS[block.content.kind]}${block.content.title ? ` "${line(block.content.title)}"` : ""}: ${plain(textsOf(block.content).join(" "), size)}`),
        ].filter(Boolean).join("\n")
    })
    const clues = cluesOf(script.blocks).map(({ sceneId, content, locked: fixed }, i) => {
        const ways = content.ways.map((way) => [plain(way.text, size), way.sceneId && code.get(way.sceneId), sourceCode(way.source)].filter(Boolean).join(" · "))
        return `${codeAt("P", i)} | ${line(content.title)} | ${code.get(sceneId) ?? "?"} | ${content.important ? "IMPORTANTE" : "comum"}${fixed ? " | BLOQUEADA" : ""} | ${plain(content.reveals || content.truth, size)}${ways.length ? ` | formas: ${ways.join("; ")}` : ""}`
    })
    const mine = before.extras.filter((extra) => extra.locked).map((extra) => `${line(extra.title)}: ${plain(extra.summary || extra.text, size)}`)
    const list = (letter: string, rows: readonly { name: string }[]) => rows.map((row, i) => `${codeAt(letter, i)} | ${line(row.name)}`).join("\n")
    return join(
        `Caminho pedido: ${ROUTE_LABELS[key]}, com cerca de ${minutes ?? "?"} minutos.${planned ? ` O roteiro planejado prevê ${planned} minutos.` : ""}`,
        fenced("sessao", [line(session.title), session.summary && plain(session.summary, size)].filter(Boolean).join("\n")),
        fenced("cenas", scenes.join("\n\n")),
        fenced("pistas", clues.join("\n")),
        fenced("pessoas", list("N", sources)),
        key === "extended" && fenced("mapas", list("M", maps)),
        key === "extended" && fenced("imagens", list("I", images)),
        fenced("cenas_novas_do_mestre", mine.join("\n")),
        mine.length > 0 && "As de <cenas_novas_do_mestre> continuam no caminho: conte com elas e não as repita.",
    )
}

/** Quanto de cada texto vai no pedido. O roteiro inteiro, se couber; senão, todos os textos abreviados por igual, e a tela avisa. */
const SIZES = [6000, 1500, 600, 250] as const
function fitted(build: (size: number) => StageRequest, budget: Pick<Budget, "total">): { request: StageRequest; shortened: boolean } {
    for (const [at, size] of SIZES.entries()) {
        const request = build(size)
        if (request.instructions.length + request.prompt.length <= budget.total) return { request, shortened: at > 0 }
    }
    throw new StageError("size", true)
}
export const fittedRequest = (own: string, input: RouteInput, budget: Pick<Budget, "total">) => fitted((size) => ({ instructions: instructions(own, input.key), prompt: promptOf(input, size) }), budget)

/* ------------------------------------------------------------------ resposta */

const { word, name } = aiShape
const text = word(L.text).nullish().catch(null).transform((value) => value ?? "")
const minutes = z.number().transform(Math.round).pipe(z.number().min(1).max(L.minutes)).nullish().catch(null).transform((value) => value ?? null)
const code = z.string().nullish().catch(null).transform((value) => value ?? null)
/** Uma linha malformada sai sozinha. */
const rowsOf = <T extends z.ZodType>(item: T) =>
    z
        .array(item.nullable().catch(null as never))
        .nullish()
        .catch(null)
        .transform((rows) => (rows ?? []).flatMap((row) => (row === null ? [] : [row as NonNullable<z.infer<T>>])))

export const routeOutput = z
    .object({
        scenes: rowsOf(z.object({ scene: z.string(), mode: z.enum(SCENE_MODES), minutes, how: text, transition: text })),
        clues: rowsOf(z.object({ clue: z.string(), scene: z.string(), how: text, source: code })),
        extras: rowsOf(z.object({ after: code, title: name(L.title), summary: word(L.summary).nullish().catch(null).transform((value) => value ?? ""), text, minutes, people: z.array(z.string()).nullish().catch(null).transform((rows) => rows ?? []), map: code, image: code })),
    })
    .refine(({ scenes, extras }) => scenes.length > 0 || extras.length > 0)
export type RouteOutput = z.infer<typeof routeOutput>

/** A proposta com os ids da campanha. A cena obrigatória que a IA pulou volta a ser mantida: só o mestre pode pulá-la. */
export function planOf(output: RouteOutput, input: RouteInput, newId: () => string): RoutePlan {
    const { script, key, maps, images } = input
    const clues = cluesOf(script.blocks)
    const sources = sourcesOf(input)
    const seen = new Set<string>()
    const scenes = output.scenes.flatMap((row): RouteScene[] => {
        const scene = byCode("C", script.scenes, row.scene)
        if (!scene || seen.has(scene.id)) return []
        seen.add(scene.id)
        if (row.mode === "skip" && (paceOf(script.blocks, scene.id)?.required ?? true)) return []
        if (row.mode === "expand" && key === "essential") return []
        const timed = row.mode === "condense" || row.mode === "expand"
        return [{ id: scene.id, mode: row.mode, minutes: timed ? row.minutes : null, how: row.how, transition: row.transition, locked: false, print: scenePrint(scene, script.blocks) }]
    })
    const moved = new Set<string>()
    const placed = output.clues.flatMap((row): RouteClue[] => {
        const [clue, scene] = [byCode("P", clues, row.clue), byCode("C", script.scenes, row.scene)]
        if (!clue || !scene || !row.how || moved.has(clue.id)) return []
        moved.add(clue.id)
        return [{ id: clue.id, sceneId: scene.id, text: row.how, source: byCode("N", sources, row.source)?.ref ?? null }]
    })
    const extras = key === "extended" ? output.extras.slice(0, L.extras).map((row): RouteExtra => ({
        id: newId(), title: row.title, summary: row.summary, text: row.text, minutes: row.minutes,
        // Um lugar que não existe vai para o fim, à vista, e não para o começo.
        after: row.after === null ? null : (byCode("C", script.scenes, row.after)?.id ?? script.scenes.at(-1)?.id ?? null),
        involved: [...new Set(row.people.flatMap((value) => { const ref = byCode("N", sources, value)?.ref; return ref?.type === "entry" ? [ref.id] : [] }))].slice(0, L.involved),
        sceneId: byCode("M", maps, row.map)?.id ?? null, imageId: byCode("I", images, row.image)?.id ?? null, locked: false,
    })) : []
    return { target: input.minutes, scenes, clues: placed, extras }
}

/* ------------------------------------------------------------------ saídas para uma pista */

const openScenes = ({ script, key, before, added }: RouteInput) => {
    const played = new Set(script.scenes.flatMap((scene) => (scene.played ? [scene.id] : [])))
    return routeScenes(script, { key, plan: before, added }).filter((scene) => !scene.out && !played.has(scene.id))
}
const clueInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Uma pista ficou sem lugar porque a cena dela não acontece nesta versão da sessão. Sugira ao mestre outras formas de os jogadores a descobrirem nas cenas que continuam.
${JSON_ONLY} Formato:
{"options":[{"scene":"C1","how":"","source":"N1"}]}
- scene: código de uma das cenas de <cenas>. how: como a pista aparece ali, em uma ou duas frases, sem depender da cena que saiu.
- source: quem ou o que leva a ela, da lista <pessoas>, ou null.
De 2 a ${L.options} opções, em cenas diferentes sempre que der. Use somente os códigos informados e não crie pessoas nem lugares.`,
    )
export function clueRequest(own: string, input: RouteInput, clueId: string, budget: Pick<Budget, "total">): { request: StageRequest; shortened: boolean } {
    const clue = cluesOf(input.script.blocks).find((block) => block.id === clueId)
    const open = openScenes(input)
    if (!clue || !open.length) throw new StageError("invalid", true)
    return fitted((size) => ({
        instructions: clueInstructions(own),
        prompt: join(
            fenced("pista", [`${line(clue.content.title)}${clue.content.important ? " (importante)" : ""}`, plain(clue.content.truth, size), plain(clue.content.reveals, size), ...clue.content.ways.map((way) => `Antes: ${plain(way.text, size)}`)].filter(Boolean).join("\n")),
            fenced("cenas", open.map((scene, i) => {
                const own = input.script.blocks.filter((block) => block.sceneId === scene.id && block.content.kind !== "clue" && block.content.kind !== "pace")
                return [`${codeAt("C", i)} | ${line(scene.title)}`, plain([scene.summary, scene.how, scene.extra?.text, ...own.flatMap((block) => textsOf(block.content))].filter(Boolean).join(" "), size)].filter(Boolean).join("\n")
            }).join("\n\n")),
            fenced("pessoas", sourcesOf(input).map((row, i) => `${codeAt("N", i)} | ${line(row.name)}`).join("\n")),
        ),
    }), budget)
}
export const clueOutput = z.object({ options: rowsOf(z.object({ scene: z.string(), how: text, source: code })) })
export function optionsOf({ options }: z.infer<typeof clueOutput>, input: RouteInput, clueId: string): RouteClue[] {
    const [open, sources] = [openScenes(input), sourcesOf(input)]
    return options.flatMap((row): RouteClue[] => {
        const scene = byCode("C", open, row.scene)
        return scene && row.how ? [{ id: clueId, sceneId: scene.id, text: row.how, source: byCode("N", sources, row.source)?.ref ?? null }] : []
    }).slice(0, L.options)
}
