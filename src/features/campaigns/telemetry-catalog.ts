import type { TelemetryOperationDef } from "@nandobfer/integracoes/telemetria"

/**
 * Operações medidas em Campanhas (DND-108). Nomes estáveis: o Opex os associa às entregas de origem. Nada digitado, nenhum
 * id e nenhum caminho entram aqui. Início, fim e denominador de cada sinal: `aicontext/modules/telemetry.md`.
 */

/** Espera percebida no navegador. Cada operação reserva 32 séries: só entre aqui o que o servidor não consegue medir. */
export const CAMPAIGN_BROWSER_OPERATIONS = [
    { name: "campaigns.table.open", feature: "campaigns", side: "browser", label: "Abrir a mesa até poder jogar" },
    { name: "campaigns.table.scene", feature: "campaigns", side: "browser", label: "Trocar de cena até poder jogar" },
    { name: "campaigns.table.reconnect", feature: "campaigns", side: "browser", label: "Reconectar a mesa" },
    { name: "campaigns.table.command", feature: "campaigns", side: "browser", label: "Confirmar uma ação na mesa" },
    { name: "campaigns.table.render", feature: "campaigns", side: "browser", label: "Desenhar a mesa" },
    { name: "campaigns.call.join", feature: "campaigns", side: "browser", label: "Entrar na chamada" },
    { name: "campaigns.call.reconnect", feature: "campaigns", side: "browser", label: "Reconectar a chamada" },
] as const satisfies readonly TelemetryOperationDef[]

/** Todo resultado possível. `refused`, `denied` e `conflict` são respostas esperadas; só `error` é falha técnica. */
export const CAMPAIGN_RESULTS = ["ok", "refused", "denied", "conflict", "error", "cancelled"] as const
export type CampaignResult = (typeof CAMPAIGN_RESULTS)[number]

const write = ["ok", "refused", "denied", "conflict", "error"] as const
const work = ["ok", "refused", "error", "cancelled"] as const

/** Resultados publicados por operação: cada par é uma série. O que não está na lista conta como `refused`. */
export const CAMPAIGN_SERVER_OPERATIONS = {
    "invite.accept": ["ok", "refused", "denied", "error"],
    "member.leave": ["ok", "refused", "error"],
    "member.remove": ["ok", "refused", "error"],
    "sheet.link": write,
    "npc.save": write,
    "table.join": ["ok", "refused", "denied", "error"],
    "table.move": write,
    "table.draw": write,
    "table.edit": write,
    "table.history": write,
    "table.explore": write,
    "scene.activate": CAMPAIGN_RESULTS,
    "dice.roll": write,
    "dice.check": write,
    "combat.command": write,
    "call.admit": write,
    "recording.command": write,
    "recording.finish": work,
    "transcript.finish": work,
    "analysis.finish": work,
    "analysis.review": write,
    "journal.publish": write,
    "journal.consult": ["ok", "refused", "denied", "error"],
} as const satisfies Record<string, readonly CampaignResult[]>

export type CampaignOperation = keyof typeof CAMPAIGN_SERVER_OPERATIONS

/** Por que uma sala da mesa foi encerrada. `failure` é a única falha técnica; as demais são ação de alguém ou regra da sala. */
export const CAMPAIGN_ROOM_CLOSES = ["empty", "scene", "administration", "config", "limit", "failure"] as const
export type CampaignRoomClose = (typeof CAMPAIGN_ROOM_CLOSES)[number]

/** Etapas que passam dos 10 minutos aceitos pelo SDK: medidas pelos horários gravados no banco, com faixas próprias (segundos). */
export const CAMPAIGN_STAGES = ["recording", "transcript", "analysis"] as const
export type CampaignStage = (typeof CAMPAIGN_STAGES)[number]
export const CAMPAIGN_STAGE_BUCKETS = [10, 30, 60, 300, 900, 1_800, 3_600, 10_800, 43_200] as const

export const CAMPAIGN_AI_AREAS = ["transcription", "attribution", "analysis", "image", "journal"] as const
/** Origem gravada em `ai_consumption_logs` → área publicada. O que não está aqui não é consumo de sessão. */
export const CAMPAIGN_AI_ORIGINS: Partial<Record<string, (typeof CAMPAIGN_AI_AREAS)[number]>> = {
    "campaign-recording-transcription": "transcription",
    "campaign-recording-attribution": "attribution",
    "campaign-session-analysis": "analysis",
    "campaign-image": "image",
    "opex-agent-campaign": "journal",
}
