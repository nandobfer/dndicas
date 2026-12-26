import { nameScore, nameWords, resolveTarget, type WikiRecord } from "../analysis/matching"
import { nameKey } from "../journal/aliases"
import type { PrepBlock } from "../session-prep/types"
import { CAST_LIMITS } from "./constants"
import type { CastDoubt, CastPlace, CastSeed, CastSlot, SheetChoice } from "./types"

/** Quem o roteiro cita, quem é cada um e de onde vem a ficha (DND-135). Sem IA e sem custo. Módulo puro. */

type ScriptBlock = Pick<PrepBlock, "id" | "sceneId" | "content" | "removed" | "order">

/**
 * Participantes do roteiro. A mesma pessoa em várias cenas é uma só; cada linha de encontro sem registro é um grupo à parte,
 * então os goblins da cena 1 não são os da cena 4.
 */
export function seedsOf(blocks: readonly ScriptBlock[]): CastSeed[] {
    const own = blocks.filter((block) => !block.removed)
    const out = new Map<string, CastSeed>()
    const put = (seed: Omit<CastSeed, "places">, place: CastPlace) => {
        const before = out.get(seed.key)
        if (!before) return void out.set(seed.key, { ...seed, places: [place] })
        before.places.push(place)
        before.person ||= seed.person
        before.ref ??= seed.ref
    }
    // Quem tem trecho próprio é conhecido pelo nome: a linha de encontro que o cita sem registro é a mesma pessoa.
    // Com homônimos no roteiro, o nome sozinho não diz qual: a linha espera a escolha do mestre.
    const people = new Map<string, Set<string>>()
    for (const { id: blockId, sceneId, content } of own) {
        if (content.kind !== "npc" || (!content.title.trim() && !content.ref)) continue
        const key = content.ref?.type === "entry" ? `entry:${content.ref.id}` : `name:${nameKey(content.title)}`
        if (content.title.trim()) people.set(nameKey(content.title), (people.get(nameKey(content.title)) ?? new Set()).add(key))
        put({ key, name: content.title.trim(), ref: content.ref, count: 1, person: true, among: [] }, { blockId, rowId: null, sceneId, kind: "npc" })
    }
    for (const { id: blockId, sceneId, content } of own) {
        if (content.kind !== "encounter") continue
        for (const row of content.participants) {
            const single = row.count === 1
            const namesakes = single && !row.ref ? [...(people.get(nameKey(row.name)) ?? [])] : []
            const known = namesakes.length === 1 ? namesakes[0] : undefined
            const among = namesakes.length > 1 ? namesakes.flatMap((other) => (other.startsWith("entry:") ? [other.slice(6)] : [])) : []
            const key = known ?? (single && row.ref?.type === "entry" ? `entry:${row.ref.id}` : `row:${row.id}`)
            put({ key, name: row.name.trim(), ref: row.ref, count: Math.min(row.count, CAST_LIMITS.count), person: single && row.ref?.type === "entry", among }, { blockId, rowId: row.id, sceneId, kind: "encounter" })
        }
    }
    return [...out.values()].filter((seed) => seed.name || seed.ref)
}

const placeKey = (place: Pick<CastPlace, "blockId" | "rowId">) => `${place.blockId}:${place.rowId ?? ""}`

/** O roteiro de agora ainda diz de quem o elenco guardou o mesmo que ele mostrou ao mestre: nome, vínculo e todos os lugares. */
export function sameSeed(seen: Pick<CastSeed, "name" | "ref" | "places">, now: CastSeed | undefined): boolean {
    if (!now || nameKey(now.name) !== nameKey(seen.name) || now.ref?.id !== seen.ref?.id) return false
    const places = new Set(now.places.map(placeKey))
    return seen.places.every((place) => places.has(placeKey(place)))
}

export interface CastRecord extends Pick<WikiRecord, "id" | "names"> {
    /** Nulo: a ficha existe na mesa sem registro no mundo. */
    entryId: string | null
    /** Ficha de NPC da mesa ligada ao registro. */
    npcId: string | null
    /** A ficha é deduzida pelo nome igual: ninguém gravou a ligação. */
    guessed?: boolean
    /** Personagem de jogador: já tem a própria ficha e não entra na preparação. */
    character: boolean
}
export interface CastCreature {
    id: string
    names: string[]
}
export interface Match {
    entryId: string | null
    choice: SheetChoice | null
    doubt: CastDoubt | null
}

/** Singulares possíveis de uma palavra já sem acento: "goblins" e "goblin", "leoes" e "leao", "wolves" e "wolf". */
const ENDINGS: readonly [RegExp, string][] = [[/oes$/, "ao"], [/aes$/, "ao"], [/ais$/, "al"], [/eis$/, "el"], [/ois$/, "ol"], [/ns$/, "m"], [/([rz])es$/, "$1"], [/ies$/, "y"], [/ves$/, "f"], [/(s|x|ch|sh)es$/, "$1"], [/s$/, ""]]
const singulars = (word: string) => (word.length < 4 ? [word] : [word, ...ENDINGS.flatMap(([ending, one]) => (ending.test(word) ? [word.replace(ending, one)] : []))])
const sameWord = (a: string, b: string) => singulars(a).some((word) => singulars(b).includes(word))
/** O mesmo nome, no singular ou no plural. */
const sameKind = (name: string, creature: CastCreature) => {
    const wanted = nameWords(name)
    return wanted.length > 0 && creature.names.some((known) => { const have = nameWords(known); return have.length === wanted.length && have.every((word, i) => sameWord(word, wanted[i]!)) })
}
/** O nome citado traz o da criatura inteiro e mais alguma coisa: "Goblin batedor" é um Goblin. */
const extendsName = (name: string, creature: CastCreature) => {
    const wanted = nameWords(name)
    return creature.names.some((known) => { const have = nameWords(known); return have.length > 0 && have.length < wanted.length && have.every((word) => wanted.some((other) => sameWord(word, other))) })
}

function creatureOf(name: string, creatures: readonly CastCreature[]): Pick<Match, "choice"> & { options: string[] } {
    const scored = creatures.map((row) => ({ row, id: row.id, score: Math.max(nameScore(name, row), sameKind(name, row) ? 0.9 : extendsName(name, row) ? 0.8 : 0) })).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score)
    // O nome igual vence; sem ele, vale o mesmo nome no plural.
    const exact = scored.filter(({ score }) => score === 1).length ? scored.filter(({ score }) => score === 1) : scored.filter(({ score }) => score === 0.9)
    const options = scored.map((row) => row.id).slice(0, CAST_LIMITS.options)
    if (exact.length === 1) return { choice: { kind: "catalog", id: exact[0]!.id }, options: [] }
    if (exact.length > 1) return { choice: null, options }
    // Só parecido não basta para escolher por ele: "Duque" não é o "Duque infernal".
    if (scored.length === 1 && extendsName(name, scored[0]!.row)) return { choice: { kind: "variant", id: scored[0]!.id }, options: [] }
    return scored.length ? { choice: null, options } : { choice: { kind: "ai" }, options: [] }
}

/** O que dá para resolver sozinho. Empate de pessoa ou de criatura é decisão do mestre. Nulo: é personagem de jogador. */
export function matchSeed(seed: Pick<CastSeed, "name" | "ref" | "count" | "person"> & Partial<Pick<CastSeed, "among">>, records: readonly CastRecord[], creatures: readonly CastCreature[]): Match | null {
    const known = seed.ref?.type === "entry" ? records.find((row) => row.entryId === (seed.ref as { id: string }).id) : undefined
    if (known?.character) return null
    const linked = (record: CastRecord): Match | null => (record.npcId ? { entryId: record.entryId, choice: { kind: "linked", npcId: record.npcId }, doubt: null } : null)
    const group = seed.count > 1
    if (known && !group && linked(known)) return linked(known)!
    const entryId = known?.entryId ?? null
    const names = [...new Set([seed.name, ...(known?.names ?? [])])].filter(Boolean)
    const best = names.map((name) => creatureOf(name, creatures))
    const cited = seed.ref?.type === "catalog" && seed.ref.kind === "monster" ? { choice: { kind: "catalog" as const, id: seed.ref.id }, options: [] } : null
    const creature = cited ?? best.find((row) => row.choice?.kind === "catalog") ?? best.find((row) => row.options.length > 0) ?? best.find((row) => row.choice?.kind === "variant") ?? { choice: { kind: "ai" } as const, options: [] }
    if (!known && !group && seed.among?.length) {
        const rows = records.filter((row) => row.entryId && seed.among!.includes(row.entryId))
        const entries = rows.flatMap((row) => (row.character ? [] : row.entryId!))
        if (entries.length) return { entryId: null, choice: null, doubt: { entries, creatures: creature.options } }
        if (rows.length) return null
    }
    // Grupo e figurante sem registro não são procurados no mundo: três guardas não são o Guarda Tobias.
    const person = known || group || !seed.person ? null : resolveTarget({ name: seed.name, aliases: [], claimed: null }, records)
    if (person?.target && person.target !== "new") {
        const record = records.find((row) => row.id === person.target)!
        if (record.character) return null
        return linked(record) ?? settle(record.entryId, creature)
    }
    if (person && !person.target) {
        const entries = person.options.flatMap((id) => records.find((row) => row.id === id)?.entryId ?? [])
        if (entries.length) return { entryId: null, choice: null, doubt: { entries, creatures: creature.options } }
    }
    return settle(entryId, creature)
}
const settle = (entryId: string | null, creature: ReturnType<typeof creatureOf>): Match => ({ entryId, choice: creature.choice, doubt: creature.choice ? null : { entries: [], creatures: creature.options } })

/**
 * Casa o roteiro de agora com o que já estava guardado: pela chave, pelo lugar e, se a linha foi reescrita, pelo nome no mesmo trecho.
 * O lugar que o mestre ligou a outro registro é de outra pessoa, mesmo com o nome igual.
 */
export function pairSeeds<M extends { id: string; key: string; name: string; entryId: string | null; places: readonly CastPlace[] }>(seeds: readonly CastSeed[], members: readonly M[]): { seed: CastSeed; member: M | null }[] {
    const free = new Map(members.map((member) => [member.id, member]))
    const found = new Map<string, M>()
    const take = (seed: CastSeed, test: (member: M) => boolean) => {
        if (found.has(seed.key)) return
        const member = [...free.values()].find(test)
        if (!member) return
        free.delete(member.id)
        found.set(seed.key, member)
    }
    const another = (seed: CastSeed, member: M) => seed.ref?.type === "entry" && member.entryId !== null && member.entryId !== seed.ref.id
    for (const seed of seeds) take(seed, (member) => member.key === seed.key)
    for (const seed of seeds) {
        const places = new Set(seed.places.map(placeKey))
        take(seed, (member) => !another(seed, member) && member.places.some((place) => places.has(placeKey(place))) && nameKey(member.name) === nameKey(seed.name))
    }
    for (const seed of seeds) {
        const blocks = new Set(seed.places.map((place) => place.blockId))
        take(seed, (member) => !another(seed, member) && nameKey(member.name) === nameKey(seed.name) && member.places.some((place) => blocks.has(place.blockId)))
    }
    return seeds.map((seed) => ({ seed, member: found.get(seed.key) ?? null }))
}

/* ------------------------------------------------------------------ vagas */

export const liveSlots = (slots: readonly CastSlot[]) => slots.filter((slot) => slot.state !== "gone")
const emptySlot = (n: number): CastSlot => ({ n, attempt: 1, npcId: null, state: "pending", pictured: null, base: 0 })

/**
 * Ajusta as vagas à quantidade. Vaga removida continua contando: três goblins com um removido seguem sendo dois até o mestre pedir
 * outro. `extra` é quanto sobra com ficha, que só sai por decisão (ver `isIntact`). `issued` é o maior número que já teve ficha: a
 * vaga nova vem depois dele, porque repetir o número acharia a ficha que já saiu.
 */
export function fitSlots(slots: readonly CastSlot[], count: number, issued = 0): { slots: CastSlot[]; extra: number } {
    const kept = [...slots]
    let surplus = kept.length - count
    // Primeiro as que nunca viraram ficha.
    for (let i = kept.length - 1; i >= 0 && surplus > 0; i--) {
        if (kept[i]!.state === "ready") continue
        kept.splice(i, 1)
        surplus--
    }
    let next = Math.max(issued, ...slots.map((slot) => slot.n))
    while (kept.length < count) kept.push(emptySlot(++next))
    return { slots: kept, extra: Math.max(0, surplus) }
}

/** Ficha criada pelo elenco em que ninguém mexeu e que não está em nenhuma cena: pode sair sozinha. */
export const isIntact = (npc: { revision: number; hpCurrent: number; hpMax: number; hpTemp?: number | null }, base: number, placed: boolean) =>
    !placed && npc.revision <= base && npc.hpCurrent === npc.hpMax && !npc.hpTemp

export const slotOperation = (memberId: string, slot: Pick<CastSlot, "n" | "attempt">) => `cast:${memberId}:${slot.n}:${slot.attempt}`

/** "Goblin 2" no grupo; sozinho, só o nome. */
export const slotName = (name: string, slot: Pick<CastSlot, "n">, total: number) => (total > 1 ? `${name} ${slot.n}` : name)
