import { lines } from "../../models/recordings"
import { stages, type ItemDoc } from "../../models/session-analysis"
import { playNotes } from "../../models/plays"
import { textOf, type SessionFacts } from "./facts"
import { loadWritten } from "./notes"
import { roleOf } from "./prompts"
import type { AnalysisSource } from "./source"

/** O trecho por trás de cada evidência, com quem falou (DND-132). Só para o mestre conferir antes de aprovar. */
export type Excerpts = Map<string, { speaker?: string; text: string }>
const EXCERPT = 280
const cut = (text: string) => (text.length > EXCERPT ? `${text.slice(0, EXCERPT).trimEnd()}…` : text)

export async function loadExcerpts(source: AnalysisSource, rows: Pick<ItemDoc, "evidence">[]): Promise<Excerpts> {
    const cited = rows.flatMap((row) => row.evidence)
    const spoken = [...new Set(cited.flatMap((e) => e.lineId ?? []))]
    const [heard, facts, written] = await Promise.all([
        spoken.length ? lines().find({ _id: { $in: spoken }, session: { $in: source.recordings.map((r) => r._id) } }).toArray() : [],
        stages().findOne({ _id: `${source.id}:facts` }, { projection: { "output.people": 1 } }),
        cited.some((e) => e.ref) ? loadWritten(source) : { proven: [], context: [] },
    ])
    const people = (facts?.output as Pick<SessionFacts, "people"> | undefined)?.people ?? []
    const excerpts: Excerpts = new Map(heard.map((line) => [line._id, { speaker: roleOf(line, { people }).label, text: cut(textOf(line)) }]))
    for (const { ref, text, author } of [...written.proven, ...written.context]) excerpts.set(ref, { ...(author ? { speaker: author } : {}), text: cut(text) })
    // O registro que o mestre deixou de autorizar continua sendo dele: a evidência antiga ainda mostra de onde veio.
    const gone = [...new Set(cited.flatMap((e) => (e.ref?.startsWith("n:") && !excerpts.has(e.ref) ? [e.ref.slice(2)] : [])))]
    if (gone.length) for (const note of await playNotes().find({ campaignId: source.campaignId, _id: { $in: gone } }).toArray()) excerpts.set(`n:${note._id}`, { text: cut(note.text) })
    return excerpts
}
