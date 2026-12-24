import { foldAccents } from "@/features/campaign-shared/journal/search"
import { mentionsOf } from "../journal/aliases"
import { journalRefs } from "../reconcile/links"
import { namesOf, plainText } from "./text"
import type { Entry } from "./types"

/**
 * Se uma forma de descobrir já conta com a morte ou o sumiço da própria fonte (DND-143). Não basta citar o fantasma ou o corpo dela: o texto
 * precisa dizer que é por ele que a informação chega. Na dúvida a resposta é não: a IA pode ler o trecho, e o mestre, ignorar. Módulo puro.
 */

/** Nos padrões, `@` é a pessoa. O texto chega sem acentos, em minúsculas e sem aspas, com "é" escrito `eh` para não virar o "e" que liga frases. */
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

const INFO = "pistas?|segredos?|verdade|respostas?|informac(?:ao|oes)|nomes?|lugar|local|localizacao|caminho|paradeiro|esconderijo|passagem|entrada|senha|codigo|planos?|identidade|historias?|tudo"
const THING = `${INFO}|cartas?|diarios?|bilhetes?|anotac(?:ao|oes)|mapas?|papel|papeis|documentos?|marcas?|simbolos?|selos?|inscric(?:ao|oes)|gravuras?|gravac(?:ao|oes)|epitafio|tatuage(?:m|ns)|chaves?|ane(?:l|is)|livros?|pergaminhos?|mensage(?:m|ns)|provas?|listas?|frases?|feridas?|ferimentos?|amuletos?|medalh(?:ao|oes)|colar|joias?|cadernos?`
const TOLD = "cont|revel|fal|explic|mostr|sussurr|murmur|entreg|indic|apont|confess|narr|relat|inform|ensin|confirm|avis|denunci|compartilh|delat|convers|gui"
/** O que o meio faz para a informação chegar, no singular: "contam os aldeões" não é ele. */
const TELL = `(?:(?:${TOLD})(?:a|ara|ou)|diz|dira|disse|responde(?:ra|u)?|descreve(?:ra|u)?|transmit(?:e|ira|iu)|conduz(?:ira|iu)?|leva(?:ra)? (?:o grupo|os personagens|os aventureiros)|da(?:ra)? (?:[ao]s? |uma? )?(?:${INFO}))\\b(?!\\s+(?:(?:uma?|[ao]s?)\\s+)?(?:piada|anedota|mentira|bobage)[a-z]*)`
const TELLING = `(?:(?:${TOLD})ar|dizer|responder|descrever|transmitir|conduzir|dar (?:[ao]s? |uma? )?(?:${INFO}))\\b`
const MANNER = "(?:(?:so|apenas|ainda|entao|tambem|sempre|finalmente|enfim|logo|depois|lhes?|nos|se|[a-z]+mente)\\s+)*"
const ASKED = "(?:consultad|interrogad|questionad|ouvid|invocad|convencid)[oa]\\b"
const TELLS = `${MANNER}(?:${TELL}|(?:pode|podera|vai|deve|consegue|aceita|concorda em|tenta|quer|volta a|passa a|comeca a)\\s+(?:lhes? |nos )?${TELLING}|(?:pode|podera|precisa) ser ${ASKED})`
/** Uma vírgula também pode trazer quem disse a frase: ", diz o guarda", ", conta Tobias". */
const QUOTED = `(?!${MANNER}[a-z]+ (?:[ao]s? )?(?!(?:${INFO}|onde|quem|que|como|isso|mais)\\b)[a-z]+(?:\\s+(?:n[ao]s?|em|d[aeo]s?)\\s[^,.;]*)?\\s*(?:[,.!?…]|$))`
const PARTY = "(?:o grupo|os personagens|os aventureiros|os jogadores|alguem)"
/** Um nome próprio no meio da frase chega como `zztobias` (`marked`). */
const NAME = "zz[a-z]+(?:\\s+zz[a-z]+)*"
/** Quem chega ou está em algum lugar: "surge Tobias" muda de sujeito; "surge na torre", não. */
const MOVES = `(?:aparece|surge|volta|retorna|fica|esta|vaga|vagueia|flutua|paira|espera|aguarda|chega|entra|sai|cai|passa|vem|vive|mora|some|desaparece|desperta|acorda|aproxima|manifesta|materializa)(?:va|ra|u)?`
/** Terminam como verbo, mas não são: "você", "toda noite", "gente", "seu". */
const NO_VERB = "(?:[a-z]*mente|ainda|agora|hoje|sempre|ontem|noite|tarde|madrugada|repente|quase|fora|la|ali|ca|aqui|ai|cada|tod[ao]|cert[ao]|outr[ao]|nenhuma|alguma|muita|pouca|tanta|uma|ess[ae]|est[ae]|aquel[ae]|ness[ae]|nest[ae]|naquel[ae]|dess[ae]|dest[ae]|sua|seu|minha|meu|tua|teu|nossa|dela|dele|nela|nele|el[ea]|eu|voce|vossa|mesma|propria|gente|metade|parte|nada|era|seria|havia|existe|foi|que|para|contra|entre|sobre|ante|perante|durante|mediante|desde|ate|onde|enquanto|quando|pela|numa|duma|dona|padre|madre|mestre|embora|triste|alegre|sete|nove|onze|doze|quinze|vinte|trinta)\\b"
/** Uma ação no singular, pela terminação: "bate", "abriu", "atravessava". */
const VERB = `(?!zz|${NO_VERB}|${MOVES}\\b)(?:[a-z]{2,}(?:[aei]|ou|eu|iu)|ve|le|ri|faz|traz|diz|tem|quer|poe|mantem|contem|conduz|produz|seduz|desfaz|fez|trouxe|pos|viu|deu)(?:-(?:se|lhes?|l?[oa]s?|n[oa]s?))?\\b`
/** O que o mesmo sujeito ainda faz depois de um "e" ou de uma vírgula: "bate na porta", "chama Tobias", mas não "padre Tobias recebe". */
const ALSO = `${MANNER}(?:${VERB}(?!\\s+${NAME}\\s+(?!(?:e|ou|mas|em|a|ao|aos|com|para|por|ate|de|d[ao]|n[ao]s?|pel[ao]s?|sobre|sob|quando|sem|entre)\\b)[a-z])|(?!${MOVES})(?!(?:cheg|entr|surg|aparec|vi)[aei]?ndo)[a-z]{2,}ndo\\b(?!\\s+${NAME}\\s+[a-z])|${MOVES}(?:-se)?(?=\\s*,|\\s+(?:n[ao]s?|em|ao|aos|de|d[ao]|com|para|por|pel[ao]|entre|sobre|sob|diante|perto|junto|e|quando|a\\s+(?:zz|quem|cada|tod|el[ea]|noite|meia|[a-z]+r\\b))(?![a-z]*zz)))`
/** O que se guarda ou se leva. Só citado, não muda o sujeito: "protege o relicário e a espada antiga e revela". */
const OBJECT = "(?:espada|adaga|faca|punhal|machado|martelo|arco|flecha|lanca|escudo|elmo|armadura|coroa|diadema|cetro|cajado|varinha|relicario|reliquia|calice|taca|cofre|bau|caixa|altar|estatua|trono|cristal|gema|pedra|orbe|esfera|artefato|tesouro|ouro|prata|emblema|enigma|brasao|retrato|quadro|espelho|manto|capa|tunica|pocao|frasco|vaso|urna|sacola|bolsa|moeda|runa|harpa|lampiao|lanterna)s?"
/** Descrevem, embora terminem como verbo: "verde", "brilhante", "celta" (vale para "o" e "a"). */
const TRAIT = "(?:(?!(?:(?:con|pres|res)?sente|desmente|garante)\\b)[a-z]*(?:nte|stre|ense|ebre)|verde|grande|enorme|forte|leve|triste|alegre|nobre|pobre|doce|breve|livre|suave|rude|firme|celta|persa)\\b"
/** No feminino: "antiga", "sagrada", "mágica". "Desperta", "reza" e o que mais não estiver aqui é lido como ação. */
const TRAIT_A = "(?:(?!(?:nada|cheira|enfada|valida|liquida|(?:ex|re|a|su|du|com|im|multi)plica|publica|brada|agrada|desagrada|degrada|convida|cuida|descuida|duvida|lapida|apelida|elucida|posa|desposa|fabrica|critica|pratica|mastica|comunica|abdica|indica|dedica|reivindica)\\b)[a-z]+(?:ada|ida|osa|[cdglnrst]ica|lfica|tana|iana|eira)|antiga|velha|nova|bela|linda|rara|santa|sacra|negra|branca|preta|vermelha|amarela|roxa|escura|clara|pura|obscura|morta|torta|longa|larga|fina|grossa|pequena|secreta|oculta|maldita|bendita|perfeita|eterna|externa|interna|sinistra|estranha|falsa|cheia|nua|crua|fria|sombria|vazia|macia|unica|ultima|demoniaca|profana|humana|cigana|intacta|incompleta|imensa|densa|robusta|exotica)\\b"
/** O que acompanha o objeto na lista: "antiga", "de prata", "de madeira escura". Uma ação dele ("a estátua desperta") não entra. */
const LOOKS = `(?:${TRAIT}|${TRAIT_A}|(?!${VERB}|${MOVES}\\b|[a-z]+[ae]m\\b)[a-z]+)`
/** "para Ana e Tobias e conta": uma palavra só, sem verbo próprio. */
const ITEM = `(?:[ao]s?\\s+|uma?\\s+)?(?:[a-z]+(?=\\s+(?:e|ou|mas)\\s)|(?:${OBJECT}|${THING})(?:\\s+de\\s+[a-z]+)?(?:\\s+${LOOKS})?(?=\\s+(?:e|ou|mas)\\s|\\s*,))`
/** Um comentário entre vírgulas: ", preso na torre,". */
const ASIDE = "(?:[a-z]+[ai]d[oa]|pres[oa]|palid[oa]|n[ao]s?|em|ao|a noite|de|com|entre|sob|sobre|diante|perto|junto)\\b(?:\\s+[a-z]+){0,3}\\s*,"
/**
 * O sujeito segue o mesmo até o verbo. Depois de um "e", de uma vírgula ou de "onde", outro pode entrar em cena ("e Tobias recebe o grupo e conta"):
 * só passa o que se reconhece como continuação.
 */
const TURN = `,(?!\\s*(?:(?:e|ou|mas)\\s|${ALSO}|${ITEM}|${ASIDE}))|\\b(?:e|ou|mas)\\s+(?!${ALSO}|${ITEM})|(?<!-)\\b(?:quando|se|sempre que|assim que|ate que)\\s+(?!${PARTY}|(?:anoitece|amanhece|escurece|chove)\\b|(?:a (?:lua|noite)|o (?:sol|sino))\\b)|(?<!\\b(?:sempre|assim|ate)\\s)\\bque\\b|\\b(?:quem|onde|enquanto|porque|pois|como(?!\\s+(?:sempre|(?:uma? )?(?:${GHOST}|${VISION}|${UNDEAD}))\\b)|segundo|conforme|cuj[oa]s?)\\b|\\s-\\s`
const SAME = `(?:(?!${TURN})[^.;:()–—@#%])*?`
/** Aqui, um nome seguido de uma ação é outro sujeito: "e de repente Tobias chega". */
const FLOW = `(?:(?!${TURN}|\\b${NAME}\\s+${MANNER}(?:${VERB}|${MOVES}\\b))[^.;:()–—@#%])*?`
const THEN = `${FLOW}(?:\\b(?:e|ou|mas)\\s*(?:,\\s*(?:quando|se|assim que)\\s+${PARTY}\\s[^,.;]*,)?\\s*${TELLS}|,\\s*(?:e |mas )?${QUOTED}${TELLS}|\\b(?:para|ate)\\s+(?:lhes? |nos )?${TELLING})`
/** Colado a quem fala: "@ conta", "@ na torre conta", "@ que assombra a torre conta", "@ é quem conta". */
const NEXT = `(?:\\s+(?:n[ao]s?|em)\\s+(?:[a-z]+\\s+){1,2}?|\\s+que\\s+(?:${VERB}|${ALSO}|${PARTY}\\s+[a-z]+)${SAME}\\s|,?\\s+que\\s+|(?:\\s+n[ao]s?\\s+[a-z]+)?\\s+(?:eh|foi|sera)\\s+(?:mesmo\\s+)?quem\\s+|\\s+)${TELLS}`
/** Quem fala não é ele em "o guarda que viu o fantasma de @ conta" nem em "o filho do fantasma de @ conta". */
const OWN = "(?<!\\bquem?\\s+(?!n[ao]s?\\s|em\\s)(?:[a-z]+\\s+)+(?:[ao]s?|uma?)\\s+)(?<!(?<!\\bvoz\\s)\\b(?:d[aeo]s?|pel[ao]s?|(?:com|sobre|contra)(?:\\s+[ao]s?)?)\\s+)"
/** Abre a frase, ou a parte dela depois da vírgula: em "Tobias viu o fantasma de @ e conta", quem conta é Tobias. */
const START = "(?:^|,\\s*)(?:(?:mas|quando|se|a noite|de noite|[a-z]+ noite|n[ao] [a-z]+)\\s+)?(?:(?:aparece|surge)\\s+)?(?:[ao]s? |uma? )?"
/** "É o fantasma de @ quem revela" e "quem revela é o fantasma de @". */
const IS = "\\b(?:eh|sao|foi|foram|sera|serao)\\s+(?:(?:so|apenas|mesmo|justamente)\\s+)?(?:[ao]s? |uma? )?(?:propri[oa]s? )?"
/** Entre "quem" e o verbo cabe um comentário: "quem, à noite, revela". */
const WHO = `quem?\\s*(?:,\\s*${ASIDE})?\\s*(?:${TELLS}|(?:${TOLD})am\\b)`
const cleft = (who: string) => `${IS}${who}(?:,[^,.;@#%]*,|\\s+n[ao]s?\\s+[a-z]+)?\\s*${WHO}|\\bquem\\s+${TELLS}${SAME}\\s*${IS}${who}`
const says = (who: string) => `${OWN}${who}${NEXT}|${START}${who}${THEN}|${cleft(who)}`

const ASK = "\\b(?:consult|pergunt|interrog|question|convers|fal|convenc|invoc|conjur|indag)[a-z]*\\s+(?:com\\s+|a\\s+)?(?:(?:[ao]s?|ao|uma?)\\s+)?#"
const HEAR = "\\b(?:ouv|escut)[a-z]*\\s+(?:(?:[ao]s?|uma?)\\s+)?#(?!\\s+(?:a )?(?:gem|grit|chor|lament|assombr|uiv))"
const LEARN = "(?:descobr|aprend|consegu|obt|sab|soub)[a-z]*"
const BY = `\\b(?:(?:revelad|contad|mostrad|entregue|dit|narrad|descrit|indicad)[oa]?s?\\s+pel[ao]s?|${LEARN}${SAME}\\s(?:com\\s+(?:[ao]s?|uma?)|(?<!(?:[ai]d|mort|pres)[oa]s?\\s)pel[ao]s?|por meio d[ao]|atraves d[ao]))\\s+#|\\b(?:eh|foi|sera)\\s+(?:com [ao]|pel[ao]|por meio d[ao]|atraves d[ao])\\s+#\\s+que\\s+${PARTY}\\s+${LEARN}`
const AT = "\\b(?:n[ao]s?|em|junto [ao]o?|junto d[ao]|sobre [ao]|sob [ao]|com [ao]|dentro d[ao]|ao lado d[ao]|perto d[ao])\\s+%"
const SEARCH = "\\b(?:examin|revist|investig|vasculh|autops|analis|exum|inspecion)[a-z]*\\s+(?:d?[ao]s?\\s+)?%"
const HOLDS = "(?<!\\b(?:[ao]s?|uma?)\\s)(?:guarda|esconde|contem|carrega|segura|tem|traz|leva|exibe)"
/** Outra pessoa conta ali: "o guarda conta o segredo no túmulo de @". */
const SPEECH = "\\b(?:(?:cont|revel|fal|explic|sussurr|murmur|entreg|confess|narr|relat|inform|confirm)(?:a|ara|am|ou)|diz|disse|dira)\\b"
/** Entre a carta e o corpo, sem ninguém contar nem outra oração começar. */
const NEAR = `(?:(?!${SPEECH}|\\b(?:e|ou|mas)\\s+(?!(?:[ao]s? |uma? )?(?:${THING})\\b)|\\b(?:enquanto|onde|quando|porque|pois)\\b)[^.;:@#%])*?`
const DEAD = [
    says("#"),
    ASK,
    HEAR,
    BY,
    says("%"),
    // Memórias e restos mortais: só no plural e colado, para não confundir com "contam os aldeões".
    `%\\s+${MANNER}(?:${TOLD})am\\b`,
    `(?<!${SPEECH}[^.;,@#%]*)\\b(?:${THING})\\b(?:\\s+${TELL})?${NEAR}${AT}`,
    `${AT}${NEAR}\\b(?:${THING})\\b`,
    `%${SAME}(?:,\\s*)?\\b${HOLDS}\\b${NEAR}\\b(?:${THING})\\b`,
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
    `@${gap("com", "sobre", "onde", "d[aeo]s?")}(?:,\\s*|\\b(?:e|eh|esta|como|ser|for|foi|sendo|mantid[oa]|continua|segue|depois de|apos|quando|uma vez)\\s+)(?:uma? )?(?:prisioneir[oa]|refem|cativ[oa]|${FOUND})\\b`,
    `@${gap("com", "sobre", "onde", "d[aeo]s?")}\\b(?:no|em) (?:seu )?(?:cativeiro|esconderijo)\\b`,
    `\\b(?:depois de|apos|quando|uma vez|se)\\s+(?:ser |for )?${FOUND},?\\s+(?:[ao] )?${ONE}@`,
]
const any = (patterns: readonly string[]) => new RegExp(patterns.join("|"))
const REACH = { dead: any(DEAD), missing: any(MISSING) }
const AGAIN = any(RETURNED)
const SPEAKS = any([says("@")])
/** "Ele conta…", na frase seguinte. */
const GOES_ON = new RegExp(`^(?:mas |porem )?(?:el[ea]|[ao] (?:${GHOST}|${BODY}|${VISION}))(?:${NEXT}|${THEN})|^(?:mas |porem )?(?:eh|foi|sera) el[ea] ${WHO}`)
/** O mesmo, dizendo de quem fala: "O fantasma conta…". */
const NAMED = new RegExp(`^(?:mas |porem )?[ao] (?:${GHOST}|${BODY}|${VISION})\\b`)
const PERSON = "alguem|guardas?|homem|mulher|menin[oa]|garot[oa]|moc[oa]|rapaz|jovem|crianca|senhora?|soldad[oa]|capita|capitao|rei|rainha|principe|princesa|nobre|lorde|barao|baronesa|conde|condessa|duque|duquesa|prefeit[oa]|juiz|juiza|chefe|lider|mestre|mestra|dono|dona|padre|madre|monge|monja|sacerdote|sacerdotisa|clerig[oa]|abade|mag[oa]|brux[oa]|feiticeir[oa]|bard[oa]|druid[oa]|ladrao|ladra|assassin[oa]|cacador|cacadora|pescador|pescadora|mercador|mercadora|vendedor|vendedora|ferreir[oa]|taverneir[oa]|taberneir[oa]|estalajadeir[oa]|coveir[oa]|cavaleir[oa]|barqueir[oa]|marinheir[oa]|curandeir[oa]|cozinheir[oa]|herdeir[oa]|escudeir[oa]|prisioneir[oa]|carcereir[oa]|conselheir[oa]|mensageir[oa]|escriba|bibliotecari[oa]|irma|irmao|pai|mae|filh[oa]|marido|espos[oa]|viuv[oa]|vizinh[oa]|amig[oa]|ti[oa]|prim[oa]|av[o]|net[oa]|sobrinh[oa]|serv[oa]|criad[oa]|ajudante|aprendiz|aldeao|aldea|cultista|informante|testemunha|elf[oa]|anao|ana|orc|goblin|gnomo|estranh[oa]|desconhecid[oa]|rival|inimig[oa]|alia[dt][oa]"
/** "O velho" é alguém; "a harpa velha" e "o velho mapa", não. */
const ELDER = `(?<=\\b(?:[ao]|aos?|uma?|d[ao]|n[ao]|pel[ao]|seu|sua|outr[oa]|ess[ea]|aquel[ea])\\s)velh[oa](?!\\s+(?:${OBJECT}|${THING})\\b)`
/** Quem mais "ele" ou "ela" pode ser. Lugar não conta: "aparece em Valen", "assombra a torre de Valen", "assombra a Torre Negra". */
const PLACE = "(?:torre|cidade|vila|aldeia|floresta|bosque|reino|porto|ruinas|castelo|templo|mansao|ponte|cemiterio|rio|cais|praca|montanha|ilha|vale|estrada|fortaleza)"
const OTHER = new RegExp(`(?<!\\b(?:(?:em|n[ao]s?|pel[ao]s?|${PLACE}(?:\\s+d[aeo]s?)?|${OBJECT}|${THING}|(?:assombr|habit|rond|percorr|atravess)[a-z]+(?:\\s+[ao]s?)?)\\s+(?:zz[a-z]+\\s+)*))\\bzz([a-z]+)|(?<!\\b(?:${OBJECT}|${THING})\\s+)\\b(${PERSON}|${ELDER})\\b`, "g")
/** Cenário que age sozinho e a quem "ele" não se refere: "e o chão treme". */
const SCENERY = "grupo|chao|vento|ar|frio|calor|silencio|tempo|ceu|sol|lua|sino|teto|fogo|noite|dia|manha|nevoa|neblina|chuva|tempestade|luz|sombra|porta|janela|parede|vela|tocha|lareira|agua|terra|sala|casa|temperatura|escuridao"
/** Uma palavra do sujeito, e não a que liga outra coisa a ele: "a espada na pedra", "o anel que brilha". */
const WORD = "(?!(?:que|quem|onde|como|e|ou|mas|com|sem|em|n[ao]s?|[ao]s?|aos?|d[aeo]s?|pel[ao]s?|para|por|sobre|sob|entre|contra)\\b)[a-z]+"
/** Antes do nome: "a bela tapeçaria", "o antigo estandarte". */
const BEFORE = "(?:(?:bel|velh|antig|nov|lind|rar|fals|misterios|precios|sagrad|maldit|unic|ultim|primeir)[oa]|grande|enorme)"
const NOUN = `(?!(?:${SCENERY}|${PLACE}|${OBJECT}|${THING})\\b)${WORD}`
const SUBJECT = `(?:${BEFORE}\\s+${NOUN}|(?!${BEFORE}\\s)${NOUN})(?:\\s+${WORD})?`
/** Só pode ser ação: não descreve o que veio antes, ou tem um objeto depois ("guarda a chave"). */
const ACTION = `${MANNER}(?:${MOVES}\\b|(?!${TRAIT}|${TRAIT_A}|(?:${OBJECT}|mapas?)\\b)${VERB}|${VERB}(?=\\s+(?:os?|as|uma?|seus?|suas?|voces?|tudo|a\\s+(?!zz))\\b))`
/** Um objeto só concorre se age: "a estátua desperta", mas não "o relicário está no altar". */
const AWAKE = `${OBJECT}(?:\\s+de\\s+[a-z]+)?(?:\\s+${LOOKS})?\\s+(?!${MANNER}(?:est|fic)[a-z]+\\b)${ACTION}`
const DOES = `(?:${SUBJECT}(?:\\s+d[aeo]s?\\s+${WORD}(?:\\s+${WORD})?)?\\s+${ACTION}|${AWAKE})`
const CLAUSE = "(?:\\b(?:e|mas|ou|onde|enquanto|porque)|,)\\s+"
/**
 * Outra oração com sujeito próprio, mesmo sem nome conhecido: "mas o forasteiro recebe o grupo". Só concorre com o "ele" ou "ela" do mesmo gênero, e depois
 * de "o poeta" uma palavra em "a" já é ação, porque não concordaria com ele.
 */
const OTHERS = {
    he: new RegExp(`${CLAUSE}${MANNER}(?:o|um|seu|este|esse|aquele|outro)\\s+(?:${DOES}|${SUBJECT}\\s+${MANNER}(?!${TRAIT}|(?:${OBJECT}|mapas?)\\b)${VERB})`),
    she: new RegExp(`${CLAUSE}${MANNER}(?:a|uma|sua|esta|essa|aquela|outra)\\s+${DOES}`),
}
/** "Tobias viu o fantasma de @": o nome que abre a frase não chega marcado. */
const FIRST = new RegExp(`^(?!(?:se|caso|como|[aeo]|os|as|um|n[ao]s?|em|d[aeo]s?|pel[ao]s?|aos?|com|sem|sob|depois|entao|assim)\\b|${NO_VERB})([a-z]+)\\s+${MANNER}${VERB}`)
/** O artigo diz o gênero; a última letra, não ("Luca", "o druida"). Antes de um nome, "a" pode ser só preposição: "conta a Luca". */
const HE = /\b(?:o|ao|d?[oe]ste|d?esse|d?aquele|do|no|pelo|um|seu|meu|outro) $/
const SHE_IS = /\b(?:d?esta|d?essa|d?aquela|da|na|pela|uma|sua|minha|outra|dona) $/
/** Sem artigo que o negue, qualquer pessoa citada pode ser o "ele" ou "ela" da frase seguinte. */
const rival = (row: string, she: boolean) => OTHERS[she ? "she" : "he"].test(row) || FIRST.test(row) || [...row.matchAll(OTHER)].some(({ 2: person, index }) => {
    const before = row.slice(0, index)
    return !(she ? HE.test(before) : SHE_IS.test(before) || (person && /\b(?:a|da|na|pela|uma) (?:[a-z]+ )?$/.test(before)))
})
/** "O fantasma de @… Ela conta": quem conta é a pessoa, e não o fantasma. */
const SHE = /^(?:mas |porem )?(?:(?:eh|foi|sera) )?ela\b/
const FEMININE = /\b(?:aparic|almas?\b|tumba|sepultura|lembranc|memoria|visao|visoes)/
/** Depois de chamar o fantasma, é ele quem fala, mesmo que o texto diga só o nome. */
const ASKING = any([ASK, HEAR])
/** Quem só aparece, sem dizer nada ainda. */
const SHOWN = /[#%]/

/** "se o grupo não a atacar" é uma condição, e não uma negativa. */
const CONDITION = /(?<![-\w])(?:se|caso|enquanto)\s+(?:(?:os?|as?|alguem|el[ea]s?|voces?)\s[^,.;]*?\b)?nao\b[^,.;]*/g
/** "É o fantasma, e não o guarda, quem conta": a negativa é sobre o outro. */
const CONTRAST = /,\s*(?:e\s+)?nao\b[^,.;]*,(?=\s*quem?\b)/g
const DENIED = new RegExp(`\\b(?:nao|nunca|jamais|ninguem|nada|nem|nenhum[a-z]*|impossivel|impede[a-z]*|recusa[a-z]*|calad[oa]|silencio|(?:fica|eh|esta) mud[oa]|sem (?:[ao] )?(?:${GHOST}|${VISION}|${BODY}))\\b`)
/** A frase seguinte ainda fala do mesmo meio. */
const STILL = new RegExp(`^(?:mas |porem |so que )?(?:el[ea]|[ao] (?:${GHOST}|${VISION}|${BODY}))\\b`)
/** Quem precisa estar lá em pessoa não conta por outro meio. */
const ALIVE = /@[^.;]*\b(?:pessoalmente|em pessoa)\b/

/** Maiúscula no meio da frase que não faz um nome: "o Grupo", "o Fantasma", "a Torre". */
const COMMON = new RegExp(`^(?:[aoe]|eh|${GHOST}|${VISION}|${BODY}|${UNDEAD}|${THING}|${PLACE}|grupo|personagens|aventureiros|jogadores|noite|taverna|el[ea]|se|quando|quem|que|n[ao]|em|mas)$`)
/** "A Espada" é o objeto; "Cristal", sem artigo, pode ser alguém. */
const CALLED = new RegExp(`^(?:${OBJECT}|${SCENERY})$`)
const AFTER_ARTICLE = /(?<!\p{L})(?:[ao]s?|uma?|d[ao]s?|n[ao]s?|sua|seu)\s+$/iu
const LINK = /\[([^\]]*)\]\([^()\s]+(?:\s+"[^"]*")?\)/g
/** A frase com `@` no lugar da pessoa. Um link para outro registro nunca é ela, mesmo com o mesmo nome. */
function marked(sentence: string, entry: Pick<Entry, "id" | "title" | "aliases">): string {
    const own = sentence.replaceAll("@", "").replace(LINK, (all, label: string) => {
        const refs = journalRefs(all)
        return refs.includes(entry.id) ? "@" : refs.length ? (namesOf(entry).some((name) => mentionsOf(label, name).length) ? "zzoutrem" : label) : label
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
    const proper = named.normalize("NFC").replace(/["“”'*_]/g, "").replace(/(?<=[\p{L}@,]\s+)\p{Lu}\p{Ll}+/gu, (word, at: number, all: string) => {
        const plain = foldAccents(word)
        return COMMON.test(plain) || (CALLED.test(plain) && AFTER_ARTICLE.test(all.slice(0, at))) ? word : `zz${word}`
    })
    return foldAccents(proper.replace(/(?<!\p{L})é(?!\p{L})/giu, "eh")).replace(/\s+/g, " ").replace(CONDITION, "").replace(/,\s*que\b[^,.;]*,/g, "").replace(CONTRAST, "").trim()
}

/** Acima disto, procurar na frase ficaria lento: se cita a pessoa, fica na dúvida; se não, é ignorada. */
const LONGEST = 700

/** A frase que diz como chegar a quem morreu ou sumiu. Nulo: a forma ainda depende de ele estar lá. */
export function reachIn(text: string, entry: Pick<Entry, "id" | "title" | "aliases" | "status">): string | null {
    const dead = entry.status === "dead"
    const sentences = text.split(/(?<=[.!?…])\s+|\n+/).filter(Boolean)
    const read = sentences.map((sentence) => marked(sentence, entry))
    const long = (row: string) => row.length > LONGEST
    if (read.some((row) => (long(row) && row.includes("@")) || ALIVE.test(row))) return null
    const denied = (i: number) => DENIED.test(read[i]!) || (STILL.test(read[i + 1] ?? "") && DENIED.test(read[i + 1]!))
    if (!dead) {
        const at = read.findIndex((row, i) => !long(row) && REACH.missing.test(row) && !denied(i))
        return at < 0 ? null : plainText(sentences[at]!)
    }
    const signs = read.map((row) => (long(row) ? "" : signed(row)))
    const back = signs.map((row) => AGAIN.test(row))
    const goes = (i: number) => GOES_ON.test(signs[i + 1] ?? "") && (back[i] || !SHE.test(signs[i + 1]!) || FEMININE.test(read[i]!)) && (NAMED.test(signs[i + 1]!) || !rival(signs[i]!, SHE.test(signs[i + 1]!)))
    const at = signs.findIndex((row, i) => !denied(i) && (REACH.dead.test(row) || (back[i] && SPEAKS.test(row)) || ((back[i] || SHOWN.test(row)) && goes(i))))
    // O corpo ou o fantasma leva a algo, mas quem conta em outra frase é a própria pessoa, como se estivesse viva.
    if (at < 0 || (SHOWN.test(signs[at]!) && !ASKING.test(signs[at]!) && signs.some((row, i) => i !== at && !back[i] && SPEAKS.test(row)))) return null
    return plainText(sentences[at]!)
}
