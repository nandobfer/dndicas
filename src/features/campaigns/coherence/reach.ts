import { foldAccents } from "@/features/campaign-shared/journal/search"
import { mentionsOf } from "../journal/aliases"
import { journalRefs } from "../reconcile/links"
import { namesOf, plainText } from "./text"
import type { Entry } from "./types"

/**
 * Se uma forma de descobrir já conta com a morte ou o sumiço da própria fonte (DND-143). Não basta citar o fantasma ou o corpo dela: o texto
 * precisa dizer que é por ele que a informação chega. Na dúvida a resposta é não: a IA pode ler o trecho, e o mestre, ignorar. Módulo puro.
 */

/** Nos padrões, `@` é a pessoa. O texto chega sem acentos, em minúsculas e sem aspas. */
const STOP = "(?!(?:que|quem|onde|d[aeo]s?|e|com|contra|por|entre|para|sem|sobre)\\b)"
const ONE = `(?:${STOP}[a-z]+\\s+)?`
const GHOST = "fantasmas?|espectros?|espiritos?|aparicao|aparicoes|almas?"
const VISION = "lembrancas?|memorias?|sonhos?|visao|visoes|flashbacks?"
const BODY = "corpo|cadaver|restos mortais|tumulo|tumba|sepultura"
const UNDEAD = "mort[oa][- ]viv[oa]|vampir[oa]|zumbi|lich"
/** "fantasma de @", "corpo da taverneira @", "espírito atormentado de @". */
const OF = `(?:\\s+[a-z]+(?:ad|id|antig|velh)[oa]s?)?\\s+d[aeo]s?\\s+${ONE}@`
/** O que cabe entre a pessoa e o meio sem mudar de assunto. */
const gap = (...stop: string[]) => `(?:(?!\\b(?:${["que", ...stop].join("|")})\\b)[^.;])*?`
const DEAD_TALK = "(?:fal|convers)[a-z]* com (?:os |a |o )?mort[oa]s?|necromancia"

/** O meio vira um sinal só: `#` é quem fala por ela, `%` é o que a guarda. Assim, a `@` que sobra é a própria pessoa. */
const SPEAKER = new RegExp(`\\b(?:${GHOST})(?:${OF}|\\s+@)`, "g")
const KEEPER = new RegExp(`\\b(?:${BODY}|${VISION})${OF}`, "g")
const signed = (row: string) => row.replace(SPEAKER, "#").replace(KEEPER, "%")

const INFO = "pistas?|segredos?|verdade|respostas?|informac(?:ao|oes)|nomes?|lugar|local|caminho|paradeiro|historia|tudo"
const THING = `${INFO}|cartas?|diarios?|bilhetes?|anotac(?:ao|oes)|mapas?|papel|papeis|documentos?|marcas?|simbolos?|selos?|inscric(?:ao|oes)|gravuras?|gravac(?:ao|oes)|epitafio|tatuage(?:m|ns)|chaves?|ane(?:l|is)|livros?|pergaminhos?|mensage(?:m|ns)|provas?|listas?|frases?|feridas?|ferimentos?|amuletos?|medalh(?:ao|oes)|colar|joias?|cadernos?`
const TOLD = "cont|revel|fal|explic|mostr|sussurr|murmur|entreg|indic|apont|confess|narr|relat|inform|ensin|confirm|avis|denunci|compartilh|delat|convers|gui"
/** O que o meio faz para a informação chegar, no singular: "contam os aldeões" não é ele. */
const TELL = `(?:(?:${TOLD})(?:a|ara|ou)|diz|dira|disse|responde(?:ra|u)?|descreve(?:ra|u)?|transmit(?:e|ira|iu)|conduz(?:ira|iu)?|leva(?:ra)? (?:o grupo|os personagens|os aventureiros)|da(?:ra)? (?:[ao]s? |uma? )?(?:${INFO}))\\b`
const TELLING = `(?:(?:${TOLD})ar|dizer|responder|descrever|transmitir|conduzir|dar (?:[ao]s? |uma? )?(?:${INFO}))\\b`
const MANNER = "(?:(?:so|apenas|ainda|entao|tambem|sempre|finalmente|enfim|logo|depois|lhes?|nos|se|[a-z]+mente)\\s+)*"
const ASKED = "(?:consultad|interrogad|questionad|ouvid|invocad|convencid)[oa]\\b"
const TELLS = `${MANNER}(?:${TELL}|(?:pode|podera|vai|deve|consegue|aceita|concorda em|tenta|quer|volta a|passa a|comeca a)\\s+(?:lhes? |nos )?${TELLING}|(?:pode|podera|precisa) ser ${ASKED})`
/** Uma vírgula também pode trazer quem disse a frase: ", diz o guarda". */
const QUOTED = `(?!${MANNER}[a-z]+ [ao] (?!(?:${INFO})\\b)[a-z]+\\s*[.!?…]*$)`
/** O sujeito segue o mesmo até o verbo: "aparece na torre e conta", mas não "assombra a torre e o guarda conta". */
const SAME = "(?:(?!\\benquanto\\b|\\be\\s+(?:[ao]s?|uma?)\\s)[^.;@#%])*?"
const THEN = `${SAME}(?:\\b(?:e|ou|mas)\\s+${TELLS}|,\\s*(?:e |mas )?${QUOTED}${TELLS}|\\b(?:para|a|ate)\\s+(?:lhes? |nos )?${TELLING})`
/** Colado a quem fala: "@ conta", "@ na torre conta", "@ que assombra a torre conta". */
const NEXT = `(?:\\s+(?:n[ao]s?|em)\\s+(?:[a-z]+\\s+){1,2}?|\\s+que\\s[^,.;@#%]*?\\b|,?\\s+que\\s+|\\s+)${TELLS}`
/** Abre a frase, ou a parte dela depois da vírgula: em "Tobias viu o fantasma de @ e conta", quem conta é Tobias. */
const START = "(?:^|,\\s*)(?:(?:mas|quando|se|a noite|de noite|[a-z]+ noite|n[ao] [a-z]+)\\s+)?(?:(?:aparece|surge)\\s+)?(?:[ao]s? |uma? )?"
const says = (who: string) => `${who}${NEXT}|${START}${who}${THEN}`

const ASK = "\\b(?:consult|pergunt|interrog|question|convers|fal|convenc|invoc|conjur|indag)[a-z]*\\s+(?:com\\s+|a\\s+)?(?:(?:[ao]s?|ao|uma?)\\s+)?#"
const HEAR = "\\b(?:ouv|escut)[a-z]*\\s+(?:(?:[ao]s?|uma?)\\s+)?#(?!\\s+(?:a )?(?:gem|grit|chor|lament|assombr|uiv))"
const BY = `\\b(?:(?:revelad|contad|mostrad|entregue|dit|narrad|descrit|indicad)[oa]?s?\\s+pel[ao]s?|(?:descobr|aprend|consegu|obt)[^.;@#%]*?\\bcom\\s+(?:[ao]s?|uma?))\\s+#`
const AT = "\\b(?:n[ao]s?|em|junto [ao]o?|junto d[ao]|sobre [ao]|sob [ao]|com [ao]|dentro d[ao]|ao lado d[ao]|perto d[ao])\\s+%"
const SEARCH = "\\b(?:examin|revist|investig|vasculh|autops|analis|exum|inspecion)[a-z]*\\s+(?:d?[ao]s?\\s+)?%"
const HOLDS = "(?:guarda|esconde|contem|carrega|segura|tem|traz|leva|exibe)"
const DEAD = [
    says("#"),
    ASK,
    HEAR,
    BY,
    says("%"),
    // Memórias e restos mortais: só no plural e colado, para não confundir com "contam os aldeões".
    `%\\s+${MANNER}(?:${TOLD})am\\b`,
    `\\b(?:${THING})\\b[^.;@#%]*?${AT}`,
    `${AT}[^.;@#%]*?\\b(?:${THING})\\b`,
    `%[^.;,@#%]*?\\b${HOLDS}\\b[^.;@#%]*?\\b(?:${THING})\\b`,
    SEARCH,
    // Ela mesma pode voltar a falar.
    `\\b(?:ressuscit|reviv|invoc|conjur)[a-z]*\\s+(?:[ao] )?@`,
    `@${gap()}\\b(?:ressuscitad[oa]|revivid[oa]|volt(?:a|ou|ar) a vida)\\b`,
    `\\b(?:${DEAD_TALK})\\b${gap("d[aeo]s?")}[@%]`,
    `\\b(?:consult|pergunt|interrog|ouv)[a-z]*\\s+(?:a |com )?@${gap()}\\b(?:${DEAD_TALK})\\b`,
]
/** Ela mesma é o fantasma, ou aparece em sonho: ainda falta dizer que ela conta. */
const RETURNED = [
    // "@ volta como um fantasma e…", mas não "@ conta como um fantasma matou…".
    `@${gap()}\\b(?:como|em forma de|vir(?:a|ou)|torn(?:a|ou)-se)\\s+(?:uma? )?(?:${GHOST}|${UNDEAD})(?=\\s*(?:$|[,.;:!?…)]|(?:e|para|no|na|em|a|ao|aos|quando|se|depois|durante)\\b))`,
    `@,\\s+(?:ja |agora |hoje )?(?:uma? )?(?:${GHOST}|${UNDEAD})\\s*,`,
    `@${gap()}\\b(?:em|num) sonhos?\\b`,
    `\\b(?:em|num|numa)\\s+(?:sonhos?|visao|flashback),?\\s+(?:[ao] )?${ONE}@`,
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
const AGAIN = any(RETURNED)
const SPEAKS = any([says("@")])
/** "Ele conta…", na frase seguinte. */
const GOES_ON = new RegExp(`^(?:mas |porem )?(?:el[ea]|[ao] (?:${GHOST}|${BODY}|${VISION}))(?:${NEXT}|${THEN})`)
/** "O fantasma de @… Ela conta": quem conta é a pessoa, e não o fantasma. */
const SHE = /^(?:mas |porem )?ela\b/
const FEMININE = /\b(?:aparic|almas?\b|tumba|sepultura|lembranc|memoria|visao|visoes)/
/** Depois de chamar o fantasma, é ele quem fala, mesmo que o texto diga só o nome. */
const ASKING = any([ASK, HEAR])
/** Quem só aparece, sem dizer nada ainda. */
const SHOWN = /[#%]/

/** "se o grupo não a atacar" é uma condição, e não uma negativa. */
const CONDITION = /(?<![-\w])(?:se|caso|enquanto)\s+(?:(?:os?|as?|alguem|el[ea]s?|voces?)\s[^,.;]*?\b)?nao\b[^,.;]*/g
const DENIED = new RegExp(`\\b(?:nao|nunca|jamais|ninguem|nada|nem|nenhum[a-z]*|impossivel|impede[a-z]*|recusa[a-z]*|calad[oa]|silencio|(?:fica|e|esta) mud[oa]|sem (?:[ao] )?(?:${GHOST}|${VISION}|${BODY}))\\b`)
/** A frase seguinte ainda fala do mesmo meio. */
const STILL = new RegExp(`^(?:mas |porem |so que )?(?:el[ea]|[ao] (?:${GHOST}|${VISION}|${BODY}))\\b`)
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
    const dead = entry.status === "dead"
    const sentences = text.split(/(?<=[.!?…])\s+|\n+/).filter(Boolean)
    const read = sentences.map((sentence) => marked(sentence, entry))
    if (read.some((row) => ALIVE.test(row))) return null
    const denied = (i: number) => DENIED.test(read[i]!) || (STILL.test(read[i + 1] ?? "") && DENIED.test(read[i + 1]!))
    if (!dead) {
        const at = read.findIndex((row, i) => REACH.missing.test(row) && !denied(i))
        return at < 0 ? null : plainText(sentences[at]!)
    }
    const signs = read.map(signed)
    const back = signs.map((row) => AGAIN.test(row))
    const goes = (i: number) => GOES_ON.test(signs[i + 1] ?? "") && (back[i] || !SHE.test(signs[i + 1]!) || FEMININE.test(read[i]!))
    const at = signs.findIndex((row, i) => !denied(i) && (REACH.dead.test(row) || (back[i] && SPEAKS.test(row)) || ((back[i] || SHOWN.test(row)) && goes(i))))
    // O corpo ou o fantasma leva a algo, mas quem conta em outra frase é a própria pessoa, como se estivesse viva.
    if (at < 0 || (SHOWN.test(signs[at]!) && !ASKING.test(signs[at]!) && signs.some((row, i) => i !== at && !back[i] && SPEAKS.test(row)))) return null
    return plainText(sentences[at]!)
}
