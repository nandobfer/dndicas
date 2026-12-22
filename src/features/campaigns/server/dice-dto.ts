import type { Roll } from "../dice/schema"
import type { RecordRoll } from "../models/dice-rolls"

/** A ordem interna (`sequence`) fica de fora: quem monta um `Entry` usa a posição para o leitor (`rollPosition`). */
export function publicRoll({
    sessionId,
    author,
    result,
    label,
    visibility,
    readers,
}: Pick<RecordRoll, "sessionId" | "author" | "result" | "label" | "visibility" | "readers">): Roll {
    const { memberId, name, primaryColor } = author
    const { rollId, terms, mode, selectedD20, modifierParts, diceTotal, modifier, total, createdAt } = result
    const other = visibility === "private" ? readers?.find((id) => id !== memberId) : undefined
    return {
        ...(label ? { label: label.split(" · ")[0] } : {}),
        sessionId,
        ...(visibility && visibility !== "public" ? { visibility } : {}),
        ...(other ? { with: other } : {}),
        author: { memberId, name, primaryColor },
        result: { rollId, terms, mode, selectedD20, modifierParts, diceTotal, modifier, total, createdAt },
    }
}
