import type { RecollectionDto } from "../../conclusion/types"
import { CONCLUSION_SECTIONS } from "../../conclusion/constants"
import { conclusionItems, conclusionEntryIds } from "../../models/conclusion"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Characters } from "../../models/preparation"
import { entryDtos } from "../journal/dto"
import { journalVisibilityFilter, publicOf, type JournalViewer } from "../journal/visibility"

/**
 * Recordação (DND-173): os textos do final que esta pessoa pode ler agora. O filtro do Diário entra na própria consulta, a cada pedido: quem
 * perdeu o acesso não recebe nada, e ninguém fica sabendo que existem outros.
 */
const readable = (viewer: JournalViewer, ids: readonly string[]) => ({ ...journalVisibilityFilter(viewer), _id: { $in: ids }, "visibility.mode": { $ne: "master" as const } })

export async function hasRecollection(viewer: JournalViewer): Promise<true | undefined> {
    const ids = await conclusionEntryIds(viewer.campaignId)
    return ids.length && (await JournalEntries.exists(readable(viewer, ids))) ? true : undefined
}

export async function readRecollection(viewer: JournalViewer): Promise<RecollectionDto> {
    const { campaignId, memberId } = viewer
    const rows = await conclusionItems().find({ campaignId, entryId: { $ne: null } }, { projection: { section: 1, subject: 1, order: 1, entryId: 1 } }).toArray()
    if (!rows.length) return { items: [] }
    const [docs, own] = await Promise.all([
        JournalEntries.find(readable(viewer, rows.flatMap((row) => row.entryId ?? []))).lean<JournalEntryDoc[]>(),
        Characters.find({ campaignId, memberId, active: true }).select({ _id: 1 }).lean(),
    ])
    const mine = new Set(own.map((row) => String(row._id)))
    const byEntry = new Map(rows.map((row) => [row.entryId, { ...row, mine: row.subject?.kind === "character" && mine.has(row.subject.id) }]))
    const read = docs.filter((doc) => publicOf(doc))
    const dtos = new Map((await entryDtos(viewer, read)).map((dto) => [dto.id, dto]))
    const place = (section: (typeof rows)[number]["section"]) => CONCLUSION_SECTIONS.indexOf(section)
    return {
        items: read
            .flatMap((doc) => {
                const row = byEntry.get(String(doc._id))
                const entry = dtos.get(String(doc._id))
                return row && entry ? [{ ...row, entry }] : []
            })
            // O epílogo do personagem de quem lê abre a página.
            .sort((a, b) => Number(b.mine) - Number(a.mine) || place(a.section) - place(b.section) || a.order - b.order)
            .map(({ section, mine, entry }) => ({ section, mine, entry })),
    }
}
