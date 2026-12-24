import type { PlanContent } from "../plan/types"
import { briefEntries } from "../plan/view"
import type { PrepContent } from "../session-prep/schema"
import type { PlanPiece } from "./types"

/** As situações dos capítulos preparados: ficam escritas dentro do próprio plano. Módulo puro. */
export const situationsOf = ({ nodes }: Pick<PlanContent, "nodes">): PlanPiece[] =>
    nodes.flatMap((node) =>
        node.brief.flatMap((block): PlanPiece[] =>
            block.section === "situation" ? [{ id: block.id, kind: "situation", title: block.title || "Situação sem nome", text: block.text, nodeId: node.id, entryIds: [...new Set(briefEntries([block]))], requires: block.requires, important: false }] : [],
        ),
    )

const entryOf = (ref: { type: string; id: string } | null) => (ref?.type === "entry" ? [ref.id] : [])
/** Uma pista ou um encontro escrito no roteiro de uma cena. */
export function pieceOf({ id, sceneId, sessionId, content }: { id: string; sceneId: string | null; sessionId: string; content: PrepContent }): PlanPiece | null {
    const base = { id, nodeId: sceneId ?? sessionId, title: content.title, requires: [] }
    if (content.kind === "clue") return { ...base, kind: "clue", title: content.title || "Pista sem nome", text: content.truth || content.reveals, entryIds: [...new Set([...entryOf(content.ref), ...content.ways.flatMap((way) => entryOf(way.source))])], important: content.important }
    if (content.kind === "encounter") return { ...base, kind: "encounter", title: content.title || "Encontro sem nome", text: content.objective, entryIds: [...new Set([...entryOf(content.ref), ...content.participants.flatMap((row) => entryOf(row.ref))])], important: false }
    return null
}
