import { streamAi } from "@/lib/ai/stream"
import { loggerFor } from "@/lib/logger"
import { OPEX_DEFAULT_TITLE, OPEX_SUMMARY_MAX, OPEX_TITLE_CONSUMPTION_ORIGIN, OPEX_TITLE_MAX } from "../constants"
import { summaryFromOtherCampaign } from "../history"
import { parseTitleOutput, fallbackTitle } from "../title"
import type { OpexAgentSettings } from "../schemas"
import { OpexSession, type IOpexJournalRefs, type IOpexSession } from "@/lib/db/models/Opex"
import { publishSessionUpdated } from "./sessions"

const log = loggerFor({ module: "opex-agent", feature: "title" })

export interface TitleTurn {
    userText: string
    assistantText: string
    tools: string[]
    /** Campanha do turno (DND-144); `null` = fora de campanha. */
    campaignId?: string | null
    /** Diário da campanha (DND-102): fontes de que o turno depende; gravadas com o título e o resumo gerados dele. */
    journalRefs?: IOpexJournalRefs
}

function buildPrompt(current: { title: string; summary: string; titleSource: string }, turn: TitleTurn): string {
    // O título manual não muda nem tem origem conhecida: o texto dele não vai ao modelo (DND-144).
    const title = current.titleSource === "manual" ? "(definido pelo usuário; não será alterado)" : current.title === OPEX_DEFAULT_TITLE ? "(nenhum)" : current.title
    return [
        `Título atual: ${title}`,
        `Resumo atual: ${current.summary || "(nenhum)"}`,
        "",
        "Último turno:",
        `Usuário: ${turn.userText.slice(0, 4000)}`,
        turn.tools.length ? `Ferramentas usadas pelo assistente: ${[...new Set(turn.tools)].join(", ")}` : "",
        `Assistente: ${turn.assistantText.slice(0, 6000) || "(sem texto)"}`,
    ]
        .filter((line) => line !== "")
        .join("\n")
}

/**
 * Subagente de título e resumo: roda depois de cada turno com o provedor próprio (ou o do agente
 * principal). Falha nunca afeta o turno; no primeiro turno, sem resposta válida, o título vira o
 * começo da mensagem do usuário.
 */
/** `endUser` (DND-80): o mesmo usuário final do turno (usuário logado ou `anon:<id>`). */
export async function refreshSessionTitle(sessionId: string, settings: OpexAgentSettings, turn: TitleTurn, endUser: string | null): Promise<void> {
    const session = await OpexSession.findById(sessionId).lean()
    if (!session) return
    // Título e resumo formados em outra campanha (ou sem origem conhecida) não entram no prompt (DND-144): os novos partem deste turno.
    const campaignId = turn.campaignId ?? null
    const foreign = summaryFromOtherCampaign(session, campaignId)
    const model = settings.title.provider && settings.title.model ? settings.title : settings.main
    let text = ""
    let error: string | null = null
    if (model.provider && model.model) {
        for await (const event of streamAi({
            provider: model.provider,
            model: model.model,
            variant: model.variant,
            instructions: settings.titleInstructions,
            prompt: buildPrompt(foreign ? { title: OPEX_DEFAULT_TITLE, summary: "", titleSource: "auto" } : session, turn),
            consumption: { origin: OPEX_TITLE_CONSUMPTION_ORIGIN, subject: sessionId },
            endUser,
        })) {
            if (event.type === "delta") text += event.text
            if (event.type === "error") error = event.message
        }
    }
    const parsed = error ? null : parseTitleOutput(text)
    if (!parsed) {
        if (error || text) log.info({ sessionId, err: error ?? "resposta inválida" }, "[opex] título/resumo não gerado")
        if (session.title !== OPEX_DEFAULT_TITLE || session.titleSource === "manual") return
        // O começo da mensagem carrega a mesma origem do título gerado (DND-144).
        await OpexSession.updateOne({ _id: session._id }, { $set: { title: fallbackTitle(turn.userText), summaryCampaigns: campaignId ? [campaignId] : [], journalRefs: turn.journalRefs ?? null } })
        await publishSessionUpdated(sessionId)
        return
    }
    const $set: Partial<IOpexSession> = { summary: parsed.summary.slice(0, OPEX_SUMMARY_MAX) }
    if (session.titleSource !== "manual") $set.title = parsed.title.slice(0, OPEX_TITLE_MAX)
    $set.summaryCampaigns = campaignId ? [campaignId] : []
    if (foreign) $set.journalRefs = turn.journalRefs ?? null
    else if (turn.journalRefs) {
        // O título e o resumo atuais entram no prompt: as fontes deles seguem valendo.
        const merge = (key: keyof IOpexJournalRefs) => [...new Set([...(session.journalRefs?.[key] ?? []), ...(turn.journalRefs![key] ?? [])])]
        $set.journalRefs = { campaigns: merge("campaigns"), entries: merge("entries"), notes: merge("notes"), recordings: merge("recordings"), analyses: merge("analyses"), blocks: merge("blocks"), knowledge: merge("knowledge"), moments: merge("moments") }
    }
    await OpexSession.updateOne({ _id: session._id }, { $set })
    await publishSessionUpdated(sessionId)
}
