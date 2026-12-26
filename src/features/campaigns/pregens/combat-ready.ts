import { parseMentionsFromHtml } from "@/features/character-sheets/utils/sheet-rules"
import { damage } from "../combat/rolls"

/** O que falta para a ficha lutar na mesa (DND-170), pela mesma leitura que monta a rolagem. */
export interface ReadyAttack {
    name?: unknown
    attackBonus?: unknown
    damageType?: unknown
}
export interface ReadyItem {
    name?: unknown
    equipped?: unknown
    catalogItemType?: unknown
    catalogItemId?: unknown
}
const html = (value: unknown) => String(value ?? "")
const plain = (value: unknown) => html(value).replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()
const bonusOf = (attack: ReadyAttack) => html(attack.attackBonus).trim()
const rolls = (attack: ReadyAttack) => damage(html(attack.damageType)) !== null
const hits = (attack: ReadyAttack) => /^[+-]?\d+$/.test(bonusOf(attack))

/** Ataques que citam esta entrada do catálogo, ou que têm o mesmo nome. */
export function attacksFor<T extends ReadyAttack>(attacks: readonly T[], type: "Item" | "Magia", id: unknown, name: unknown): T[] {
    return attacks.filter((attack) => {
        const mentions = parseMentionsFromHtml(html(attack.name)).filter((mention) => mention.entityType === type)
        return mentions.length ? mentions.some((mention) => mention.id === String(id)) : plain(attack.name).toLowerCase() === plain(name).toLowerCase()
    })
}
export const hasRoll = (attacks: readonly ReadyAttack[]) => attacks.some(rolls)

export function combatGaps(items: readonly ReadyItem[], attacks: readonly ReadyAttack[]): string[] {
    const gaps = items
        .filter((item) => item.equipped && item.catalogItemType === "arma" && !attacksFor(attacks, "Item", item.catalogItemId, item.name).some((attack) => hits(attack) && rolls(attack)))
        .map((item) => `“${plain(item.name)}” está em uso, mas sem ataque com bônus e dano prontos para rolar. Confira os ataques da ficha.`)
    if (gaps.length) return gaps
    // Sem bônus, vale o que pede salvaguarda; bônus que a mesa não lê não rola.
    return attacks.some((attack) => rolls(attack) && (!bonusOf(attack) || hits(attack))) ? [] : ["Falta uma ação de combate pronta para rolar: ponha uma arma em uso ou acrescente um ataque com dano."]
}
