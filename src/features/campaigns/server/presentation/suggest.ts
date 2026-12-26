import { z } from "zod"
import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { CAMPAIGN_FORMAT_LABELS } from "../../format/constants"
import { playTimeText } from "../../format/view"
import { withoutHiddenBlocks } from "../../journal/blocks"
import { CampaignModel } from "../../models"
import { presentations, type PresentationDoc } from "../../models/presentation"
import { STORY_PART_LABELS, type StoryPart } from "../../plan/story"
import { PRESENTATION_FAILURES, PRESENTATION_LIMITS, type PresentationFailure } from "../../presentation/constants"
import { EMPTY_PRESENTATION } from "../../presentation/schema"
import { plainText } from "../../scene-prep/description"
import { cut } from "../chapters/context"
import { planDocOf } from "../chapters/round"
import { planningOf } from "../defaults"
import { withoutJournalLinks } from "../journal/markdown"
import { isMaster, type Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { countRequest, runEnded, runsCancelled } from "../preparation-telemetry"
import { payStage } from "../structure/ai"
import { StageError } from "../structure/job"
import { DATA_ONLY, fenced, join, JSON_ONLY } from "../structure/prompts"
import { freshPresentation, raced, withCampaign } from "./access"
import { auditPresentation, notifyPresentation } from "./realtime"

/**
 * Sugestão de sinopse e estilo (DND-171), pelo agente "Estruturador de campanhas". Preenche o rascunho que o mestre não mexeu; senão,
 * fica só como sugestão. Nunca publica.
 */

const LEASE = 60_000
const BEAT = 15_000
const ORIGIN = "campaign-presentation"
const STAGE = "presentation"
const OPERATION = "presentation.suggest"
const SIZE = 3000
/** O que pode chegar à IA. Conflito central, desfechos, capítulos, cenas, NPCs e notas ficam fora: entregariam a história. */
const PARTS = ["synopsis", "premise", "context", "tone"] as const satisfies readonly StoryPart[]

const answerSchema = z.object({ synopsis: z.string(), style: z.string().catch("") })
const plain = (text: string) => plainText(withoutJournalLinks(withoutHiddenBlocks(text))).trim()
/** Corta no fim de uma frase, para não publicar um pedaço de outra. */
function fit(text: string, max: number) {
    if (text.length <= max) return text
    const head = text.slice(0, max)
    const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "), head.lastIndexOf(".\n"))
    return (stop > max / 2 ? head.slice(0, stop + 1) : head.slice(0, head.lastIndexOf(" "))).trim()
}

interface Source {
    name: string
    facts: string[]
    texts: { label: string; text: string }[]
}
export async function presentationSource(campaignId: string): Promise<Source> {
    const [campaign, plan] = await Promise.all([CampaignModel.findById(campaignId).select("name description format defaults").lean(), planDocOf(campaignId)])
    const { format, defaults } = planningOf(campaign)
    const { story } = contentOf(plan)
    const duration = playTimeText(defaults)
    const texts = [{ label: "Descrição", text: campaign?.description ?? "" }, ...PARTS.map((part) => ({ label: STORY_PART_LABELS[part], text: story?.[part] ?? "" }))]
    return {
        name: plain(campaign?.name ?? ""),
        facts: [`Formato: ${CAMPAIGN_FORMAT_LABELS[format]}`, ...(duration ? [`Duração: ${duration}`] : []), ...(defaults.level ? [`Nível: ${defaults.level}`] : []), ...(defaults.players ? [`Jogadores: ${defaults.players}`] : [])],
        texts: texts.flatMap(({ label, text }) => (plain(text) ? [{ label, text: cut(plain(text), SIZE) }] : [])),
    }
}

export const presentationInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Escreva a apresentação de uma aventura de RPG de mesa para pessoas que ainda vão decidir se jogam. Elas vão ler este texto antes de entrar.
- synopsis: em português do Brasil, de 2 a 4 parágrafos curtos, até ${PRESENTATION_LIMITS.synopsis} caracteres, texto corrido e sem Markdown. Apresente o ponto de partida, o clima e o que move os personagens, e termine convidando a jogar.
- style: o estilo de jogo em poucas palavras, até ${PRESENTATION_LIMITS.style} caracteres. Exemplo: "Investigação e suspense, com pouco combate".
- Nunca conte reviravoltas, segredos, identidades ocultas, traições, soluções, desfechos nem o que os personagens só descobrem jogando. Se um dado parecer um desses, deixe de fora sem avisar.
- Use só o que está nos dados. Não invente nomes, lugares nem acontecimentos. Não repita duração, nível nem número de jogadores: a tela já mostra.
${JSON_ONLY} Formato:
{"synopsis":"","style":""}`,
    )
export const presentationPrompt = ({ name, facts, texts }: Source) => join(fenced("aventura", [`Nome: ${name}`, ...facts].join("\n")), ...texts.map(({ label, text }) => fenced("texto", `${label}\n${text}`)))

const NO_SOURCE = "Falta de onde partir: escreva a descrição da campanha ou a história no plano, ou escreva a sinopse à mão."
/** Por que a IA não pode sugerir agora. Nulo: pode. */
export async function suggestionBlocked(campaignId: string): Promise<string | null> {
    if (!(await structurerAvailability((await loadCampaignStructurer()).settings)).available) return PRESENTATION_FAILURES.unavailable
    return (await presentationSource(campaignId)).texts.length ? null : NO_SOURCE
}

type Live = { controller: AbortController; done: Promise<void> }
const store = globalThis as typeof globalThis & { __campaignPresentations?: Map<string, Live> }
const live = (store.__campaignPresentations ??= new Map())
/** Espera as gerações deste processo terminarem. */
export const settlePresentations = () => Promise.all([...live.values()].map((row) => row.done))

const running = () => new DomainError(409, "A sugestão está sendo escrita. Espere terminar ou pare antes de pedir outra.", "SUGGESTION_RUNNING")

export async function suggestPresentation(master: Master, operation: string, fresh: boolean) {
    const { campaignId, userId } = master
    const { settings } = await loadCampaignStructurer()
    const blocked = await suggestionBlocked(campaignId)
    const doc = await withCampaign(master, async (_, session) => {
        const known = await presentations().findOne({ _id: campaignId }, { session })
        if (known?.operations?.includes(operation)) return null
        if (known?.job && known.job.until > Date.now()) throw running()
        if (blocked) throw new DomainError(409, blocked, blocked === NO_SOURCE ? "SOURCE_MISSING" : "AI_UNAVAILABLE")
        if (!known) await presentations().insertOne(freshPresentation(campaignId, userId, { ...EMPTY_PRESENTATION, show: { ...EMPTY_PRESENTATION.show } }), { session })
        const { synopsis, style } = known?.draft ?? EMPTY_PRESENTATION
        // Repetir o que falhou fica na mesma rodada, e a resposta que já foi paga nela serve.
        const last = known?.round ?? 1
        return presentations().findOneAndUpdate(
            { _id: campaignId },
            {
                $set: { job: { operation, round: fresh ? last + 1 : last, synopsis, style, until: Date.now() + LEASE }, round: fresh ? last + 1 : last, failure: null, createdBy: userId, updatedAt: Date.now() },
                $push: { operations: { $each: [operation], $slice: -50 } },
            },
            { session, returnDocument: "after" },
        )
    }).catch(raced)
    if (!doc) return
    countRequest(OPERATION)
    const controller = new AbortController()
    const done = run(doc, settings, controller).finally(() => live.delete(operation))
    live.set(operation, { controller, done })
    await auditPresentation(userId, campaignId, { action: "sugerir" })
    await notifyPresentation(campaignId, userId, "owner")
}

const FAILURES: Partial<Record<string, PresentationFailure>> = { unavailable: "unavailable", provider: "provider", timeout: "timeout", length: "answer", invalid: "answer", access: "access" }

async function run(doc: PresentationDoc, settings: CampaignStructurerSettings, controller: AbortController) {
    const { _id: campaignId, createdBy: userId } = doc
    const { operation, round } = doc.job!
    const own = { _id: campaignId, "job.operation": operation }
    // Sem fila e sem retomada: a geração começa e termina neste processo.
    const measure = { metered: { round: operation, at: Date.now() } }
    const owns = async () => (await presentations().updateOne(own, { $set: { "job.until": Date.now() + LEASE } })).matchedCount > 0
    const beat = setInterval(() => void owns().then((kept) => kept || controller.abort()).catch(() => undefined), BEAT)
    try {
        const source = await presentationSource(campaignId)
        const answer = await payStage(
            {
                campaignId,
                ownerId: userId,
                settings,
                signal: controller.signal,
                origin: ORIGIN,
                round: `${STAGE}-${round}`,
                fresh: new Set([STAGE]),
                keyOf: (name, hash) => `${name}:${campaignId}:${round}:${hash}:${operation}`,
                owns,
                sending: async () => {
                    if (!(await presentations().updateOne(own, { $set: { "job.sent": true, "job.until": Date.now() + LEASE } })).matchedCount) throw new Error("stopped")
                },
                settled: async () => undefined,
            },
            STAGE,
            answerSchema,
            { instructions: presentationInstructions(settings.structurer.instructions), prompt: presentationPrompt(source) },
        )
        const suggestion = { synopsis: fit(plain(answer.synopsis), PRESENTATION_LIMITS.synopsis), style: fit(plain(answer.style).replace(/\s+/g, " "), PRESENTATION_LIMITS.style) }
        if (!suggestion.synopsis) throw new StageError("invalid")
        if (await finish(doc, suggestion)) runEnded(OPERATION, measure, "ok")
    } catch (error) {
        if (!controller.signal.aborted) {
            const code = error instanceof DomainError ? "access" : error instanceof StageError ? (FAILURES[error.code] ?? "failed") : "failed"
            logger.warn({ module: ORIGIN, campaignId, code, reason: (error as Error)?.name }, "Apresentação da aventura não sugerida.")
            // Se nem isto gravar, a posse vence e a falha aparece na próxima leitura.
            const saved = await presentations().updateOne(own, { $set: { job: null, failure: code, updatedAt: Date.now() } }).catch(() => undefined)
            if (saved?.matchedCount) runEnded(OPERATION, measure, "error", code)
        }
    } finally {
        clearInterval(beat)
    }
    await notifyPresentation(campaignId, userId, "owner")
}

/** Preenche o que o mestre não mexeu desde o pedido. `false`: a geração já não era esta. */
async function finish({ _id: campaignId, createdBy: userId, job }: PresentationDoc, text: { synopsis: string; style: string }): Promise<boolean> {
    if (!(await isMaster(campaignId, userId, { status: "active" }))) throw new StageError("access", true)
    return withCampaign({ campaignId, userId }, async (_, session) => {
        const now = await presentations().findOne({ _id: campaignId, "job.operation": job!.operation }, { session })
        if (!now) return false
        const { draft, suggestion } = now
        const kept = draft.synopsis === job!.synopsis && draft.style === job!.style
        // O que o mestre escreveu nunca é trocado: a IA só preenche o vazio ou o que ela mesma sugeriu.
        const untouched = kept && ((!draft.synopsis && !draft.style) || (draft.synopsis === suggestion?.synopsis && draft.style === suggestion.style))
        await presentations().updateOne(
            { _id: campaignId },
            {
                $set: { suggestion: { ...text, round: job!.round, at: Date.now() }, job: null, failure: null, updatedAt: Date.now(), ...(untouched ? { "draft.synopsis": text.synopsis, "draft.style": text.style, filled: now.revision } : {}) },
                ...(untouched ? { $inc: { revision: 1 } } : {}),
            },
            { session },
        )
        return true
    })
}

/** Para só a geração que o mestre viu. Se ela já terminou, não há o que parar; a de outra janela segue. */
export async function stopSuggestion({ campaignId, userId }: Master, operation: string) {
    // Quem diz se a chamada saiu é o documento no instante da parada.
    const stopped = await presentations().updateOne({ _id: campaignId, "job.operation": operation }, [{ $set: { failure: { $cond: ["$job.sent", "stopped", null] }, job: null, updatedAt: Date.now() } }])
    if (!stopped.matchedCount) return
    runsCancelled(OPERATION)
    live.get(operation)?.controller.abort()
    await auditPresentation(userId, campaignId, { action: "parar-sugestão" })
    await notifyPresentation(campaignId, userId, "owner")
}

/** Geração cuja posse venceu: o processo caiu. Vira falha, e pedir de novo aproveita a resposta que já tiver chegado. */
export async function expirePresentations(campaignId?: string): Promise<number> {
    const { modifiedCount } = await presentations().updateMany({ ...(campaignId ? { _id: campaignId } : {}), "job.until": { $lte: Date.now() } }, [
        { $set: { failure: { $cond: ["$job.sent", "interrupted", "failed"] }, job: null, updatedAt: Date.now() } },
    ])
    for (let i = 0; i < modifiedCount; i++) runEnded(OPERATION, {}, "error", "interrupted")
    return modifiedCount
}
