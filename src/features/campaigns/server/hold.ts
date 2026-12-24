import type { ClientSession, Model, UpdateQuery } from "mongoose"

/** Segura o documento até o fim da transação: quem o mudar ao mesmo tempo colide, e um dos dois é refeito. Ele sai como entrou. */
export async function hold<T>(model: Model<T>, filter: Record<string, unknown>, session: ClientSession): Promise<boolean> {
    const options = { session, strict: false, timestamps: false } as const
    const held = await model.updateOne(filter, { $set: { hold: true } } as UpdateQuery<T>, options)
    if (held.matchedCount) await model.updateOne(filter, { $unset: { hold: 1 } } as UpdateQuery<T>, options)
    return held.matchedCount > 0
}
