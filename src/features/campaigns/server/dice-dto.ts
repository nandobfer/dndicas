import type { Entry } from "../dice/schema"
import type { RecordRoll } from "../models/dice-rolls"

export function publicRoll({
    sequence,
    sessionId,
    author,
    result,
    label,
    visibility,
    readers,
}: Pick<RecordRoll, "sequence" | "sessionId" | "author" | "result" | "label" | "visibility" | "readers">): Entry {
    const { memberId, name, primaryColor } = author
    const { rollId, terms, mode, selectedD20, modifierParts, diceTotal, modifier, total, createdAt } = result
    const other = visibility === "private" ? readers?.find((id) => id !== memberId) : undefined
    return {
        sequence,
        ...(label ? { label: label.split(" · ")[0] } : {}),
        sessionId,
        ...(visibility && visibility !== "public" ? { visibility } : {}),
        ...(other ? { with: other } : {}),
        author: { memberId, name, primaryColor },
        result: { rollId, terms, mode, selectedD20, modifierParts, diceTotal, modifier, total, createdAt },
    }
}
