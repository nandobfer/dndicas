import type { ClientSession, Model, QueryFilter } from "mongoose"
import { MonsterModel } from "@/features/monsters/models/monster"
import { MENTION_HREF_PREFIX } from "@/features/opex-agent/mentions"
import { nameKey } from "../../journal/aliases"
import type { JournalCatalogKind } from "../../journal/constants"
import { catalogRefs, type CatalogRef } from "./markdown"

/** Itens do catálogo de regras citados como origem de um registro (DND-124). Chave: `tipo:id`. */
export async function catalogNames(refs: { kind: JournalCatalogKind; id: string }[], session: ClientSession | null = null) {
    const ids = (kind: JournalCatalogKind) => [...new Set(refs.flatMap((ref) => (ref.kind === kind ? [ref.id] : [])))]
    const monsters = ids("monster")
    const items = ids("item")
    const found = new Map<string, { name: string; image?: string }>()
    if (monsters.length) for (const row of await MonsterModel.find({ _id: { $in: monsters } }).select({ name: 1, image: 1 }).session(session).lean()) found.set(`monster:${String(row._id)}`, { name: row.name, image: row.image })
    if (items.length) {
        const { ItemModel } = await import("@/features/items/database/item")
        for (const row of await ItemModel.find({ _id: { $in: items } }).select({ name: 1 }).session(session).lean()) found.set(`item:${String(row._id)}`, { name: row.name })
    }
    return found
}

interface CatalogRow {
    _id?: unknown
    name: string
    originalName?: string
    image?: string
}

/** Modelo de cada tipo que a busca do `@` oferece; `Subclasse` vive dentro da classe. */
const MODELS: Record<string, () => Promise<unknown>> = {
    Regra: async () => (await import("@/core/database/models/reference")).Reference,
    Habilidade: async () => (await import("@/features/traits/database/trait")).Trait,
    Talento: async () => (await import("@/features/feats/models/feat")).Feat,
    Raça: async () => (await import("@/features/races/models/race")).RaceModel,
    Classe: async () => (await import("@/features/classes/models/character-class")).CharacterClass,
    Subclasse: async () => (await import("@/features/classes/models/character-class")).CharacterClass,
    Origem: async () => (await import("@/features/backgrounds/models/background")).BackgroundModel,
    Magia: async () => (await import("@/features/spells/models/spell")).Spell,
    Item: async () => (await import("@/features/items/database/item")).ItemModel,
    Monstro: async () => MonsterModel,
}

const OBJECT_ID = /^[a-f0-9]{24}$/i
const refKey = ({ type, id }: CatalogRef) => `${type}:${id.toLowerCase()}`
const FIELDS = { name: 1, originalName: 1, image: 1 }

/**
 * Entidades do catálogo pelas menções (`Tipo` + id), com uma consulta por tipo citado. A menção só é encontrada no tipo que
 * ela diz ter. `active` recusa o que saiu da busca.
 */
export async function catalogEntities(refs: CatalogRef[], { session = null, active = false }: { session?: ClientSession | null; active?: boolean } = {}) {
    const found = new Map<string, Omit<CatalogRow, "_id">>()
    // Em série: uma transação não aceita consultas simultâneas.
    for (const type of new Set(refs.map((ref) => ref.type))) {
        if (!Object.hasOwn(MODELS, type)) continue
        const ids = [...new Set(refs.flatMap((ref) => (ref.type === type ? [ref.id.toLowerCase()] : [])))]
        const model = (await MODELS[type]!()) as Model<CatalogRow>
        const status = active ? { status: "active" } : {}
        if (type !== "Subclasse") {
            const valid = ids.filter((id) => OBJECT_ID.test(id))
            if (valid.length) for (const { _id, name, originalName, image } of await model.find({ _id: { $in: valid }, ...status }).select(FIELDS).session(session).lean<CatalogRow[]>()) found.set(refKey({ type, id: String(_id) }), { name, originalName, image })
            continue
        }
        // `subclass:<classe>:<subclasse>`, como a busca entrega, ou só o id da subclasse.
        const owners = ids.flatMap((id) => (id.startsWith("subclass:") ? [id.split(":")[1] ?? ""] : [])).filter((id) => OBJECT_ID.test(id))
        const direct = ids.filter((id) => OBJECT_ID.test(id))
        if (!owners.length && !direct.length) continue
        const classes = await model
            .find({ $or: [{ _id: { $in: owners } }, { "subclasses._id": { $in: direct } }], ...status } as QueryFilter<CatalogRow>)
            .select({ "subclasses._id": 1, "subclasses.name": 1, "subclasses.originalName": 1, "subclasses.image": 1 })
            .session(session)
            .lean<{ _id: unknown; subclasses?: CatalogRow[] }[]>()
        for (const owner of classes) {
            for (const { _id, name, originalName, image } of owner.subclasses ?? []) {
                const id = String(_id ?? name)
                for (const key of [id, `subclass:${String(owner._id)}:${id}`]) found.set(refKey({ type, id: key }), { name, originalName, image })
            }
        }
    }
    return { get: (ref: CatalogRef) => found.get(refKey(ref)) }
}

/** Miniaturas das entidades do catálogo que cada texto cita, por `Tipo:id`. */
export async function catalogImages(texts: string[]): Promise<Record<string, string>[]> {
    const refs = texts.map(catalogRefs)
    const entities = await catalogEntities(refs.flat())
    return refs.map((list) =>
        Object.fromEntries(
            list.flatMap((ref) => {
                const image = entities.get(ref)?.image
                return image ? [[`${ref.type}:${ref.id}`, image]] : []
            }),
        ),
    )
}

/** Itens ativos do catálogo com exatamente um destes nomes, sem ligar para maiúsculas nem acentos (DND-128). Chave: `nameKey`. */
export async function catalogByName(names: string[]): Promise<Map<string, { href: string; title: string; kind: "catalog" }[]>> {
    const wanted = [...new Set(names.map((name) => name.trim()).filter((name) => name.length > 2))].slice(0, 120)
    const found = new Map<string, { href: string; title: string; kind: "catalog" }[]>()
    if (!wanted.length) return found
    for (const type of Object.keys(MODELS)) {
        // Subclasses só têm nome dentro da classe; a menção delas continua pela busca do `@`.
        if (type === "Subclasse") continue
        const model = (await MODELS[type]!()) as Model<CatalogRow>
        const rows = await model
            .find({ status: "active", $or: [{ name: { $in: wanted } }, { originalName: { $in: wanted } }] })
            .collation({ locale: "pt", strength: 1 })
            .select({ name: 1, originalName: 1 })
            .limit(200)
            .lean<CatalogRow[]>()
        for (const row of rows) {
            const option = { href: `${MENTION_HREF_PREFIX}${encodeURIComponent(type)}:${String(row._id)}`, title: row.name, kind: "catalog" as const }
            for (const key of new Set([row.name, row.originalName].flatMap((name) => (name ? [nameKey(name)] : [])))) found.set(key, [...(found.get(key) ?? []), option])
        }
    }
    return found
}
