import { z } from "zod"

/** O que impede encerrar o aplicativo. A página informa só estas categorias: nunca ids, nomes, conteúdo ou endereços. */
export type UpdateHold = "table" | "call" | "recording" | "preparation" | "map" | "sheet" | "journal" | "play-queue" | "uploads" | "editing"
export type UpdateRequest = "install-now" | "install-on-exit" | "download"

/** Uma fase nova faz os sites já publicados recusarem a resposta inteira: o que for novo entra em campo opcional. */
export const UPDATE_PHASES = ["unavailable", "idle", "checking", "current", "available", "download-held", "downloading", "verifying", "ready", "install-held", "scheduled", "installing", "failed"] as const
export type UpdatePhase = (typeof UPDATE_PHASES)[number]

const count = z.number().int().nonnegative()
const version = z.string().min(1).max(40)
const notes = z.string().max(20_000)
export const updateStatusSchema = z.object({
    page: count.nullable(),
    phase: z.enum(UPDATE_PHASES),
    /** Em `installing`: número da saída que ainda espera uma verificação e pode ser cancelada. */
    awaitingCheck: count.nullish(),
    release: z.object({ version, published: z.string().max(40), notes }).nullable(),
    progress: z.object({ received: count, total: count }).nullable(),
    holds: z.array(z.string().max(40)).max(40),
    checkedAt: count.nullable(),
    failure: z.string().max(40).nullable(),
    outcome: z.object({ ending: z.enum(["confirmed", "not-completed"]), version, notes }).nullable(),
    report: z.object({
        checks: count, detected: count, downloadsStarted: count, downloadsCompleted: count, installsRequested: count, installsConfirmed: count, deferrals: count,
        failures: z.record(z.string(), count), checkMs: count.nullable(), downloadMs: count.nullable(), installMs: count.nullable(), lost: count,
    }),
})
export type UpdateStatus = z.infer<typeof updateStatusSchema>

const HOLDS: Record<string, string> = {
    table: "Mesa aberta",
    call: "Chamada em andamento",
    recording: "Gravação da sessão",
    preparation: "Preparação não salva",
    map: "Mapa não salvo",
    sheet: "Ficha sendo salva",
    journal: "Diário não salvo",
    "play-queue": "Ações da partida ainda não enviadas",
    uploads: "Envio de arquivos",
    editing: "Alterações não salvas",
    unknown: "Conferindo o que está aberto",
    navigating: "Página carregando",
    metered: "Rede limitada",
    offline: "Sem internet",
}
export const holdLabel = (hold: string) => HOLDS[hold] ?? "Atividade em andamento"

const FAILURES: Record<string, string> = {
    network: "Não foi possível falar com o servidor de atualizações. Confira a sua internet.",
    timeout: "O servidor de atualizações demorou para responder.",
    unavailable: "As atualizações estão indisponíveis no momento.",
    manifest: "As informações da atualização chegaram inválidas e foram descartadas.",
    signature: "A atualização não passou na conferência de segurança e foi descartada.",
    incompatible: "A atualização encontrada não serve para esta instalação.",
    regression: "A versão encontrada é anterior à instalada.",
    storage: "Não foi possível gravar neste computador. Confira o espaço em disco.",
    installer: "O instalador não abriu. Sua versão atual continua funcionando.",
    unconfirmed: "A última atualização não foi concluída. Sua versão atual continua funcionando.",
}
export const failureLabel = (failure: string) => FAILURES[failure] ?? "Não foi possível atualizar agora."

export const CHANNEL_LABELS: Record<string, string> = { estavel: "Estável", beta: "Beta", teste: "Teste" }
