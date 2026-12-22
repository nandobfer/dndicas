import type { ClientSession } from "mongoose"
import { MonsterModel } from "@/features/monsters/models/monster"
import type { JournalCatalogKind } from "../../journal/constants"

/** Itens do catálogo de regras citados como origem de um registro (DND-124). Chave: `tipo:id`. */
export async function catalogNames(refs: { kind: JournalCatalogKind; id: string }[], session: ClientSession | null = null) {
    const ids = (kind: JournalCatalogKind) => [...new Set(refs.flatMap((ref) => (ref.kind === kind ? [ref.id] : [])))]
    const monsters = ids("monster")
    const items = ids("item")
    const found = new Map<string, { name: string }>()
    if (monsters.length) for (const row of await MonsterModel.find({ _id: { $in: monsters } }).select({ name: 1 }).session(session).lean()) found.set(`monster:${String(row._id)}`, { name: row.name })
    if (items.length) {
        const { ItemModel } = await import("@/features/items/database/item")
        for (const row of await ItemModel.find({ _id: { $in: items } }).select({ name: 1 }).session(session).lean()) found.set(`item:${String(row._id)}`, { name: row.name })
    }
    return found
}
