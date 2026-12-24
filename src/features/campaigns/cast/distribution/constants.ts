/** Distribuição do elenco nas cenas (DND-157): de onde cada token do roteiro vai para o rascunho de que cena. */

export const DISTRIBUTION_LIMITS = {
    /** Casas conferidas num mapa. Acima disso a grade está pequena demais para distribuir sozinha. */
    cells: 40_000,
    /** Quanto uma casa pedida pela IA pode ser corrigida, em casas. */
    nudge: 2,
    reason: 200,
    /** Tokens gravados numa cena de uma vez. */
    batch: 100,
} as const

export const SITUATIONS = ["placed", "present", "out", "waiting-sheet", "waiting-map", "ambience", "review"] as const
export type Situation = (typeof SITUATIONS)[number]
export const SITUATION_LABELS: Record<Situation, string> = {
    placed: "Entrou",
    present: "Já estava lá",
    out: "Fica fora",
    "waiting-sheet": "Aguarda ficha",
    "waiting-map": "Aguarda mapa",
    ambience: "Só ambientação",
    review: "Precisa de revisão",
}

/** Por que alguém ficou fora, espera ou pede revisão. */
export const REASONS = {
    choice: "Escolha quem é este participante no Elenco.",
    sheet: "A ficha ainda não foi preparada.",
    lost: "A ficha saiu da campanha. Prepare outra no Elenco.",
    map: "Ligue um mapa a esta cena do roteiro.",
    scene: "O roteiro não diz em que cena ele está.",
    ambience: "A cena usa só uma imagem de ambientação.",
    encounter: "Você o deixou fora do encontro.",
    master: "Você o deixou fora desta cena.",
    removed: "Você tirou o token do mapa.",
    cited: "É só citado nesta cena.",
    away: "Está fora do lugar que o mapa mostra.",
    unsure: "A IA não teve certeza. Confira antes de mudar.",
    space: "Não há casa livre em que ele caiba.",
    grid: "A grade do mapa é pequena demais para distribuir sozinha.",
    open: "A cena está aberta na mesa. Use “Distribuir aqui” para gravar no rascunho.",
    playing: "Há uma partida em andamento.",
    played: "Esta cena já aconteceu.",
    conflict: "O token tem alterações conflitantes na preparação da cena.",
} as const
export type Reason = keyof typeof REASONS

/** Avisos que não impedem a distribuição. */
export const NOTES = {
    script: "Presença pelo roteiro: entrou oculto até você conferir.",
    reserved: "Também está no encontro: só aparece para os jogadores quando ele começar.",
    left: "O token que você ajustou ou publicou continua no mapa anterior.",
    moved: "Ele não cabe onde a IA indicou: ficou na casa livre mais próxima.",
    adjusted: "Você ajustou este token: ele não muda sozinho.",
    tight: "A posição marcada no encontro está fora do mapa ou sobre uma parede, um obstáculo ou outro token.",
    unread: "A IA não deu uma resposta que servisse para ele: vale a distribuição sem IA. Calcule de novo para completar.",
} as const
export type Note = keyof typeof NOTES

/** Análise de uma cena pela IA. `sent`: o pedido saiu; se cair depois disso, só o mestre o repete. */
export const ANALYSIS_STATES = ["queued", "sent", "done", "failed"] as const
export type AnalysisState = (typeof ANALYSIS_STATES)[number]
export const ANALYSIS_FAILURES = {
    interrupted: "A análise parou depois do envio. Ela pode ter sido cobrada.",
    stopped: "Você parou antes do envio. Nada foi cobrado.",
    timeout: "A IA demorou demais. A análise pode ter sido cobrada.",
    provider: "O provedor de IA não respondeu. A análise pode ter sido cobrada.",
    invalid: "A resposta da IA não pôde ser usada. A distribuição sem IA continua valendo.",
    changed: "A cena mudou durante a análise, e o resultado não foi usado. Calcule de novo.",
    estimate: "A cena mudou depois da estimativa. Nada foi cobrado: confira o custo e confirme de novo.",
    unavailable: "O agente “Estruturador de campanhas” não está disponível.",
    access: "Você não tem mais acesso a esta campanha.",
    size: "O mapa é grande demais para a IA analisar.",
    internal: "A análise falhou. Tente novamente.",
} as const
export type AnalysisFailure = keyof typeof ANALYSIS_FAILURES
export const isAnalysing = (state: AnalysisState | undefined) => state === "queued" || state === "sent"

/** `later`: chega depois. `cited` e `away` não ganham token. */
export const PRESENCES = ["here", "later", "cited", "away"] as const
export type Presence = (typeof PRESENCES)[number]
export const PRESENCE_LABELS: Record<Presence, string> = { here: "está na cena", later: "chega depois", cited: "é só citado", away: "está fora deste lugar" }
