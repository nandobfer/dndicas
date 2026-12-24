/**
 * Adjetivos que terminam como um verbo no presente ("grega", "verde"), para `reach.ts` saber que "a estátua grega" só descreve e que "a estátua
 * desperta" age. São trechos de regex, sem acento. Fora daqui, o que tem forma de verbo é lido como ação.
 */

/** Cores que também são o nome de uma coisa: "o livro turquesa", mas "a estátua limpa prata". */
const TINTS = "rosa|cinza|turquesa|prata|esmeralda|ametista|safira|purpura|mostarda|terracota|abobora|areia|palha|creme|ocre|bronze|jade|chocolate|champanhe"

/** Valem para "o" e "a". */
export const TRAIT =
    "(?:(?!(?:(?:con|pres|res)?sente|desmente|garante|conquista|avista|revista|despista|alista|entrevista|enquista)\\b)(?:[a-z]*(?:nte|stre|ense|ebre)|[a-z]{3,}ista)|" +
    "verde|grande|enorme|forte|leve|triste|alegre|nobre|pobre|doce|breve|livre|suave|rude|firme|celta|persa|careca|careta|cosmopolita|hipocrita|" +
    "celeste|agreste|rebelde|covarde|humilde|grave|podre|mole|chique|bege|precoce|unanime|ingreme|mediocre|infame|disforme|uniforme|solene|perene|" +
    "inerte|imune|impune|insigne|torpe|escarlate|" +
    `cor[ -]de[ -][a-z]+|(?:azul|verde|cinza|rosa|marrom|vermelh[oa]|amarel[oa])-[a-z]+|laranja|violeta|magenta|malva|${TINTS}|inca|maia|asteca|indigena|hermafrodita|idiota|bacana|suicida|homicida)\\b`

/** Verbos com a terminação das famílias abaixo: "a estátua explica", "a acólita uiva". */
const ACTS =
    "nada|cheira|peneira|enfada|valida|invalida|liquida|brada|agrada|desagrada|degrada|convida|cuida|descuida|duvida|lapida|apelida|elucida|intimida|engravida|olvida|trucida|consolida|" +
    "monitora|trafica|posa|desposa|repousa|goza|fica|[a-z]*plica|publica|fabrica|critica|pratica|mastica|comunica|abdica|indica|dedica|reivindica|radica|erradica|claudica|estica|desperdica|cobica|" +
    "enfeitica|clica|pica|salpica|quica|prevarica|rubrica|medica|(?!(?:magn|cient|pac|terr|honor|espec|ben|mal|prol)[ie]fica)[a-z]+ifica|pesca|refresca|deriva|motiva|desmotiva|" +
    "cultiva|incentiva|cativa|aviva|reaviva|arquiva|priva|esquiva|uiva|saliva|engana|desengana|emana|abana|irmana|dana|sana|mana|nana|explana|aplana|esgana|empana|" +
    "ajuda|muda|estuda|escuda|gruda|desgruda|sauda|transmuda|[a-z]*(?:base|nome|rode|pass|vagu|folh|bloqu|chatea|penta)ea"

/** No feminino, por família: "sagrada", "esculpida", "élfica", "decorativa", "gigantesca", "romana", "ígnea", "pontuda", "reveladora". */
const FAMILIES = `(?!(?:${ACTS})\\b)(?:[a-z]+(?:[ai]da|osa|ica|iva|esca|ana|nea|rea|uda|eira|[aei]dora|tora|issima)|gemea)`

/** No feminino, uma a uma, porque muitos verbos têm a mesma terminação. */
const WORDS = [
    `grega gringa noruega sueca tcheca austriaca eslovaca polaca turca russa suica sumeria assiria siria fenicia egipcia macedonia barbara mourisca moura judia galega basca hungara bulgara croata servia nordestina bizantina florentina argentina filipina palestina marroquina levantina elfa ana orca pagana`, // origem e povo
    `baixa alta curta curva recurva reta direita esquerda chata oca concava convexa redonda aguda estreita esguia esbelta magra gorda gigante ampla vasta minuscula maiuscula minima maxima infima media dupla tripla multipla longa larga fina grossa pequena pequenina imensa extensa diminuta`, // tamanho e forma
    `solta presa aberta entreaberta coberta descoberta encoberta incerta certa exposta oposta composta disposta posta morta torta inteira completa incompleta repleta obsoleta quieta inquieta concreta discreta indiscreta intacta seca limpa suja imunda gasta exausta rota bruta crespa lisa aspera tosca fosca brusca fresca dura macica frouxa tensa intensa densa suspensa rija fixa bamba manca vesga cega surda calva coxa canhota enferma viva morna acesa extinta corrupta absorta deserta submersa imersa dispersa perversa inversa adversa diversa controversa complexa perplexa desconexa convulsa difusa confusa obtusa reclusa inclusa intrusa vazia cheia nua crua fria macia quebradica umida`, // estado
    `negra branca preta vermelha amarela roxa rubra ruiva loura loira parda alva grisalha castanha cinzenta turva opaca branda aurea cristalina purpurina esmeraldina diamantina adamantina escura clara obscura sombria`, // cor e material
    `antiga velha nova bela linda rara santa sacra pura impura secreta oculta maldita bendita perfeita imperfeita eterna externa interna moderna sinistra estranha falsa unica ultima penultima profana robusta digna indigna benigna maligna magna justa injusta augusta vetusta honesta desonesta modesta funesta nefasta casta mista sincera austera severa mera prospera sobria soberba sabia louca tola boba fraca parca franca rouca esperta correta incorreta exata inexata grata ingrata barata pacata inata beata sensata insensata abstrata timorata remota devota marota absoluta dissoluta resoluta astuta hirsuta culta inculta adulta insepulta avulsa horrenda estupenda tremenda hedionda veneranda profunda fecunda moribunda vagabunda furibunda rotunda`, // qualidade
    `serena terrena amena obscena plena morena obesa ilesa coesa surpresa avessa espessa possessa impressa feminina divina genuina marina submarina repentina assassina felina bovina canina ferina equina leonina caprina viperina serpentina vespertina matutina libertina clandestina elfina paladina cretina`, // em -ena, -esa e -ina
    `nojenta sangrenta sedenta suculenta sonolenta barulhenta violenta lenta turbulenta opulenta corpulenta truculenta pestilenta poeirenta lamacenta bolorenta ferrugenta ciumenta rabugenta fedorenta agourenta virulenta fraudulenta atenta desatenta gosmenta purulenta benta medonha enfadonha bisonha risonha tristonha tacanha tamanha bizarra ignara avara cara escassa`, // em -enta e -onha
    `ilusoria provisoria transitoria aleatoria obrigatoria contraditoria migratoria giratoria simploria notoria irrisoria premonitoria divinatoria imaginaria lendaria legendaria solitaria milenaria centenaria temporaria sanguinaria funeraria originaria ordinaria extraordinaria primaria secundaria planetaria contraria voluntaria involuntaria incendiaria mercenaria visionaria revolucionaria precaria necessaria desnecessaria hereditaria templaria arbitraria`, // em -oria e -aria
    `sadia tardia doentia fugidia bravia vadia arredia obvia previa seria propria impropria ebria regia egregia suprema extrema gemea legitima ilegitima intima anonima otima pessima proxima primeira segunda terceira quarta quinta sexta setima oitava nona decima`, // em -ia e -ima
    `macabra ambigua exigua contigua ingenua perpetua mutua ardua assidua inocua promiscua tremula incredula ridicula frivola benevola malevola translucida nula espanhola autonoma amorfa carnivora herbivora inodora incolora sonora canora bonita infinita finita favorita esquisita erudita inaudita restrita estrita aflita contrita ilicita implicita demoniaca maniaca cardiaca paradisiaca afrodisiaca sozinha pronta tranquila ossea rosea tonta noturna diurna masculina faminta absurda amarga subita gratuita distinta neutra eleita sanitaria alimenticia satisfatoria ficticia paralela maritima paterna materna fraterna monotona tenra grudenta submissa insubmissa envolta mortifera pestifera aurifera milionaria ortodoxa solidaria insegura duradoura romena congenita brava futura femea integra conjunta vindoura`, // outras
]
    .join(" ")
    .replaceAll(" ", "|")

export const TRAIT_A = `(?:${FAMILIES}|${WORDS})\\b`

/** Tanto descrevem como agem: "a estátua limpa" e "a estátua limpa cinzas". */
const EITHER =
    "(?:re|des)?ativa|efetiva|objetiva|limpa|seca|suja|solta|gasta|completa|oculta|fixa|curva|recurva|baixa|larga|dura|dispersa|contraria|interna|externa|integra|estranha|cega|" +
    "intima|profana|violenta|estreita|inteira|perpetua|assassina|prospera|media|atenta|manca|inquieta|exausta|turva|enferma|deserta|domestica|diagnostica|especifica|" +
    "autentica|pacifica|intoxica|secreta|serena|convulsa|tensa|devota|indigna|sabia|previa|regia|amarga|legitima|dosa|enfileira|empoeira|beira|fecunda|marina|tremula|desnuda|frauda|criva"

/** Não descrevem, mesmo com a terminação de um adjetivo: em "a estátua solta poeira", a segunda palavra é o que ela solta. */
const NOUNS =
    `[a-z]+mente|${TINTS}|poeira|madeira|fogueira|bandeira|barreira|caveira|raposa|mariposa|esposa|corrente|serpente|semente|gente|torrente|enchente|barbante|` +
    "espada|escada|estrada|entrada|granada|almofada|camada|rajada|risada|gargalhada|fachada|emboscada|cilada|pancada|geada|lufada|baforada|trovoada|enxurrada|revoada|morada|jornada|balada|" +
    "comida|bebida|ferida|saida|partida|corrida|medida|vida"

/** A mesma palavra seguida do que sofre a ação: "limpa cinzas", "ativa muitas runas". Outro adjetivo ("limpa antiga") ou uma ligação ("limpa de Tobias"), não. */
export const EITHER_ACTS =
    `(?:${EITHER})\\b(?=\\s+(?:de (?:repente|novo|vez|manha|noite|dia|tarde|madrugada)\\b|` +
    `(?!(?:e|ou|mas|que|com|sem|em|n[ao]s?|d[aeo]s?|pel[ao]s?|aos?|para|por|sobre|sob|entre|contra|como|quando|enquanto|onde)\\b)` +
    `(?!(?:muito\\s+)?(?!(?:${NOUNS})\\b)(?:${TRAIT}|(?:[a-z]+(?:[ai]da|osa|esca)|${WORDS})\\b))[a-z]))`
