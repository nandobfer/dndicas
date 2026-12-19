import type { Entry } from "../dice/schema"

export function publicRoll({ sequence, sessionId, author, result }: Entry): Entry {
    const { memberId, name, primaryColor } = author
    const { rollId, terms, mode, selectedD20, modifierParts, diceTotal, modifier, total, createdAt } = result
    return {
        sequence,
        sessionId,
        author: { memberId, name, primaryColor },
        result: { rollId, terms, mode, selectedD20, modifierParts, diceTotal, modifier, total, createdAt },
    }
}
