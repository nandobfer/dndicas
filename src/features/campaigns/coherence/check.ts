import type { CoherenceKind } from "./constants"
import { contextOf, rolesOf, statusRoot, type Context } from "./context"
import { blockOf, clue, waysOf } from "./rules/clue"
import { duplicate } from "./rules/duplicate"
import { encounter } from "./rules/encounter"
import { knowledge } from "./rules/knowledge"
import { quest } from "./rules/quest"
import { secret } from "./rules/secret"
import { time } from "./rules/time"
import { unavailable } from "./rules/unavailable"
import { stampOf } from "./text"
import type { CoherenceBase, Draft, Finding } from "./types"

/** A verificação inteira (DND-143): refeita a cada leitura, sem gravar nada e sem custo. Módulo puro. */
const RULES: Record<CoherenceKind, (context: Context) => Draft[]> = { unavailable, duplicate, time, clue, quest, encounter, secret, knowledge }
const KINDS = Object.keys(RULES) as CoherenceKind[]

/** A IA leu a cena e achou um trecho que explica a presença de quem morreu ou sumiu. */
function justified(context: Context, draft: Draft): Draft {
    const { readings, targets, entries } = context
    if (draft.kind !== "unavailable" || draft.nature !== "contradiction") return draft
    const read = readings.find((row) => row.type === "justifies" && draft.entryIds.includes(row.entryId) && draft.targets.includes(row.targetId))
    if (read?.type !== "justifies") return draft
    // Numa pista, explicar uma forma não conserta outra que dependa da mesma pessoa.
    const target = targets.get(read.targetId)
    if (target && waysOf(target)?.some((way) => way.entryId === read.entryId && blockOf(context, way))) return draft
    return { ...draft, nature: "intentional", severity: "detail", certainty: read.certainty, by: "ai", text: `O texto parece contar com isso: ${read.why}`, evidence: [...draft.evidence.slice(0, 1), { kind: "target", id: read.targetId, label: target ? `Trecho em “${target.title}”` : "Trecho", text: read.quote }], suggestion: "Confira se é essa a intenção. Se for, ignore com o motivo.", adjust: `Deixe claro no texto por que ${entries.get(read.entryId)?.title ?? "essa pessoa"} está ali.` }
}

function finish(context: Context, rows: readonly Draft[]): Finding[] {
    const drafts = rows.map((draft) => justified(context, draft))
    return [...new Map(drafts.map((draft) => [draft.key, draft])).values()].map((draft) => ({
        certainty: "sure" as const,
        by: "rule" as const,
        ...draft,
        entryIds: [...new Set(draft.entryIds)],
        targets: [...new Set(draft.targets)].filter((id) => context.targets.get(id)?.hold !== "played"),
        stamp: stampOf(draft.nature, draft.severity, draft.evidence.map(({ kind, id, text }) => [kind, id, text])),
    }))
}
export const findingsIn = (context: Context) => finish(context, KINDS.flatMap((kind) => RULES[kind](context)))

/** O começo da `key` diz a regra; o da `root`, as regras em que a mesma causa pode aparecer. */
const KEY_KINDS: Record<string, CoherenceKind> = { delivered: "duplicate", holder: "duplicate", owner: "duplicate" }
const ROOT_KINDS: Record<string, readonly CoherenceKind[]> = { status: ["unavailable", "clue", "quest"], item: ["duplicate"], date: ["time"], clock: ["time"], travel: ["time"], node: ["quest"], loop: ["quest"] }
const prefix = (id: string) => id.split(":", 1)[0]!
const kindOf = (id: string) => KEY_KINDS[prefix(id)] ?? KINDS.find((kind) => kind === prefix(id))
/** Um achado como ele é agora, só com a regra dele. */
export function findingOf(context: Context, key: string): Finding | undefined {
    const kind = kindOf(key)
    return kind && finish(context, RULES[kind](context)).find((row) => row.key === key)
}

export type Scope = Pick<Finding, "key" | "root" | "targets">
/** O próprio achado, os da mesma causa e os dos mesmos itens. */
export const inScope = (scopes: readonly Scope[], row: Scope) => scopes.some((scope) => row.key === scope.key || row.root === scope.root || row.targets.some((id) => scope.targets.includes(id)))
/** Os achados do recorte. Só rodam as regras que podem alcançá-lo, e as que olham item por item leem só os itens dele. */
export function findingsAbout(context: Context, scopes: readonly Scope[]): Finding[] {
    const roots = new Set(scopes.map((scope) => scope.root))
    const own = new Set(scopes.flatMap((scope) => scope.targets))
    const rewards = [...own].some((id) => {
        const subject = context.targets.get(id)?.subject
        return subject?.kind === "script" && subject.content.kind === "reward"
    })
    const direct = new Set(scopes.flatMap((scope) => [kindOf(scope.key) ?? [], kindOf(scope.root) ?? [], ROOT_KINDS[prefix(scope.root)] ?? []].flat()))
    const kinds = new Set<CoherenceKind>([...direct, ...(own.size ? (["unavailable", "clue", "quest", "secret", "knowledge"] as const) : []), ...(rewards ? (["duplicate"] as const) : [])])
    const near: Context = { ...context, ahead: context.ahead.filter((target) => own.has(target.id) || roots.has(`clue:${target.id}`) || rolesOf(target).some((role) => roots.has(statusRoot({ id: role.entryId })))) }
    // O mesmo segredo, ou o que alguém sabe, pode estar em qualquer roteiro.
    const byItem = (kind: CoherenceKind) => kind === "unavailable" || kind === "clue" || ((kind === "secret" || kind === "knowledge") && !direct.has(kind))
    return finish(context, KINDS.flatMap((kind) => (kinds.has(kind) ? RULES[kind](byItem(kind) ? near : context) : []))).filter((row) => inScope(scopes, row))
}
export const checkCoherence = (base: CoherenceBase): Finding[] => findingsIn(contextOf(base))
