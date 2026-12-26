import { CampaignModel } from "../../models"
import { copies, copyOrigins, type CopyDoc, type GroupTrail } from "../../models/adventures"
import { sessionWithdrawn } from "../history/realtime"
import { buildGraph } from "./graph"
import { readSource, type Source } from "./read"
import { createRemap } from "./remap"
import { gist, reviewTexts, type SeenText } from "./review"

/**
 * O que se sabe do primeiro grupo numa preparação copiada antes da DND-179. Aquelas cópias não guardavam os nomes nem os textos que mudaram com
 * o jogo: eles são lidos de novo na campanha de onde a cópia saiu, enquanto ela ainda é do mesmo mestre. Nada é gravado: a aventura fica como está.
 */
export interface Past {
    names: readonly string[]
    /** Lugar do texto aqui → o que a origem aponta nele. */
    marked: ReadonlyMap<string, { text: string; reason: GroupTrail["marks"][number]["reason"] }>
    /** Lugar do texto aqui → como ele é na origem sem nada do jogo. */
    clean: ReadonlyMap<string, ReadonlySet<string>>
    /** Item que veio desta cópia: um texto dele que não esteja em `clean` não tem como ser conferido. */
    came(id: string): boolean
}

/** Os textos que são da campanha inteira, e não de um item. */
const WHOLE: ReadonlySet<string> = new Set(["story", "rules"])

type Sources = Map<string, Promise<Source>>
/** `path`: campanhas já no caminho. Duas que trocaram trechos entre si não explicam uma à outra. */
export async function readPast(source: Source, path: readonly string[] = [], sources: Sources = new Map()): Promise<Past[]> {
    const old = await copies().find({ targetId: source.campaignId, state: "ready", traced: { $exists: false } }).toArray()
    if (!old.length) return []
    const rows = await copyOrigins().find({ campaignId: source.campaignId, copyId: { $in: old.map((copy) => copy._id) } }, { projection: { itemId: 1, copyId: 1 } }).toArray()
    const items = new Map(old.map((copy) => [copy._id, new Set<string>()]))
    for (const { copyId, itemId } of rows) items.get(copyId)!.add(itemId)
    const found: Past[] = []
    for (const copy of old) found.push(await trace(copy, source, items.get(copy._id)!, [...path, source.campaignId], sources))
    return found
}

async function trace(copy: CopyDoc, { ownerId }: Source, items: ReadonlySet<string>, path: readonly string[], sources: Sources): Promise<Past> {
    const { sourceId, targetId, request } = copy
    const came = (id: string) => items.has(id) || (request.target.kind !== "existing" && WHOLE.has(id))
    // Sem a origem, não há com o que conferir: todo texto que veio dela pede a revisão do mestre.
    if (path.includes(sourceId) || !(await CampaignModel.exists({ _id: sourceId, ownerId }))) return { names: [], marked: new Map(), clean: new Map(), came }
    if (!sources.has(sourceId)) sources.set(sourceId, readSource(sourceId))
    const origin = await sources.get(sourceId)!
    const before = await readPast(origin, path, sources)
    // Sem a data certa do primeiro jogo, um texto que hoje parece anterior a ele pode ter vindo do que já se jogou: nada da origem prova o contrário.
    const undated = origin.plays.some(({ when }) => when && when.precision !== "day") || (await sessionWithdrawn(sourceId))

    // O que foi jogado só depois da cópia não está nela.
    const until = copy.finishedAt ?? copy.updatedAt
    const played = origin.plays.some((play) => play.startedAt <= until)
    const then: Source = played ? origin : { ...origin, plays: [], scripts: new Map() }
    const graph = buildGraph(then, request.version === "original" && origin.original ? "original" : "prepared", new Set(request.current))
    // Os ids saem da cópia e do id de origem: refeitos, apontam os lugares daqui.
    const remap = createRemap({ copyId: copy._id, sourceId, targetId, own: origin.own, reused: new Map() })
    const marked = new Map<string, { text: string; reason: GroupTrail["marks"][number]["reason"] }>()
    const clean = new Map<string, Set<string>>()
    const seen = ({ key, text, reason, before: was }: SeenText) => {
        const place = remap.doc({ key }).key
        if (reason) marked.set(place, { text: gist(text), reason })
        if (!undated) clean.set(place, new Set([...(reason ? [] : [gist(text)]), ...(was === null ? [] : [gist(was)])]))
    }
    reviewTexts(then, graph, { going: new Set(graph.items.keys()), shells: new Set() }, { pasts: before, seen })
    const suspect = played || undated || before.length > 0 || origin.marks.size > 0
    return { names: [...origin.heroes, ...before.flatMap((past) => past.names)], marked, clean, came: suspect ? came : () => false }
}
