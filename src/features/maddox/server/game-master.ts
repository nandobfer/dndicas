/**
 * O mestre da mesa. Desde o Maddox 4 é o narrador com IA (`./narrator`): narra o turno do mestre e responde
 * perguntas, transmitindo o texto ao vivo pelo `sink` e gravando o estado da campanha pelas ferramentas.
 */

export interface MaddoxMasterDeclaration {
    characterName: string
    kind: "declaration" | "pass"
    content: string
    skipped: boolean
    /** JEV "Pedir teste" (Maddox 5): a ação provavelmente exige teste. */
    checkHint?: boolean
}

/** Recebe a geração ao vivo: texto (já sem marcação crua do catálogo) e o uso de ferramentas. */
export interface MaddoxMasterSink {
    delta(text: string): void
    tool(running: boolean): void
    /** Troca o texto ao vivo inteiro (DND-52: a reescrita depois das ferramentas substitui a primeira versão). */
    replace?(text: string): void
}

export interface MaddoxNarrationContext {
    campaignId: string
    /** Job da fila da campanha (o token de turno do MCP só vale enquanto ele roda). */
    jobId: string
    turnNumber: number
    /** Declarações do turno dos jogadores que acabou de fechar (vazio na abertura). */
    declarations: MaddoxMasterDeclaration[]
    /** Rodada de testes (Maddox 5): 0 = narração das declarações; acima, continuação com o resultado dos testes da rodada anterior. */
    round?: number
    /** JEV "Início ou fim de combate" (Maddox 6): as declarações provavelmente começam (`start`) ou encerram (`end`) um combate. */
    combatHint?: "start" | "end" | null
    /** Abortado quando a geração passa do teto de duração (`MADDOX_MASTER_GENERATION_TIMEOUT_MS`). */
    signal?: AbortSignal
}

export interface MaddoxAnswerContext {
    campaignId: string
    jobId: string
    turnNumber: number
    questionId: string
    characterName: string
    question: string
    /** DND-59: o "pedido" é um lembrete (Injetar Lembrança) corrigido na hora; `questionId` é o id do lembrete. */
    reminderId?: string | null
    /** DND-74: o pedido veio do "Conversar com o Mestre" (pergunta, lembrete ou correção; o balão é opcional). */
    talk?: boolean
    signal?: AbortSignal
}

/** DND-58: um pedido de troca depois do descanso. */
export interface MaddoxRestExchangeContext {
    campaignId: string
    jobId: string
    turnNumber: number
    /** Mensagem do pedido (`kind: "rest-request"`); a resposta liga a ela. */
    requestId: string
    characterId: string
    characterName: string
    restType: "short" | "long"
    request: string
    /** Quem pediu (o jogador ou o dono, pelo Personagem Opex): vai na auditoria. */
    requesterUserId: string
    /** Pedidos e respostas anteriores desta troca (do mais antigo ao atual, sem o pedido atual). */
    thread: { role: "player" | "maddox"; characterName: string | null; content: string; id: string }[]
    signal?: AbortSignal
}

export interface MaddoxMaster {
    /** DND-28: `harness` = a IA do terminal do dono narra (sem o teto de duração do servidor: vale o prazo da reversão). */
    engine?: "server" | "harness"
    /** Narração do turno do mestre (Markdown, com as menções do catálogo resolvidas). Lança em caso de falha. */
    narrate(context: MaddoxNarrationContext, sink: MaddoxMasterSink): Promise<string>
    /** Resposta a uma pergunta feita no turno dos jogadores; não muda o turno. Lança em caso de falha. */
    answer(context: MaddoxAnswerContext, sink: MaddoxMasterSink): Promise<string>
    /** DND-58: avalia e aplica as trocas pedidas depois de um descanso (catálogo + ficha). Lança em caso de falha. */
    restExchange(context: MaddoxRestExchangeContext, sink: MaddoxMasterSink): Promise<string>
}

/**
 * O mestre do job que começa agora (DND-28): pelo motor da campanha. `masterEngine: "harness"` = a IA do terminal do dono
 * (a geração vira tarefa do MCP das campanhas); senão, o Maddox do servidor. Sem campanha, o do servidor.
 */
export async function getMaddoxMaster(campaignId?: string | null): Promise<MaddoxMaster> {
    const { aiMaddoxMaster, harnessMaddoxMaster } = await import("./narrator")
    if (!campaignId) return aiMaddoxMaster
    const { MaddoxCampaignModel } = await import("../models")
    const campaign = await MaddoxCampaignModel.findById(campaignId).select("masterEngine").lean<{ masterEngine?: string | null }>()
    return campaign?.masterEngine === "harness" ? harnessMaddoxMaster : aiMaddoxMaster
}
