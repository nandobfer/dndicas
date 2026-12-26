import { applyEdit, PlanError } from "../plan/commands"
import { PLAN_LIMITS, SESSION_SIZES, type SessionSize } from "../plan/constants"
import { planIssues } from "../plan/reachability"
import type { PlanChanges, PlanCommand, PlanSession } from "../plan/schema"
import { planTree } from "../plan/tree"
import type { PlanContent, PlanNode } from "../plan/types"
import type { MilestoneBeat } from "../structure/constants"
import { CHAPTER_LIMITS, type ChapterPace } from "./constants"
import type { ChapterPacing, PlanPacing, SessionDraft } from "./types"
import { hasHappened, type LivedEntries } from "../plan/view"

/**
 * Divisão de um capítulo em sessões (DND-129). A IA só estima o tempo de cada situação ou marco; somar, dividir, unir e reordenar
 * é conta do servidor e da tela, sem pagar de novo. Módulo puro, usado na proposta e no plano já aplicado.
 */

export interface SessionUnit {
    id: string
    title: string
    /** Tempo de mesa em ritmo normal. */
    minutes: number
    /** Quão bom é parar logo depois: 0 (no meio da ação) a 3 (gancho perfeito). */
    stop: number
    requires: readonly string[]
    /** Só na one-shot (DND-169). */
    required?: boolean
    beat?: MilestoneBeat | null
    /** Só na one-shot: ninguém estimou, e `minutes` é um valor comum que serve apenas para dividir. */
    guess?: true
}

const PACE_FACTOR: Record<ChapterPace, number> = { calm: 1.25, normal: 1, intense: 0.8 }
/** Duração usada só para dividir quando o mestre não disse a dele: nunca aparece. */
const USUAL = 210
/** Peso de parar num momento ruim, diante de uma sessão fora da duração. */
const STOP_WEIGHT = 0.35

export const paced = (minutes: number, pace: ChapterPace) => Math.max(5, Math.round((minutes * PACE_FACTOR[pace]) / 5) * 5)
export const sizeOf = (minutes: number): SessionSize => (minutes < 120 ? "short" : minutes <= 240 ? "medium" : "long")
export const minutesOf = (covers: readonly string[], units: ReadonlyMap<string, SessionUnit>, pace: ChapterPace) => covers.reduce((sum, id) => sum + (units.has(id) ? paced(units.get(id)!.minutes, pace) : 0), 0)

/** O que o plano guarda: sem a duração do grupo, só o tamanho, sem nenhum número. */
export function estimateOf(covers: readonly string[], units: ReadonlyMap<string, SessionUnit>, { minutes, pace }: PlanPacing): PlanSession {
    const total = minutesOf(covers, units, pace)
    const known = minutesOf(covers.filter((id) => !units.get(id)?.guess), units, pace)
    return {
        minutes: minutes && known ? Math.min(PLAN_LIMITS.minutes, known) : null,
        size: total ? sizeOf(total) : null,
        covers: covers.slice(0, PLAN_LIMITS.covers).map((id) => {
            const unit = units.get(id)
            return { id, minutes: minutes && unit && !unit.guess ? paced(unit.minutes, pace) : null, ...(unit?.required === undefined ? {} : { required: unit.required }) }
        }),
    }
}

/** A ordem da IA, adiando o que depende de algo que ainda não veio. */
export function orderUnits(units: readonly SessionUnit[]): SessionUnit[] {
    const all = new Set(units.map((unit) => unit.id))
    const placed = new Set<string>()
    const left = [...units]
    const out: SessionUnit[] = []
    while (left.length) {
        const at = left.findIndex((unit) => unit.requires.every((id) => !all.has(id) || placed.has(id)))
        const [unit] = left.splice(Math.max(0, at), 1)
        placed.add(unit!.id)
        out.push(unit!)
    }
    return out
}

/** A melhor divisão para cada quantidade de sessões. `endAt`: a última sessão começa nesta unidade ou antes. */
function divider(ordered: readonly SessionUnit[], sums: readonly number[], target: number, endAt = Infinity) {
    const n = ordered.length
    const price = (from: number, to: number) => ((sums[to]! - sums[from]! - target) / target) ** 2 + (to < n ? (STOP_WEIGHT * (3 - ordered[to - 1]!.stop)) / 3 : 0)
    const most = Math.min(n, CHAPTER_LIMITS.sessions)
    /** `best[k][i]`: menor custo das `i` primeiras unidades em `k` sessões, e onde a última começa. */
    const best: { cost: number; from: number }[][] = [Array.from({ length: n + 1 }, (_, i) => ({ cost: i ? Infinity : 0, from: 0 }))]
    for (let k = 1; k <= most; k++) {
        best.push(
            Array.from({ length: n + 1 }, (_, to) => {
                let found = { cost: Infinity, from: 0 }
                for (let from = k - 1; from < to && (to < n || from <= endAt); from++) {
                    const cost = best[k - 1]![from]!.cost + price(from, to)
                    if (cost < found.cost) found = { cost, from }
                }
                return found
            }),
        )
    }
    return {
        most,
        cost: (k: number) => best[k]?.[n]!.cost ?? Infinity,
        groups: (count: number) => {
            const groups: string[][] = []
            for (let k = count, to = n; k > 0; k--) {
                const { from } = best[k]![to]!
                groups.unshift(ordered.slice(from, to).map((unit) => unit.id))
                to = from
            }
            return groups
        },
    }
}
const bestCount = ({ most, cost }: ReturnType<typeof divider>) => Array.from({ length: most }, (_, i) => i + 1).reduce((a, b) => (cost(b) < cost(a) ? b : a))

/** Até duas divisões, da que tem menos para a que tem mais sessões. Cada uma é uma lista de grupos de unidades, na ordem. */
export function suggest(ordered: readonly SessionUnit[], { minutes, pace, oneShot }: ChapterPacing): string[][][] {
    const n = ordered.length
    if (!n) return []
    if (oneShot) return suggestShot(ordered, pace, oneShot)
    const target = minutes ?? USUAL
    const sums = [0]
    for (const unit of ordered) sums.push(sums.at(-1)! + paced(unit.minutes, pace))
    const division = divider(ordered, sums, target)
    const { cost, groups, most } = division
    const first = bestCount(division)
    // A outra opção é a vizinha mais próxima do desejado, desde que as sessões dela ainda façam sentido.
    const second = [first - 1, first + 1].filter((k) => k >= 1 && k <= most && sums[n]! / k >= target * 0.5 && sums[n]! / k <= target * 1.7).sort((a, b) => cost(a) - cost(b))[0]
    return [first, ...(second ? [second] : [])].sort((a, b) => a - b).map(groups)
}

/** Onde o fim da aventura começa: no clímax ou, sem ele, na conclusão. */
function endOf(ordered: readonly SessionUnit[]): number {
    const climax = ordered.findIndex((unit) => unit.beat === "climax")
    return climax < 0 ? ordered.findIndex((unit) => unit.beat === "conclusion") : climax
}

/**
 * Em quantas das sessões previstas dá para dividir, com o fim da aventura inteiro na última. `short`: o que impede chegar ao previsto
 * (o limite de sessões, poucas partes ou poucas partes antes do fim).
 */
export function plannedSplit(ordered: readonly SessionUnit[], sessions: number): { count: number; short: "limit" | "parts" | "ending" | null } {
    const end = endOf(ordered)
    const room = end < 0 ? ordered.length : end + 1
    const count = Math.min(sessions, room, CHAPTER_LIMITS.sessions)
    return { count, short: count === sessions ? null : count === CHAPTER_LIMITS.sessions ? "limit" : count === ordered.length ? "parts" : "ending" }
}

/**
 * One-shot (DND-169): primeiro a divisão na quantidade de sessões prevista, depois a que o tempo do essencial pede, se for outra. O
 * clímax e o que vem depois dele ficam juntos, na última sessão, sempre. Quando não dá para chegar ao previsto (`plannedSplit`), saem
 * menos sessões e a tela diz por quê.
 */
function suggestShot(ordered: readonly SessionUnit[], pace: ChapterPace, { sessions, session }: NonNullable<ChapterPacing["oneShot"]>): string[][][] {
    const sums = [0]
    for (const unit of ordered) sums.push(sums.at(-1)! + (unit.required === false ? 0 : paced(unit.minutes, pace)))
    const end = endOf(ordered)
    const planned = sessions && plannedSplit(ordered, sessions).count
    // Sem a duração, a quantidade prevista divide o conteúdo por igual.
    const division = divider(ordered, sums, session ?? (planned ? Math.max(1, sums.at(-1)! / planned) : USUAL), end < 0 ? undefined : end)
    const free = planned && session === null ? planned : bestCount(division)
    return [...new Set([planned || free, free])].map(division.groups)
}

const wrong = (message: string) => new PlanError("INVALID_PLAN", message)
const joined = (a: string, b: string, max: number) => {
    const text = [a.trim(), b.trim()].filter(Boolean).join("\n\n")
    if (text.length > max) throw new PlanError("PLAN_LIMIT", `Os resumos das duas sessões, juntos, passam de ${max} caracteres. Encurte um deles antes de unir.`)
    return text
}

/* ------------------------------------------------------------------ na proposta */

/** Nada pode ficar antes daquilo de que depende. */
export function checkOrder(sessions: readonly SessionDraft[], units: readonly SessionUnit[]) {
    const at = new Map(sessions.flatMap((session, i) => session.covers.map((id) => [id, i] as const)))
    const titles = new Map(units.map((unit) => [unit.id, unit.title]))
    for (const unit of units)
        for (const need of unit.requires) if (at.has(unit.id) && at.has(need) && at.get(need)! > at.get(unit.id)!) throw new PlanError("IMPOSSIBLE_DEPENDENCY", `“${unit.title}” depende de “${titles.get(need)}”, que ficaria numa sessão depois.`)
}

export function mergeSessions(sessions: readonly SessionDraft[], id: string): SessionDraft[] {
    const at = sessions.findIndex((session) => session.id === id)
    const [first, second] = [sessions[at], sessions[at + 1]]
    if (!first || !second) throw wrong("Não há uma sessão seguinte para unir.")
    return [...sessions.slice(0, at), { ...first, summary: joined(first.summary, second.summary, PLAN_LIMITS.text), covers: [...first.covers, ...second.covers] }, ...sessions.slice(at + 2)]
}

/** `at`: quantas unidades ficam na primeira. */
export function splitSession(sessions: readonly SessionDraft[], id: string, at: number, added: { id: string; title: string }): SessionDraft[] {
    const index = sessions.findIndex((session) => session.id === id)
    const session = sessions[index]
    if (!session || at < 1 || at >= session.covers.length) throw wrong("Escolha um ponto entre duas situações para dividir.")
    return [...sessions.slice(0, index), { ...session, covers: session.covers.slice(0, at) }, { ...added, summary: "", covers: session.covers.slice(at) }, ...sessions.slice(index + 1)]
}

export function moveSession(sessions: readonly SessionDraft[], id: string, index: number, units: readonly SessionUnit[]): SessionDraft[] {
    const session = sessions.find((row) => row.id === id)
    if (!session) throw wrong("Esta sessão não está mais na proposta.")
    const next = sessions.filter((row) => row !== session)
    next.splice(index, 0, session)
    checkOrder(next, units)
    return next
}

/**
 * As sessões com o que existe agora: sai o que o mestre recusou, e o que entrou depois vai para junto da unidade anterior. Uma
 * sessão que ficou vazia não aparece.
 */
export function fitSessions(sessions: readonly SessionDraft[], ordered: readonly SessionUnit[]): SessionDraft[] {
    const alive = new Set(ordered.map((unit) => unit.id))
    const seen = new Set<string>()
    const out = sessions.map((session) => ({ ...session, covers: session.covers.filter((id) => alive.has(id) && !seen.has(id) && seen.add(id)) })).filter((session) => session.covers.length)
    if (!out.length) return []
    ordered.forEach((unit, i) => {
        if (seen.has(unit.id)) return
        seen.add(unit.id)
        const before = ordered[i - 1]?.id
        const holder = out.find((session) => before && session.covers.includes(before))
        if (holder) holder.covers.splice(holder.covers.indexOf(before!) + 1, 0, unit.id)
        else out[0]!.covers.unshift(unit.id)
    })
    return out
}

/**
 * Dá identidade a uma divisão. Uma sessão que já existe continua sendo ela: fica com o grupo que mais tem do que era dela, para que
 * o conteúdo criado à mão, os caminhos e as dependências não se percam.
 */
export function draftSessions(groups: readonly (readonly string[])[], existing: readonly SessionDraft[], known: readonly SessionDraft[], units: ReadonlyMap<string, SessionUnit>, newId: () => string): SessionDraft[] {
    const free = [...existing]
    const take = (session: SessionDraft | undefined) => (session ? free.splice(free.indexOf(session), 1)[0] : undefined)
    const matches = groups.map((covers) => {
        const shared = (session: SessionDraft) => session.covers.filter((id) => covers.includes(id)).length
        const best = free.reduce<SessionDraft | undefined>((a, b) => (shared(b) > (a ? shared(a) : 0) ? b : a), undefined)
        return take(best)
    })
    return groups.map((covers, i) => {
        const match = matches[i] ?? take(free[0])
        const named = known.find((session) => session.covers.join() === covers.join())
        const titles = covers.flatMap((id) => units.get(id)?.title || [])
        const { title, summary } = named ?? { title: titles[0] ?? `Sessão ${i + 1}`, summary: titles.length > 1 ? `${titles.join(". ")}.` : "" }
        return { id: match?.id ?? newId(), title: title.slice(0, PLAN_LIMITS.title), summary: summary.slice(0, PLAN_LIMITS.text), covers: [...covers] }
    })
}

/* ------------------------------------------------------------------ no plano aplicado */

type Content = Pick<PlanContent, "nodes" | "currentNodeId">
/** Aconteceu, está acontecendo ou contém algo assim. */
export function isLived(content: Content, id: string, lived: LivedEntries): boolean {
    return planTree(content)
        .subtreeOf(id)
        .some((node) => hasHappened(node, lived) || node.id === content.currentNodeId)
}

/**
 * O que a preparação não pode mudar de lugar nem reescrever: o que aconteceu, o que está dentro de uma sessão em andamento ou já
 * jogada, e o que o mestre pôs numa sessão criada por ele.
 */
export function heldUnits(content: PlanContent, chapterId: string, entries: LivedEntries): Set<string> {
    const tree = planTree(content)
    const held = new Set<string>()
    for (const child of tree.childrenOf(chapterId)) {
        const lived = isLived(content, child.id, entries)
        if (!lived && !(child.kind === "session" && !child.session)) {
            for (const node of tree.subtreeOf(child.id)) if (node.kind === "milestone" && isLived(content, node.id, entries)) held.add(node.id)
            continue
        }
        for (const node of tree.subtreeOf(child.id)) held.add(node.id)
        for (const cover of child.session?.covers ?? []) held.add(cover.id)
    }
    return held
}

export interface PlanUnit {
    id: string
    title: string
    minutes: number | null
    /** Está dentro da sessão; sem isso, é uma situação do capítulo. */
    child: boolean
}
/** O que há numa sessão, em ordem: o previsto e, junto do vizinho anterior, o que o mestre criou à mão. */
export function sessionUnits(content: Pick<PlanContent, "nodes">, sessionId: string): PlanUnit[] {
    const tree = planTree(content)
    const session = tree.byId.get(sessionId)
    if (!session) return []
    const blocks = new Map((session.parentId ? (tree.byId.get(session.parentId)?.brief ?? []) : []).map((block) => [block.id, block.title]))
    const children = tree.childrenOf(sessionId)
    const inside = new Map(children.map((node) => [node.id, node.title]))
    const units = (session.session?.covers ?? []).flatMap((cover): PlanUnit[] => {
        const title = inside.get(cover.id) ?? blocks.get(cover.id)
        return title === undefined ? [] : [{ id: cover.id, title: title || "Situação", minutes: cover.minutes, child: inside.has(cover.id) }]
    })
    children.forEach((node, i) => {
        if (units.some((unit) => unit.id === node.id)) return
        const before = children[i - 1]
        const at = before ? units.findIndex((unit) => unit.id === before.id) + 1 : units.findIndex((unit) => unit.child)
        units.splice(before || at >= 0 ? at : units.length, 0, { id: node.id, title: node.title, minutes: null, child: true })
    })
    return units
}

function openSession(content: PlanContent, id: string, lived: LivedEntries): PlanNode {
    const session = content.nodes.find((node) => node.id === id)
    if (session?.kind !== "session") throw new PlanError("PLAN_ITEM_MISSING", "Esta sessão não existe mais. Confira o plano atual.")
    if (isLived(content, id, lived)) throw wrong(`“${session.title}” já aconteceu ou está acontecendo e não muda mais de lugar nem de tamanho.`)
    return session
}
const siblingsOf = (content: PlanContent, session: PlanNode) => planTree(content).childrenOf(session.parentId)

const resized = (size: SessionSize | null, step: number): SessionSize | null => (size ? SESSION_SIZES[Math.min(SESSION_SIZES.length - 1, Math.max(0, SESSION_SIZES.indexOf(size) + step))]! : null)
const total = (covers: PlanSession["covers"]) => (covers.length && covers.every((cover) => cover.minutes !== null) ? covers.reduce((sum, cover) => sum + cover.minutes!, 0) : null)

/** Tira das exigências o que passou a fazer parte do próprio item; “qualquer um” que o incluía já está cumprido. */
const without = (groups: PlanNode["requires"], ids: ReadonlySet<string>): PlanNode["requires"] =>
    groups.flatMap((group) => {
        const left = group.nodeIds.filter((id) => !ids.has(id))
        return !left.length || (group.mode === "any" && left.length < group.nodeIds.length) ? [] : [{ ...group, nodeIds: left }]
    })

/** Cabe no limite do plano ou não une: nada some sem o mestre saber. */
function fits<T>(list: T[], max: number, what: string): T[] {
    if (list.length > max) throw new PlanError("PLAN_LIMIT", `Juntas, as duas sessões passam de ${max} ${what}. Tire alguns de uma delas ou deixe as sessões separadas.`)
    return list
}

/** As exigências das duas sessões, sem perder nenhuma. Acima do limite, os grupos “todos” viram um só e saem os repetidos: o sentido é o mesmo. */
function bothRequires(groups: PlanNode["requires"]): PlanNode["requires"] {
    if (groups.length <= PLAN_LIMITS.groups) return groups
    const must = [...new Set(groups.flatMap((group) => (group.mode === "all" || group.nodeIds.length === 1 ? group.nodeIds : [])))]
    const known = new Set<string>()
    const choices = groups.filter((group) => {
        const key = [...group.nodeIds].sort().join()
        return group.mode === "any" && !group.nodeIds.some((id) => must.includes(id)) && !known.has(key) && known.add(key)
    })
    const all = Array.from({ length: Math.ceil(must.length / PLAN_LIMITS.requires) }, (_, i) => ({ mode: "all" as const, nodeIds: must.slice(i * PLAN_LIMITS.requires, (i + 1) * PLAN_LIMITS.requires) }))
    return fits([...all, ...choices], PLAN_LIMITS.groups, "grupos de dependências")
}

/** Une a sessão com a seguinte. A primeira continua a mesma; o que era da segunda, e o que apontava para ela, passa para a primeira. */
export function mergeCommands(content: PlanContent, id: string, lived: LivedEntries): PlanCommand[] {
    const first = openSession(content, id, lived)
    const siblings = siblingsOf(content, first)
    const second = siblings.slice(siblings.indexOf(first) + 1).find((node) => node.kind === "session")
    if (!second) throw wrong("Não há uma sessão seguinte para unir.")
    openSession(content, second.id, lived)
    return absorbCommands(content, first, second)
}

/** `first` passa a ser também `second`, que sai do plano. */
export function absorbCommands(content: PlanContent, first: PlanNode, second: PlanNode): PlanCommand[] {
    const tree = planTree(content)
    const inside = new Set([...tree.subtreeOf(first.id), ...tree.subtreeOf(second.id)].map((node) => node.id))
    const around = new Set(tree.ancestorsOf(first.id).map((node) => node.id))

    const drops: PlanCommand[] = []
    const links: PlanCommand[] = []
    const used = new Set(content.paths.filter((path) => path.from !== second.id && path.to !== second.id).map((path) => `${path.from}>${path.to}`))
    for (const path of content.paths) {
        const [from, to] = [path.from, path.to].map((end) => (end === second.id ? first.id : end)) as [string, string]
        const loops = (from === first.id && (inside.has(to) || around.has(to))) || (to === first.id && (inside.has(from) || around.has(from)))
        if (loops) drops.push({ type: "disconnect", id: path.id })
        else if (from !== path.from || to !== path.to) {
            if (used.has(`${from}>${to}`)) drops.push({ type: "disconnect", id: path.id })
            else links.push({ type: "connect", path: { ...path, from, to } })
            used.add(`${from}>${to}`)
        }
    }
    const updates: PlanCommand[] = content.nodes.flatMap((node): PlanCommand[] => {
        if (node.id === first.id || node.id === second.id) return []
        const changes: PlanChanges = {}
        const within = inside.has(node.id)
        if (node.requires.some((group) => group.nodeIds.includes(second.id) || (within && group.nodeIds.includes(first.id)))) {
            const groups = node.requires.map((group) => ({ ...group, nodeIds: [...new Set(group.nodeIds.map((other) => (other === second.id ? first.id : other)))] }))
            // Quem está dentro da sessão unida não pode esperar por ela.
            changes.requires = within ? without(groups, new Set([first.id])) : groups
        }
        if (node.milestone?.choices.some((choice) => choice.targetId === second.id)) changes.milestone = { ...node.milestone, choices: node.milestone.choices.map((choice) => (choice.targetId === second.id ? { ...choice, targetId: within ? null : first.id } : choice)) }
        return Object.keys(changes).length ? [{ type: "update", id: node.id, changes }] : []
    })
    const requires = bothRequires(without([...first.requires, ...second.requires], inside))
    const [a, b] = [first.session, second.session]
    const covers = fits([...(a?.covers ?? []), ...(b?.covers ?? [])], PLAN_LIMITS.covers, "situações e marcos")
    const minutes = a?.minutes && b?.minutes ? Math.min(PLAN_LIMITS.minutes, a.minutes + b.minutes) : null
    const bigger = [a?.size, b?.size].filter((size) => size !== undefined && size !== null).sort((x, y) => SESSION_SIZES.indexOf(y) - SESSION_SIZES.indexOf(x))[0] ?? null
    return [
        ...drops,
        ...tree.childrenOf(second.id).map((node): PlanCommand => ({ type: "move", id: node.id, parentId: first.id, index: null })),
        ...links,
        ...updates,
        {
            type: "update",
            id: first.id,
            changes: {
                summary: joined(first.summary, second.summary, PLAN_LIMITS.text),
                status: first.status === "prepared" && second.status === "prepared" ? "prepared" : "suggested",
                involved: fits([...new Set([...first.involved, ...second.involved])], PLAN_LIMITS.involved, "envolvidos"),
                arcIds: [...new Set([...first.arcIds, ...second.arcIds])],
                sceneId: first.sceneId ?? second.sceneId,
                imageId: first.imageId ?? second.imageId,
                requires,
                session: a || b ? { minutes, size: minutes ? sizeOf(minutes) : resized(bigger, 1), covers } : null,
            },
        },
        { type: "remove", id: second.id, into: first.id },
    ]
}

/** Corta a sessão depois de `at` unidades. A nova herda os caminhos de saída. */
export function splitCommands(content: PlanContent, id: string, at: number, added: { id: string; title: string }, lived: LivedEntries): PlanCommand[] {
    const session = openSession(content, id, lived)
    const units = sessionUnits(content, id)
    if (at < 1 || at >= units.length) throw wrong("Escolha um ponto entre duas partes para dividir.")
    const later = new Set(units.slice(at).map((unit) => unit.id))
    const covers = session.session?.covers ?? []
    const estimate = (list: PlanSession["covers"]): PlanSession | null => {
        if (!session.session) return null
        const minutes = total(list)
        return { minutes, size: minutes ? sizeOf(minutes) : resized(session.session.size, -1), covers: list }
    }
    const tree = planTree(content)
    return [
        { type: "add", id: added.id, kind: "session", parentId: session.parentId, index: session.order + 1, changes: { title: added.title, status: session.status, arcIds: session.arcIds, session: estimate(covers.filter((cover) => later.has(cover.id))) } },
        ...tree.childrenOf(id).filter((node) => later.has(node.id)).map((node): PlanCommand => ({ type: "move", id: node.id, parentId: added.id, index: null })),
        ...content.paths.filter((path) => path.from === id).map((path): PlanCommand => ({ type: "connect", path: { ...path, from: added.id } })),
        ...(session.session ? [{ type: "update", id, changes: { session: estimate(covers.filter((cover) => !later.has(cover.id))) } } as const] : []),
    ]
}

/** Troca a sessão de lugar com a vizinha. Recusa a ordem que quebra uma dependência e diz qual. */
export function moveCommands(content: PlanContent, id: string, step: -1 | 1, lived: LivedEntries): PlanCommand[] {
    const session = openSession(content, id, lived)
    const siblings = siblingsOf(content, session)
    const sessions = siblings.filter((node) => node.kind === "session")
    const other = sessions[sessions.indexOf(session) + step]
    if (!other) throw wrong(step < 0 ? "Esta já é a primeira sessão do capítulo." : "Esta já é a última sessão do capítulo.")
    openSession(content, other.id, lived)
    const commands: PlanCommand[] = [{ type: "move", id, parentId: session.parentId, index: other.order }]
    const late = (plan: PlanContent) => planIssues(plan).filter((issue) => issue.kind === "late")
    const known = new Set(late(content).map((issue) => issue.nodeId))
    const broken = late(applyEdit(content, commands)).find((issue) => !known.has(issue.nodeId))
    if (broken) throw new PlanError("IMPOSSIBLE_DEPENDENCY", broken.text)
    return commands
}
