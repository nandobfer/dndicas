import { structureStages } from "../../models/structure"

/**
 * O contexto de uma rodada que não cabe no documento da preparação (DND-161). Fica em pedaços, junto das respostas pagas, e some com elas
 * depois do mesmo prazo. A rodada vai no id: a retomada lê o mesmo, e outra rodada nunca lê o de antes.
 */
const WHOLE = 4_000_000
const PIECE = 3_000_000

interface Owner {
    _id: string
    campaignId: string
    batch: string
    round: number
}
const pieceId = ({ campaignId, _id, batch, round }: Owner, i: number) => `${campaignId}:context:${_id}:${batch}:${round}:${i}`

/** Guarda o que é grande e diz se guardou; o pequeno continua no próprio documento. */
export async function freeze(owner: Owner, value: unknown): Promise<boolean> {
    const text = JSON.stringify(value)
    if (Buffer.byteLength(text) <= WHOLE) return false
    const pieces: string[] = []
    for (let from = 0; from < text.length; ) {
        let to = Math.min(text.length, from + PIECE)
        // Um caractere de dois códigos não pode ficar partido entre dois documentos.
        if (to < text.length && /[\uD800-\uDBFF]/.test(text[to - 1]!)) to--
        pieces.push(text.slice(from, to))
        from = to
    }
    // O primeiro diz quantos são, e por isso é o último a ser gravado.
    for (let i = pieces.length - 1; i >= 0; i--)
        await structureStages().updateOne({ _id: pieceId(owner, i) }, { $set: { campaignId: owner.campaignId, stage: "context", output: { total: pieces.length, text: pieces[i] }, updatedAt: Date.now() } }, { upsert: true })
    return true
}

export async function thaw<T>(owner: Owner): Promise<T | null> {
    const load = async (i: number) => (await structureStages().findOne({ _id: pieceId(owner, i) }))?.output as { total: number; text: string } | undefined
    const first = await load(0)
    if (!first) return null
    const rest = await Promise.all(Array.from({ length: first.total - 1 }, (_, i) => load(i + 1)))
    return rest.every(Boolean) ? (JSON.parse([first, ...rest].map((piece) => piece!.text).join("")) as T) : null
}
