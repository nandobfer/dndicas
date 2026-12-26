import type { TelemetryOperationDef } from "@nandobfer/integracoes/telemetria"

/**
 * Operações medidas em Campanhas (DND-108). Nomes estáveis: o Opex os associa às entregas de origem. Nada digitado, nenhum
 * id e nenhum caminho entram aqui. Início, fim e denominador de cada sinal: `aicontext/modules/telemetry.md`.
 */

/** Espera percebida no navegador. Cada operação reserva 32 séries, ou 8 com `outcomes: ["ok"]`: só entre aqui o que o servidor não consegue medir. */
export const CAMPAIGN_BROWSER_OPERATIONS = [
    { name: "campaigns.table.open", feature: "campaigns", side: "browser", label: "Abrir a mesa até poder jogar" },
    { name: "campaigns.table.scene", feature: "campaigns", side: "browser", label: "Trocar de cena até poder jogar" },
    { name: "campaigns.table.reconnect", feature: "campaigns", side: "browser", label: "Reconectar a mesa" },
    { name: "campaigns.table.command", feature: "campaigns", side: "browser", label: "Confirmar uma ação na mesa", outcomes: ["ok", "error"] },
    { name: "campaigns.table.render", feature: "campaigns", side: "browser", label: "Desenhar a mesa", outcomes: ["ok"] },
    { name: "campaigns.call.join", feature: "campaigns", side: "browser", label: "Entrar na chamada" },
    { name: "campaigns.call.reconnect", feature: "campaigns", side: "browser", label: "Reconectar a chamada" },
    { name: "campaigns.pregen.claim", feature: "campaigns", side: "browser", label: "Escolher um personagem preparado", outcomes: ["ok", "error"] },
    { name: "campaigns.lobby.update", feature: "campaigns", side: "browser", label: "Mostrar no lobby quem está pronto", outcomes: ["ok"] },
    { name: "campaigns.sheet.fit", feature: "campaigns", side: "browser", label: "Abrir a ficha na mesa", outcomes: ["ok"] },
    { name: "campaigns.sheet.zoom", feature: "campaigns", side: "browser", label: "Usar o zoom manual da ficha", outcomes: ["ok"] },
    { name: "campaigns.encounter.consult", feature: "campaigns", side: "browser", label: "Consultar as saídas do encontro", outcomes: ["ok"] },
] as const satisfies readonly TelemetryOperationDef[]

/** Todo resultado possível. `refused`, `denied` e `conflict` são respostas esperadas; `error` é falha técnica, e `partial`, entrega com parte perdida por ela. */
export const CAMPAIGN_RESULTS = ["ok", "partial", "refused", "denied", "conflict", "error", "cancelled"] as const
export type CampaignResult = (typeof CAMPAIGN_RESULTS)[number]

const write = ["ok", "refused", "denied", "conflict", "error"] as const
/** Comando que só o mestre alcança: a falta de acesso é rara e conta como `refused`. */
const master = ["ok", "refused", "conflict", "error"] as const

/** Resultados publicados por operação: cada par é uma série. O que não está na lista conta como `refused` ou, se nem ele estiver, não conta. */
export const CAMPAIGN_SERVER_OPERATIONS = {
    /** Toda criação, e a edição que traz formato ou o previsto para o jogo: mudar só nome, descrição ou capa não conta (DND-167). */
    "format.save": ["ok", "refused", "error"],
    "invite.accept": ["ok", "refused", "denied", "error"],
    /** "Estou pronto" confirmado (DND-171). Repetir não conta. */
    "lobby.ready": ["ok", "refused", "denied", "error"],
    "member.leave": ["ok", "refused", "error"],
    "member.remove": ["ok", "refused", "error"],
    "sheet.link": write,
    "npc.save": write,
    /** Vaga de personagem preparado devolvida, trocada ou liberada. A escolha conta em `sheet.link`. */
    "pregen.release": write,
    "table.join": ["ok", "refused", "denied", "error"],
    "table.move": write,
    "table.draw": write,
    "table.edit": write,
    "table.history": write,
    "table.explore": write,
    "scene.activate": ["ok", "refused", "denied", "conflict", "error", "cancelled"],
    /** A pergunta antes de um mapa "Só mestre" ir para a mesa. */
    "scene.expose": ["ok", "cancelled"],
    "dice.roll": write,
    "dice.check": write,
    "combat.command": write,
    "call.admit": write,
    "recording.command": write,
    "recording.finish": ["ok", "partial", "error", "cancelled"],
    /** `queue`: entrou na fila sozinha. `start`, `retry` e `reprocess`: comandos do mestre. */
    "transcript.queue": ["ok"],
    "transcript.start": master,
    "transcript.retry": master,
    "transcript.finish": ["ok", "partial", "refused", "error"],
    "analysis.queue": ["ok"],
    "analysis.start": master,
    "analysis.retry": master,
    "analysis.reprocess": master,
    "analysis.finish": ["ok", "partial", "refused", "error"],
    "analysis.review": write,
    "analysis.publish": master,
    /** `save`: só o mestre lê. `publish`: mudou o que algum jogador lê. */
    "journal.save": master,
    "journal.publish": write,
    "journal.consult": ["ok", "refused", "denied", "error"],
    /** Continuar, concluir ou virar campanha (DND-173). Encerrar uma partida não conta aqui. */
    "story.close": write,
    /** Publicar textos do final: um pedido conta um, com quantos textos levar. */
    "story.publish": write,
    /** Uma vez, ao encerrar uma partida que acompanhava o ritmo (DND-172). */
    "pacing.use": ["ok"],
    /** Pedido de tempo ao Agente Opex até o rascunho (DND-176). Reaproveitar um rascunho não conta. */
    "pacing.improvise": ["ok", "refused", "error", "cancelled"],
    /** Mudar o restante da partida com o que já estava preparado (DND-178). Repetir o pedido não conta. */
    "pacing.adapt": ["ok", "conflict", "refused", "error"],
    /** Uma saída preparada foi usada: virou desfecho ou chamou um reforço (DND-177). */
    "encounter.alternative": master,
} as const satisfies Record<string, readonly CampaignResult[]>

export type CampaignOperation = keyof typeof CAMPAIGN_SERVER_OPERATIONS

/** Só contadas: pôr um trabalho na fila não tem espera a medir, e o fim dele está nas etapas longas. */
export const CAMPAIGN_UNTIMED: ReadonlySet<CampaignOperation> = new Set<CampaignOperation>([
    "pregen.release",
    "scene.expose",
    "recording.finish",
    "transcript.queue",
    "transcript.start",
    "transcript.retry",
    "transcript.finish",
    "analysis.queue",
    "analysis.start",
    "analysis.retry",
    "analysis.reprocess",
    "analysis.finish",
    "pacing.use",
])

/** O que o salvamento fez com o formato (DND-167). `kept`: mudou só o previsto para o jogo. */
export const CAMPAIGN_FORMAT_CHANGES = ["created", "changed", "kept"] as const
export type CampaignFormatChange = (typeof CAMPAIGN_FORMAT_CHANGES)[number]

/** Por que alguém deixou de estar pronto (DND-171). O fim da partida não conta: ali a prontidão cumpriu o papel. */
export const CAMPAIGN_READINESS_ENDS = ["player", "character", "left"] as const
export type CampaignReadinessEnd = (typeof CAMPAIGN_READINESS_ENDS)[number]
/** Quem saiu sem nunca ficar pronto chegou a ter personagem? Diz só isso: não há registro de quem compareceu a cada sessão. */
export const CAMPAIGN_LEFT_CHARACTERS = ["none", "had"] as const
export type CampaignLeftCharacter = (typeof CAMPAIGN_LEFT_CHARACTERS)[number]
/** Da entrada até a primeira prontidão, em segundos: de um minuto a duas semanas. */
export const CAMPAIGN_READY_BUCKETS = [60, 300, 900, 3_600, 21_600, 86_400, 604_800, 1_209_600] as const

/** Do fim das sugestões da IA até a primeira publicação delas: de 1 minuto a 30 dias. */
export const CAMPAIGN_STORY_REVIEW_BUCKETS = [60, 600, 3_600, 21_600, 86_400, 604_800, 2_592_000] as const

/** Ritmo da partida (DND-172). A partida acabou antes (`early`) ou depois (`late`) do combinado, em minutos. */
export const CAMPAIGN_PACE_DIRECTIONS = ["early", "late"] as const
export const CAMPAIGN_PACE_BUCKETS = [5, 15, 30, 60, 120] as const
/** Troca de cena, pausa ou ajuste que esperou a conexão voltar. */
export const CAMPAIGN_PACE_RECOVERIES = ["saved", "refused"] as const
export type CampaignPaceRecovery = (typeof CAMPAIGN_PACE_RECOVERIES)[number]
/** O que o mestre fez com uma opção de tempo (DND-176). `stale`: tentou usar um rascunho vencido. As que saem junto com a escolhida não contam. */
export const CAMPAIGN_TIME_PROPOSALS = ["incorporated", "discarded", "stale"] as const
export type CampaignTimeProposal = (typeof CAMPAIGN_TIME_PROPOSALS)[number]
/** O que o mestre decidiu sobre um ajuste do restante da partida, e os tipos de mudança dele (DND-178). A pista só muda de cena num ajuste: a sugestão não a oferece sozinha. `none`: ignorou só o aviso, sem ajustes à vista. */
const ADAPT_CHANGES = ["condense", "skip", "restore", "expand", "extra"] as const
export const CAMPAIGN_ADAPT_DECISIONS = { applied: [...ADAPT_CHANGES, "clue"], ignored: [...ADAPT_CHANGES, "none"], undone: [...ADAPT_CHANGES, "clue"] } as const
export type CampaignAdaptDecision = keyof typeof CAMPAIGN_ADAPT_DECISIONS
export type CampaignAdaptChange = (typeof CAMPAIGN_ADAPT_DECISIONS)[CampaignAdaptDecision][number]

/** A luta durou menos (`shorter`) ou mais (`longer`) do que o meio da faixa estimada no início (DND-177), em minutos. */
export const CAMPAIGN_ENCOUNTER_DIRECTIONS = ["shorter", "longer"] as const
export const CAMPAIGN_ENCOUNTER_BUCKETS = [5, 10, 20, 40, 80] as const

/** `oversize`: HTTP porque o comando não cabe na sala. `fallback`: HTTP porque a sala não respondeu. `http`: os demais. */
export const CAMPAIGN_TRANSPORTS = ["ws", "http", "oversize", "fallback"] as const
export type CampaignTransport = (typeof CAMPAIGN_TRANSPORTS)[number]
/** O motivo que o navegador declara ao usar HTTP. Só estes dois valores são aceitos. */
export const SYNC_REASON_HEADER = "X-Sync-Reason"
export const syncReason = (value: string | null | undefined): CampaignTransport => (value === "oversize" || value === "fallback" ? value : "http")

/** A prova de admissão que a sala entregou. Sem ela, o desfecho de um comando não conta. */
export const SYNC_PROOF_HEADER = "X-Sync-Proof"
export const syncHeaders = (reason: string, proof?: string): Record<string, string> => ({ [SYNC_REASON_HEADER]: reason, ...(proof ? { [SYNC_PROOF_HEADER]: proof } : {}) })

/** Só na consulta de um comando: a sala voltou depois de uma consulta ou um reenvio que nem teve resposta. */
export const SYNC_RECHECK = "recheck"

/**
 * Comando sem resposta da sala. `confirmed`: já tinha valido. `resent`: valeu no reenvio. `discarded`: recusado, na consulta ou no reenvio.
 * `failed`: a consulta ou o reenvio falhou, e a tentativa seguinte ainda pode valer.
 */
export const CAMPAIGN_RECOVERIES = ["confirmed", "resent", "discarded", "failed"] as const
export type CampaignRecovery = (typeof CAMPAIGN_RECOVERIES)[number]

/** Por que uma sala da mesa foi encerrada. `failure` é a única falha técnica; as demais são ação de alguém ou regra da sala. */
export const CAMPAIGN_ROOM_CLOSES = ["empty", "scene", "administration", "config", "limit", "failure"] as const
export type CampaignRoomClose = (typeof CAMPAIGN_ROOM_CLOSES)[number]

/** Etapas que passam dos 10 minutos aceitos pelo SDK: medidas pelos horários gravados no banco, com faixas próprias (segundos). */
export const CAMPAIGN_STAGES = ["recording", "transcript", "analysis"] as const
export type CampaignStage = (typeof CAMPAIGN_STAGES)[number]
export const CAMPAIGN_STAGE_BUCKETS = [10, 30, 60, 300, 900, 1_800, 3_600, 10_800, 43_200] as const

export const CAMPAIGN_AI_AREAS = ["transcription", "attribution", "analysis", "image", "journal", "pacing"] as const
/** Origem gravada em `ai_consumption_logs` → área publicada. O que não está aqui não é consumo de sessão. */
export const CAMPAIGN_AI_ORIGINS: Partial<Record<string, (typeof CAMPAIGN_AI_AREAS)[number]>> = {
    "campaign-recording-transcription": "transcription",
    "campaign-recording-attribution": "attribution",
    "campaign-session-analysis": "analysis",
    "campaign-image": "image",
    "opex-agent-campaign": "journal",
    "opex-agent-campaign-time": "pacing",
}
