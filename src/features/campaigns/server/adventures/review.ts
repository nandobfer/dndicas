import { createHash } from "node:crypto"
import type { CopyVersion, TextArea } from "../../adventures/constants"
import { idsIn } from "../../adventures/refs"
import type { TextDecision } from "../../adventures/schema"
import type { CopyChoice } from "../../adventures/selection"
import type { CopyTextDto } from "../../adventures/types"
import type { GroupTrail } from "../../models/adventures"
import { blocksFor, entryBaseline } from "./baseline"
import { pregenGoes } from "./clean/pregens"
import { containerOf, type Graph } from "./graph"
import type { Past } from "./past"
import type { Source } from "./read"

/**
 * Textos que falam do primeiro grupo (DND-179): os que mudaram depois que o jogo começou e os que citam um personagem dele. O mestre decide um
 * a um. A mesma passada que os encontra é a que aplica as decisões: o que aparece na lista é exatamente o que pode ser trocado. Módulo puro.
 */

/** Campos de texto e o nome deles para o mestre. Um campo fora daqui só entra se tiver mais de uma palavra: os valores internos não têm. */
const FIELDS: Readonly<Record<string, string>> = {
    title: "Título", name: "Nome", summary: "Resumo", text: "Texto", body: "Texto", description: "Descrição", label: "Rótulo", context: "Contexto", tags: "Etiqueta", aliases: "Apelido",
    bond: "Relação com o grupo", motivation: "Motivação", roleplay: "Interpretação", reward: "Recompensa", rarity: "Raridade",
    synopsis: "Sinopse", premise: "Premissa", tone: "Tom", conflict: "Conflito", stakes: "O que está em jogo", background: "História", conditions: "Condições",
    objective: "Objetivo", knows: "O que sabe", hides: "O que esconde", attitude: "Atitude", play: "Como interpretar", truth: "Verdade", reveals: "O que revela", role: "Papel",
    terrain: "Terreno", strategies: "Estratégias", escape: "Fuga", surrender: "Rendição", effects: "Efeitos", trigger: "Gatilho", note: "Anotação", condition: "Quando oferecer", how: "Como conduzir", consequences: "Consequências",
    transition: "Transição", concept: "Conceito", hook: "Gancho", knowledge: "Conhecimento", secrets: "Segredos", combat: "Combate", ties: "Ligações com a aventura", notes: "Anotações", masterNotes: "Anotações do mestre", history: "História", guidance: "Orientação", prompt: "Pedido de imagem", alerts: "Aviso", warnings: "Aviso",
}
/** Derivados de outro texto, marcas internas ou de onde veio o que está escrito. */
const SKIP: ReadonlySet<string> = new Set(["search", "refs", "images", "sources", "trace", "print", "key", "operation", "stamp", "imprint", "slug", "photo", "portraitKey", "portraitFrame", "catalog", "metered", "url", "color"])
/** Listas em que cada linha é o próprio texto: sem ele, a linha não diz nada e sai. */
const LINES: ReadonlySet<string> = new Set(["aliases"])
/** Listas cujas linhas precisam de texto e são apontadas por outras partes: ficam no lugar, à espera de outro. */
const NEEDED: ReadonlySet<string> = new Set(["ways", "conditions", "choices", "consequences", "opportunities", "steps", "checks"])
export const BLANK = { title: "Sem título", name: "Sem nome", text: "A escrever" } as const

interface Spot {
    path: string
    field: string
    /** A lista em que o objeto do texto está. */
    list: string
}
/** Devolve o texto que fica, ou nulo para tirá-lo. */
type Visit = (text: string, spot: Spot) => string | null

const isPlain = (value: object) => {
    const proto: unknown = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}
const isId = (text: string) => idsIn(text)[0]?.length === text.length
const rowKey = (row: unknown, index: number) => {
    const id = (row as { id?: unknown; _id?: unknown } | null)?.id ?? (row as { _id?: unknown } | null)?._id
    return id === undefined || id === null ? String(index) : `#${String(id)}`
}
const emptied = ({ field, list }: Spot) => (field === "title" ? BLANK.title : field === "name" ? BLANK.name : field === "text" && NEEDED.has(list) ? BLANK.text : "")

/** O mesmo valor, com cada texto passado por `visit`. Sem mudança, o próprio objeto. */
function mapTexts(value: unknown, visit: Visit, path = "", field = "", list = ""): unknown {
    if (typeof value === "string") {
        if (!value.trim() || isId(value) || (!FIELDS[field] && !/\S\s+\S/.test(value))) return value
        const spot = { path, field, list }
        return visit(value, spot) ?? emptied(spot)
    }
    if (!value || typeof value !== "object") return value
    if (Array.isArray(value)) {
        const rows = value.flatMap((row: unknown, index) => {
            const at = `${path}[${rowKey(row, index)}]`
            if (typeof row === "string") {
                const next = !row.trim() || isId(row) ? row : visit(row, { path: at, field, list: field })
                return next === null ? [] : [next]
            }
            let gone = false
            const next = mapTexts(row, LINES.has(field) ? (text, spot) => {
                const kept = visit(text, { ...spot, field })
                gone ||= kept === null
                return kept
            } : visit, at, field, field)
            return gone ? [] : [next]
        })
        return rows.length === value.length && rows.every((row, index) => row === value[index]) ? value : rows
    }
    if (!isPlain(value)) return value
    let changed = false
    const next = Object.entries(value).map(([name, inner]) => {
        const to = SKIP.has(name) ? inner : mapTexts(inner, visit, path ? `${path}.${name}` : name, name, list)
        changed ||= to !== inner
        return [name, to] as const
    })
    return changed ? Object.fromEntries(next) : value
}

interface Carrier {
    area: TextArea
    id: string
    title: string
    /** O item que diz de que cópia ele veio, quando não é ele mesmo. */
    of?: string
    /** Como estava antes do jogo. Ausente: não se sabe. */
    before?: unknown
    /** Há prova de que `before` foi gravado antes da primeira partida. */
    dated?: boolean
    /** Mudou, e não há como dizer o quê. */
    lost?: boolean
}
type Rewrite = <T>(value: T, carrier: Carrier) => T

/** Passa por tudo o que vai e tem texto do mestre. */
function eachText(source: Source, graph: Graph, choice: Pick<CopyChoice, "going" | "shells">, run: Rewrite): { source: Source; graph: Graph } {
    const { rows } = source
    const { going, shells } = choice
    const revised = graph.version === "prepared" && source.plays.length > 0
    const opened = (id: string) => going.has(id) && !shells.has(id)
    const firstPlay = source.plays[0]?.startedAt ?? null
    const nodeTitles = new Map(graph.content.nodes.map((node) => [node.id, node.title]))
    const titleOf = (id: string | null | undefined) => nodeTitles.get(id ?? "") ?? graph.items.get(id ?? "")?.title ?? ""

    const docs = new Map(rows.campaign_journal_entries.map((doc) => [String(doc._id), doc]))
    const texts = new Map([...graph.texts].map(([id, text]) => {
        if (!going.has(id)) return [id, text]
        const past = entryBaseline(docs.get(id)!, source.entryVersions.get(id) ?? [], firstPlay, "original")
        const carrier: Carrier = { area: "entry", id, title: text.content.title, before: past.change === "play" ? past.before.content : undefined, dated: past.dated, lost: past.change === "lost" }
        return [id, { ...text, content: run(text.content, carrier) }]
    }))

    const original = revised ? source.original?.content : undefined
    /** O plano original e o roteiro de uma partida podem ter sido guardados com o jogo já em andamento. */
    const early = (at: number) => firstPlay !== null && at <= firstPlay
    const dated = Boolean(original && early(source.original!.createdAt.getTime()))
    const nodesBefore = new Map((original?.nodes ?? []).map((node) => [node.id, node]))
    const arcsBefore = new Map((original?.arcs ?? []).map((arc) => [arc.id, arc]))
    const content = {
        ...graph.content,
        // De um item que só dá lugar a outro, vão o nome e o resumo.
        nodes: graph.content.nodes.map((node) => {
            if (!going.has(node.id)) return node
            const carrier: Carrier = { area: "plan", id: node.id, title: node.title, before: nodesBefore.get(node.id), dated }
            return shells.has(node.id) ? { ...node, ...run({ title: node.title, summary: node.summary }, carrier) } : run(node, carrier)
        }),
        paths: graph.content.paths.map((path) => (going.has(path.from) && going.has(path.to) ? run(path, { area: "plan", id: path.id, of: path.from, title: `${titleOf(path.from)} → ${titleOf(path.to)}` }) : path)),
        arcs: graph.content.arcs.map((arc) => run(arc, { area: "plan", id: arc.id, title: arc.title, before: arcsBefore.get(arc.id), dated })),
        story: graph.content.story && run(graph.content.story, { area: "plan", id: "story", title: "História da campanha", before: original?.story ?? undefined, dated }),
    }

    // O roteiro da primeira partida é guardado no instante em que ela começa; o de uma registrada depois, não.
    const opening = source.plays[0] && !source.plays[0].origin ? source.plays[0].sessionId : null
    const played = new Map(revised ? blocksFor(source, "original").map((block) => [block._id, block]) : [])
    const blockGoing = (id: string, holder: string, fight: boolean) => (fight ? going.has(id) : opened(holder))
    const blocks = graph.blocks.map((block) => {
        const holder = containerOf(block)
        if (!blockGoing(block._id, holder, block.content.kind === "encounter")) return block
        const { content: written, suggestion, alerts } = block
        const was = played.get(block._id)
        return { ...block, ...run({ content: written, suggestion, alerts }, { area: "script", id: block._id, title: titleOf(holder), before: was && { content: was.content }, dated: was && (early(was.updatedAt) || (opening !== null && was.sessionId === opening)) }) }
    })

    const mapIn = <T extends { _id: unknown }>(list: T[], goes: (row: T) => boolean, area: TextArea, title: (row: T) => string) => list.map((row) => (goes(row) ? run(row, { area, id: String(row._id), title: title(row) }) : row))
    const held = new Map(graph.blocks.map((block) => [block._id, block]))
    return {
        graph: { ...graph, texts, content, blocks },
        source: {
            ...source,
            houseRules: run({ text: source.houseRules }, { area: "plan", id: "rules", title: "Regras da casa" }).text,
            rows: {
                ...rows,
                campaign_encounters: rows.campaign_encounters.map((row) => {
                    if (!going.has(row._id)) return row
                    const { areas, waves, alternatives } = row
                    return { ...row, ...run({ areas, waves, alternatives }, { area: "encounter", id: row._id, title: titleOf(row._id) }) }
                }),
                campaign_session_routes: rows.campaign_session_routes.map((row) => (opened(row._id) ? { ...row, routes: run(row.routes, { area: "route", id: row._id, title: titleOf(row._id) }) } : row)),
                campaign_pregens: rows.campaign_pregens.map((row) => {
                    if (!going.has(String(row._id)) || !pregenGoes(row)) return row
                    const { brief, sheet, items, spells, attacks, traits, feats } = row
                    return { ...row, ...run({ brief, sheet, items, spells, attacks, traits, feats }, { area: "pregen", id: String(row._id), title: row.sheet.name }) }
                }),
                campaign_npcs: rows.campaign_npcs.map((row) => {
                    if (!going.has(String(row._id))) return row
                    const { statBlock, masterNotes } = row
                    return { ...row, ...run({ statBlock, masterNotes }, { area: "npc", id: String(row._id), title: titleOf(String(row._id)) }) }
                }),
                campaign_cast_members: rows.campaign_cast_members.map((row) => {
                    const goes = row.places.length ? row.places.some(({ blockId }) => held.has(blockId) && blockGoing(blockId, containerOf(held.get(blockId)!), held.get(blockId)!.content.kind === "encounter")) : opened(row.sessionId)
                    if (!goes) return row
                    const { name, token, written, suggestion, warnings, sheet, image } = row
                    const next = run({ name, token, written, suggestion, warnings, sheet, image }, { area: "cast", id: row._id, of: row.sessionId, title: name })
                    // A chave de quem não tem registro é o próprio nome: outro nome pede que a linha seja achada pelo lugar.
                    return { ...row, ...next, key: next.name === name ? row.key : `row:${row._id}` }
                }),
                campaign_scene_descriptions: rows.campaign_scene_descriptions.map((row) => {
                    if (!opened(row._id)) return row
                    const { request, suggestion } = row
                    return { ...row, ...run({ request, suggestion }, { area: "place", id: row._id, title: titleOf(row._id) }) }
                }),
                campaign_scene_preps: mapIn(rows.campaign_scene_preps, (row) => opened(row._id), "place", (row) => titleOf(row._id)),
            },
        },
    }
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const whole = (name: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, flags)
/** O nome inteiro, de qualquer jeito, ou o primeiro nome, escrito como nome. Uma vez por personagem citado. */
function nameFinder(heroes: readonly string[]) {
    const rules = heroes.flatMap((name) => {
        const [first = ""] = name.split(/\s+/)
        return [{ name, rules: [whole(name, "iu"), ...(first !== name && first.length > 2 ? [whole(first, "u")] : [])] }]
    })
    return (text: string) =>
        rules.flatMap(({ name, rules: ways }) => {
            const found = ways.map((rule) => rule.exec(text)).find(Boolean)
            return found ? [{ name, at: found.index }] : []
        })
}

const EXCERPT = 240
/** Os links viram só o nome: o mestre lê o texto, e não os endereços. */
const readable = (text: string) => text.replace(/!?\[([^\]]*)\]\(#[^)]*\)/g, "$1").replace(/\s+/g, " ").trim()
/** Só o que está escrito: a cópia troca os ids e devolve ao segredo o que o grupo tinha revelado. */
export const gist = (text: string) => idsIn(readable(text)).reduce((left, id) => left.replaceAll(id, ""), readable(text)).replace(/\[!([^\]:]+)(?::[^\]]*)?\]/g, (_, kind: string) => `[!${/^revelado$/i.test(kind) ? "revelar" : kind.toLowerCase()}]`).replace(/\[x\]/gi, "[ ]").replace(/\s+/g, " ").trim()
function excerptAt(text: string, at: number) {
    const start = Math.max(0, Math.min(at - EXCERPT / 3, text.length - EXCERPT))
    const from = start === 0 ? 0 : text.indexOf(" ", start) + 1 || start
    return `${from > 0 ? "…" : ""}${text.slice(from, from + EXCERPT).trim()}${from + EXCERPT < text.length ? "…" : ""}`
}
const differsAt = (a: string, b: string) => {
    let at = 0
    while (at < a.length && a[at] === b[at]) at++
    return at
}
export const textPrint = (text: string) => createHash("sha256").update(text).digest("base64url").slice(0, 22)

export interface Review {
    texts: CopyTextDto[]
    source: Source
    graph: Graph
    /** Sem decisão do mestre para o texto como ele está agora. */
    pending: CopyTextDto[]
    /** O que continua falando do grupo depois das decisões, com os ids da origem. */
    trail: { names: string[]; marks: (GroupTrail["marks"][number] & { id: string })[] }
}
/** Um texto visto na passada. `reason`: por que ele é apontado, se for. `before`: o de antes do jogo, quando há prova de que é mesmo de antes e ele não fala do grupo. */
export type SeenText = { key: string; text: string; reason: GroupTrail["marks"][number]["reason"] | null; before: string | null }
interface ReviewOptions {
    decisions?: readonly TextDecision[]
    /** O que veio de cópias que não guardavam as marcas do grupo. */
    pasts?: readonly Past[]
    seen?: (text: SeenText) => void
}
/** Lista os textos e devolve a origem com cada um como o mestre decidiu. */
export function reviewTexts(source: Source, graph: Graph, choice: Pick<CopyChoice, "going" | "shells">, { decisions = [], pasts = [], seen }: ReviewOptions = {}): Review {
    const find = nameFinder([...new Set([...source.heroes, ...pasts.flatMap((past) => past.names)])])
    const people = new Set([...source.characters, ...source.rows.campaign_journal_entries.flatMap((doc) => (doc.draft.subject?.kind === "character" ? [String(doc._id)] : []))])
    const decided = new Map(decisions.map((row) => [row.key, row]))
    const texts: CopyTextDto[] = []
    const pending: CopyTextDto[] = []
    const names = new Set<string>()
    const marks: Review["trail"]["marks"] = []

    const pointed = (text: string) => people.size > 0 && idsIn(text).some((other) => people.has(other))
    /** O que a origem diz deste texto; `unknown`: veio dela, e não há como conferir. */
    const traced = (key: string, item: string, text: string) => {
        if (!pasts.length) return undefined
        const written = gist(text)
        for (const { marked, clean, came } of pasts) {
            const mark = marked.get(key)
            if (mark?.text === written) return mark.reason
            if (written && came(item) && !clean.get(key)?.has(written)) return "unknown" as const
        }
        return undefined
    }

    const run: Rewrite = (value, { area, id, of = id, title, before, dated, lost }) => {
        const past = new Map<string, string>()
        if (before) mapTexts(before, (text, { path }) => (past.set(path, text), text))
        return mapTexts(value, (text, { path, field }) => {
            const was = past.get(path)
            const plain = readable(text)
            const cited = find(plain)
            const [named] = cited
            const key = `${area}:${id}:${path}`
            const marked = source.marks.get(key) ?? traced(key, of, text)
            const linked = !named && (marked === "name" || pointed(text))
            const old = was !== undefined && was !== text ? readable(was) : null
            const changed = old !== null || (Boolean(lost) && field === "body") || marked === "play"
            const found = named || linked ? "name" as const : changed ? "play" as const : marked === "unknown" ? marked : null
            seen?.({ key, text, reason: found, before: dated && old !== null && !find(old).length && !pointed(was!) ? was! : null })
            // O mestre confere os dois textos: a decisão cai se o de agora ou o de antes do jogo mudar.
            const print = textPrint(old === null ? text : `${text}\0${was}`)
            const decision = decided.get(key)
            // O texto que ele quis tirar ou trocar deixou de ser apontado: a escolha dele não pode sumir em silêncio.
            if (!found && !(decision?.use === "omit" || (decision?.use === "before" && decision.print !== print))) return text
            const reason = found ?? "play"
            const row: CopyTextDto = { key, print, area, title, field: FIELDS[field] ?? "Texto", reason, name: named?.name ?? null, excerpt: excerptAt(plain, named?.at ?? (old === null ? 0 : differsAt(plain, old))), before: old === null ? null : excerptAt(old, differsAt(old, plain)) }
            texts.push(row)

            if (decision?.use === "omit") return null
            const valid = decision?.print === print
            if (valid && decision.use === "before" && was !== undefined) {
                for (const { name } of find(readable(was))) names.add(name)
                return was
            }
            if (!valid || decision.use === "before") pending.push(row)
            for (const { name } of cited) names.add(name)
            // O que cita um nome é achado pelo nome, enquanto o mestre não o tirar dali.
            if (!named) marks.push({ id, key, reason })
            return text
        }) as typeof value
    }
    const next = eachText(source, graph, choice, run)
    return { texts, ...next, pending, trail: { names: [...names], marks } }
}

export interface Compared {
    added: string[]
    removed: string[]
    changed: string[]
    entries: string[]
}
/** O que mudou da versão original para a revisada. Nulo: não há as duas. */
export function compareVersions(source: Source, graphOf: (version: CopyVersion) => Graph): Compared | null {
    if (!source.original) return null
    const [before, after] = [graphOf("original"), graphOf("prepared")]
    // O que o jogo marca no plano não é mudança na preparação, e nada disso vai.
    const written = (graph: Graph) => {
        const inside = new Map<string, unknown[]>()
        for (const block of graph.blocks) inside.set(containerOf(block), [...(inside.get(containerOf(block)) ?? []), [block._id, block.content]])
        return new Map(graph.content.nodes.map((node) => [node.id, { title: node.title, text: JSON.stringify([{ ...node, status: null, entryId: null, order: null }, (inside.get(node.id) ?? []).map((row) => JSON.stringify(row)).sort()]) }]))
    }
    const [old, now] = [written(before), written(after)]
    const titles = (rows: Iterable<[string, { title: string }]>) => [...rows].map(([, row]) => row.title)
    return {
        added: titles([...now].filter(([id]) => !old.has(id))),
        removed: titles([...old].filter(([id]) => !now.has(id))),
        changed: titles([...now].filter(([id, row]) => old.has(id) && old.get(id)!.text !== row.text)),
        entries: [...after.texts].flatMap(([id, text]) => {
            const was = before.texts.get(id)
            const same = was && !before.items.get(id)?.born && JSON.stringify([was.content.title, was.content.body, was.content.details ?? null]) === JSON.stringify([text.content.title, text.content.body, text.content.details ?? null])
            return same ? [] : [text.content.title]
        }),
    }
}
