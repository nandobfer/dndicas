import { foldAccents } from "@/features/campaign-shared/journal/search"
import { mentionsOf } from "../journal/aliases"
import { journalRefs } from "../reconcile/links"
import { namesOf, plainText } from "./text"
import type { Entry } from "./types"

/**
 * Se uma forma de descobrir já conta com a morte ou o sumiço da própria fonte (DND-143). Só vale quando o texto liga o meio a ela: o fantasma
 * de outro, ou um fantasma que não fala, não revela nada. Na dúvida a resposta é não: a IA pode ler o trecho, e o mestre, ignorar. Módulo puro.
 */

/** Nos padrões, `@` é a pessoa. O texto chega sem acentos, em minúsculas e sem aspas. */
const STOP = "(?!(?:que|quem|onde|d[aeo]s?|e|com|contra|por|entre|para|sem|sobre)\\b)"
const ONE = `(?:${STOP}[a-z]+\\s+)?`
const GHOST = "fantasmas?|espectros?|espiritos?|aparicao|aparicoes|almas?|lembrancas?|memorias?|sonhos?|visao|visoes|flashbacks?"
const BODY = "corpo|cadaver|restos mortais|tumulo|tumba|sepultura"
const UNDEAD = "mort[oa][- ]viv[oa]|vampir[oa]|zumbi|lich"
/** "fantasma de @", "corpo da taverneira @", "espírito atormentado de @". */
const OF = `(?:\\s+[a-z]+(?:ad|id|antig|velh)[oa]s?)?\\s+d[aeo]s?\\s+${ONE}@`
/** O que cabe entre a pessoa e o meio sem mudar de assunto. */
const gap = (...stop: string[]) => `(?:(?!\\b(?:${["que", ...stop].join("|")})\\b)[^.;])*?`
const DEAD_TALK = "(?:fal|convers)[a-z]* com (?:os |a |o )?mort[oa]s?|necromancia"

const DEAD = [
    `\\b(?:${GHOST}|${BODY})${OF}`,
    `\\b(?:${GHOST})\\s+@`,
    // "@ volta como um fantasma e…", mas não "@ conta como um fantasma matou…".
    `@${gap()}\\b(?:como|em forma de|vir(?:a|ou)|torn(?:a|ou)-se)\\s+(?:uma? )?(?:${GHOST}|${UNDEAD})(?=\\s*(?:$|[,.;:!?…)]|(?:e|para|no|na|em|a|ao|aos|quando|se|depois|durante)\\b))`,
    `@,\\s+(?:ja |agora |hoje )?(?:uma? )?(?:${GHOST}|${UNDEAD})\\s*,`,
    `@${gap()}\\b(?:em|num) sonhos?\\b`,
    `\\b(?:em|num|numa)\\s+(?:sonhos?|visao|flashback),?\\s+(?:[ao] )?${ONE}@`,
    `\\b(?:ressuscit|reviv|invoc|conjur)[a-z]*\\s+(?:[ao] )?@`,
    `@${gap()}\\b(?:ressuscitad[oa]|revivid[oa]|volt(?:a|ou|ar) a vida)\\b`,
    `\\b(?:${DEAD_TALK})\\b${gap("d[aeo]s?")}@`,
    `\\b(?:consult|pergunt|interrog|ouv)[a-z]*\\s+(?:a |com )?@${gap()}\\b(?:${DEAD_TALK})\\b`,
]
const FOUND = "(?:resgatad|libertad|encontrad|achad|localizad)[oa]"
const MISSING = [
    `\\b(?:resgat|libert|salv)[a-z]*\\s+(?:[ao] )?${ONE}@`,
    `\\b(?:depois de|apos|ao|se o grupo|quando o grupo)\\s+(?:encontr|ach|localiz)[a-z]*\\s+(?:[ao] )?${ONE}@`,
    `\\b(?:paradeiro|cativeiro|cela|esconderijo|resgate)${OF}`,
    `@${gap("com", "sobre", "onde", "d[aeo]s?")}(?:,\\s*|\\b(?:e|esta|como|ser|for|foi|sendo|mantid[oa]|continua|segue|depois de|apos|quando|uma vez)\\s+)(?:uma? )?(?:prisioneir[oa]|refem|cativ[oa]|${FOUND})\\b`,
    `@${gap("com", "sobre", "onde", "d[aeo]s?")}\\b(?:no|em) (?:seu )?(?:cativeiro|esconderijo)\\b`,
    `\\b(?:depois de|apos|quando|uma vez|se)\\s+(?:ser |for )?${FOUND},?\\s+(?:[ao] )?${ONE}@`,
]
const any = (patterns: readonly string[]) => new RegExp(patterns.join("|"))
const REACH = { dead: any(DEAD), missing: any(MISSING) }

/** "se o grupo não a atacar" é uma condição, e não uma negativa. */
const CONDITION = /(?<![-\w])(?:se|caso|enquanto)\s+(?:(?:os?|as?|alguem|el[ea]s?|voces?)\s[^,.;]*?\b)?nao\b[^,.;]*/g
const DENIED = new RegExp(`\\b(?:nao|nunca|jamais|ninguem|nada|nem|nenhum[a-z]*|impossivel|impede[a-z]*|recusa[a-z]*|calad[oa]|silencio|(?:fica|e|esta) mud[oa]|sem (?:[ao] )?(?:${GHOST}|${BODY}))\\b`)
/** A frase seguinte ainda fala do mesmo meio. */
const STILL = new RegExp(`^(?:mas |porem |so que )?(?:el[ea]|[ao] (?:${GHOST}|${BODY}))\\b`)
/** Quem precisa estar lá em pessoa não conta por outro meio. */
const ALIVE = /@[^.;]*\b(?:pessoalmente|em pessoa)\b/

const LINK = /\[([^\]]*)\]\([^()\s]+(?:\s+"[^"]*")?\)/g
/** A frase com `@` no lugar da pessoa. Um link para outro registro nunca é ela, mesmo com o mesmo nome. */
function marked(sentence: string, entry: Pick<Entry, "id" | "title" | "aliases">): string {
    const own = sentence.replaceAll("@", "").replace(LINK, (all, label: string) => {
        const refs = journalRefs(all)
        return refs.includes(entry.id) ? "@" : refs.length ? "outrem" : label
    })
    const named = namesOf(entry)
        .sort((a, b) => b.length - a.length)
        .reduce((text, name) => {
            let [out, from] = ["", 0]
            for (const [start, end] of mentionsOf(text, name)) {
                out += `${text.slice(from, start)}@`
                from = end
            }
            return out + text.slice(from)
        }, own)
    return foldAccents(named.normalize("NFC")).replace(/["“”'*_]/g, "").replace(/\s+/g, " ").replace(CONDITION, "").replace(/,\s*que\b[^,.;]*,/g, "").trim()
}

/** A frase que diz como chegar a quem morreu ou sumiu. Nulo: a forma ainda depende de ele estar lá. */
export function reachIn(text: string, entry: Pick<Entry, "id" | "title" | "aliases" | "status">): string | null {
    const words = entry.status === "dead" ? REACH.dead : REACH.missing
    const sentences = text.split(/(?<=[.!?…])\s+|\n+/).filter(Boolean)
    const read = sentences.map((sentence) => marked(sentence, entry))
    if (read.some((row) => ALIVE.test(row))) return null
    const at = read.findIndex((row, i) => words.test(row) && !DENIED.test(row) && !(STILL.test(read[i + 1] ?? "") && DENIED.test(read[i + 1]!)))
    return at < 0 ? null : plainText(sentences[at]!)
}
