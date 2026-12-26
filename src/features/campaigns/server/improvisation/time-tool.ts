import { randomUUID } from "node:crypto"
import { z } from "zod"
import { defineTool, OpexToolError, type OpexToolContext } from "@/features/opex-agent/server/tools/define"
import { TIME_TOOL } from "../../improvisation/chat"
import type { ImprovisationContent, ImprovisationPlace, TimePlan } from "../../improvisation/schema"
import { clockLimit, fitOf, fitText, forgotten, needsScene, requestText, sameFact, TIME_ACTION_LABELS, TIME_ACTIONS, TIME_LIMITS as L, TOLD, totalOf, type TimeAction, type TimeBasis, type TimeRequest } from "../../improvisation/time"
import type { ImprovisationDoc } from "../../models/improvisations"
import { CAMPAIGNS_JOURNAL_AGENT_PERMISSION } from "../../journal/constants"
import { PLAN_LIMITS } from "../../plan/constants"
import { timeText } from "../../session-prep/timing"
import type { PlanContent } from "../../plan/types"
import type { Master } from "../materials/access"
import { countCampaign } from "../telemetry"
import { readScript } from "../session-prep/versions"
import { contentFrom, improvisationInput, uuid } from "./agent-schema"
import { basisNow, createTimeOptions } from "./drafts"
import type { Situation } from "./situation"

/**
 * Improvisar dentro do tempo (DND-176). O modelo escreve as opções; quem soma os minutos, compara com o que resta e confere os fatos citados
 * é o servidor. Nada aqui toca no roteiro nem na partida.
 */

const text = (max: number) => z.string().trim().max(max, `Use até ${max} caracteres.`)
export const planInput = {
    transicao: text(L.transition).default("").describe("Como sair do que está acontecendo e entrar nesta opção"),
    passos: z
        .array(
            z.strictObject({
                texto: text(L.stepText).min(1, "Descreva o passo.").describe("O que o mestre conduz, sem decidir pelos personagens"),
                minutos: z.number().int().min(L.step.min).max(L.step.max),
                cena: uuid.optional().describe("Cena do roteiro usada neste passo"),
                epilogo: z.boolean().default(false).describe("`true`: este passo é o epílogo da sessão"),
            }),
        )
        .min(1, "Descreva ao menos um passo.")
        .max(L.steps)
        .describe("Em ordem. O tempo da opção é a soma dos minutos"),
    consequencias: text(L.consequences).default("").describe("O que muda depois, e o gancho que fica em aberto"),
    estimativas: z
        .array(z.strictObject({ cena: uuid, minutos: z.number().int().min(1).max(PLAN_LIMITS.minutes).optional().describe("Omita para manter a duração"), opcional: z.boolean().describe("`true`: a cena fica de fora deste plano") }))
        .max(L.scenes)
        .default([])
        .describe("Cenas que ficam de fora ou passam a durar outro tempo"),
    fatos: z.array(z.string().trim().min(1).max(80)).max(L.facts).default([]).describe("Chaves de `fatos` de get_campaign_play_context de que a opção parte; `relato` é o que o mestre contou"),
}
const planShape = z.strictObject(planInput)
type PlanInput = z.output<typeof planShape>
export const timeUpdateInput = planShape.extend({ situacao: z.string().trim().max(40).describe("O valor de `situacao` de get_campaign_play_context"), minutos: z.number().int().min(L.minutes.min).max(L.minutes.max).optional().describe("Só se o mestre disser outra duração") })

const { titulo, registros, npcs, pistas, encontros, textos } = improvisationInput
const input = z.strictObject({
    acao: z.enum(TIME_ACTIONS).describe("shorten (encurtar a cena), peace (resolver sem luta), clue (recuperar uma pista), climax (ir para o clímax), fill (preencher um tempo), adapt (adaptar o restante) ou end (encerrar a sessão)"),
    minutos: z.number().int().min(L.minutes.min).max(L.minutes.max).nullable().default(null).describe("Duração que o mestre disse. Nulo: vale o que resta no relógio da partida"),
    cena: uuid.optional().describe("Cena do pedido, se ele foi escrito no chat. Omitida: a que está em jogo. Num pedido do Escudo, vale o lugar em que ele foi feito"),
    relato: text(L.told).default("").describe("O que o mestre contou que aconteceu"),
    situacao: z.string().trim().max(40).describe("O valor de `situacao` de get_campaign_play_context"),
    impasse: text(L.impasse).default("").describe("Só se nada couber no tempo: por quê. Mande então a menor saída possível, que pode ser um gancho para a próxima sessão"),
    opcoes: z.array(z.strictObject({ titulo, ...planInput, registros, npcs, pistas, encontros, textos })).min(1, "Mande ao menos uma opção.").max(L.options, `Mande até ${L.options} opções.`),
})
type Input = z.output<typeof input>

const changed = () => new OpexToolError("A partida mudou depois da sua leitura. Leia de novo com get_campaign_play_context e refaça as opções com o que vale agora.")

/** O plano guardado, com os fatos e as cenas conferidos na partida de agora. */
function planOf(plan: PlanInput, now: Situation, { action, told }: { action: TimeAction; told: string }): TimePlan {
    const facts = new Map([...now.facts, ...(told ? [[TOLD, told.slice(0, L.factText)] as const] : [])])
    const unknown = plan.fatos.find((key) => !facts.has(key))
    // O mestre corrigiu ou desfez algo enquanto o modelo escrevia: a opção partiria do que não vale mais.
    if (unknown && [...facts.keys()].some((key) => sameFact(key, unknown))) throw changed()
    if (unknown) throw new OpexToolError(`“${unknown}” não é um fato desta partida. Use as chaves de \`fatos\` de get_campaign_play_context.`)
    if (facts.size && !plan.fatos.length) throw new OpexToolError("Cada opção parte de algo que aconteceu: cite em `fatos` ao menos uma chave de get_campaign_play_context.")
    const scene = (id: string) => {
        const found = now.scenes.find((row) => row.id === id)
        if (!found) throw new OpexToolError("Uma cena citada não está na sessão. Use os ids de get_campaign_play_context.")
        if (now.resolved.has(id)) throw new OpexToolError(`“${found.title}” já foi concluída ou pulada: não a use no plano.`)
        return id
    }
    const scenes = [...new Map(plan.estimativas.map((row) => [row.cena, row])).values()].flatMap(({ cena, minutos, opcional }) => {
        const before = now.estimates.get(scene(cena)) ?? { minutes: null, required: true }
        const next = { minutes: minutos ?? before.minutes, required: !opcional }
        return next.minutes === before.minutes && next.required === before.required ? [] : [{ sceneId: cena, ...next, before }]
    })
    const steps = plan.passos.map((step) => ({ id: randomUUID(), text: step.texto, minutes: step.minutos, sceneId: step.cena ? scene(step.cena) : null, ...(step.epilogo ? { epilogue: true } : {}) }))
    // Pelas escolhas do modelo, e não por `scenes`: uma cena que já era opcional também pode ficar de fora.
    const chosen = plan.estimativas.map((row) => ({ sceneId: row.cena, required: !row.opcional }))
    const rest = forgotten(action, now.reading, { steps, scenes: chosen }).map(({ sceneId, title, minutes }) => ({ id: randomUUID(), text: sceneId ? `“${title.slice(0, 140)}”, com o tempo guardado para ela.` : `${title}, com o tempo guardado para ele.`, minutes, sceneId, ...(sceneId ? {} : { epilogue: true }) }))
    if (steps.length + rest.length > L.steps) throw new OpexToolError(`Use menos passos: o tempo guardado (${rest.map((row) => row.text).join(" ")}) também conta.`)
    return { transition: plan.transicao, steps: [...steps, ...rest], consequences: plan.consequencias, scenes, facts: [...new Set(plan.fatos)].map((key) => ({ key, text: facts.get(key)! })) }
}

/** Um rascunho refeito a pedido do mestre: a conta recomeça com a partida de agora. */
export function rebuiltTime(doc: ImprovisationDoc, { situacao, minutos, ...plan }: z.output<typeof timeUpdateInput>, now: Situation, left: number | null): { plan: TimePlan; time: TimeBasis } {
    if (situacao !== now.token) throw changed()
    const before = doc.time!
    const asked = minutos ?? (before.asked === null ? null : left)
    const built = planOf(plan, now, { action: before.action, told: before.told })
    return { plan: built, time: { ...before, ...basisNow(now), asked, limit: asked ?? clockLimit(before.action, now.reading, doc.place?.sceneId ?? null) } }
}

/** O pedido do menu vence o que o modelo escrever; digitado no chat, vale a leitura dele. Na confirmação, o pedido volta com a ação guardada. */
const asked = (row: Input, context: OpexToolContext) => {
    const request = context.time?.request
    return request ? { action: request.action, minutes: request.minutes, told: request.told, requestId: request.requestId, replaces: request.replaces ?? null, place: request.place } : { action: row.acao, minutes: row.minutos, told: row.relato, requestId: randomUUID(), replaces: null, place: undefined }
}

interface Reader {
    masterOf: (context: OpexToolContext, write?: boolean) => Promise<Master>
    /** `asked`: o lugar do pedido do Escudo, conferido no plano; nulo, fora dele. Ausente, vale a cena que o modelo disse. */
    locate: (master: Master, sceneId: string | undefined, asked: ImprovisationPlace | null | undefined) => Promise<{ content: PlanContent; place: ImprovisationPlace | null }>
}
export const timeTool = ({ masterOf, locate }: Reader) =>
    defineTool<Input>({
        group: "campaign-prep",
        minRole: "user",
        permission: CAMPAIGNS_JOURNAL_AGENT_PERMISSION,
        risk: "write",
        name: TIME_TOOL,
        label: "Preparar opções de tempo",
        description:
            "Guarda de uma a três opções para um pedido de tempo (encurtar, resolver sem luta, recuperar uma pista, ir para o clímax, preencher um tempo, adaptar o restante ou encerrar a sessão) como rascunhos privados do mestre, num cartão só. Leia antes get_campaign_play_context: os `fatos`, o `tempo` e a `situacao` vêm dele. O servidor soma os minutos e recusa se nada couber sem `impasse`. Não muda o roteiro nem a partida.",
        input,
        async describeAction(row, context) {
            return { summary: `Guardar ${row.opcoes.length === 1 ? "uma opção" : `${row.opcoes.length} opções`} para “${TIME_ACTION_LABELS[asked(row, context).action]}”, em rascunho.`, input: row }
        },
        async execute(row, context) {
            if (context.time?.outcome === "none") context.time.outcome = "tried"
            const master = await masterOf(context, true)
            const { action, minutes, told, requestId, replaces, place: from } = asked(row, context)
            const { content, place } = await locate(master, row.cena, from)
            if (needsScene(action) && !place?.sceneId) throw new OpexToolError("Este pedido é sobre uma cena. Informe `cena`, com um id de get_campaign_play_context.")
            const swaps = row.opcoes.some((option) => [...option.textos, ...option.npcs, ...option.pistas, ...option.encontros].some((item) => item.substitui))
            const blocks = new Map((swaps && place ? (await readScript(master.campaignId, place.sessionId, content)).blocks : []).map((block) => [block.id, block]))
            const { docs, created } = await createTimeOptions(master, {
                requestId,
                replaces,
                place,
                build: (now) => {
                    if (row.situacao !== now.token) throw changed()
                    const limit = minutes ?? clockLimit(action, now.reading, place?.sceneId ?? null)
                    const options = row.opcoes.map(({ titulo, transicao, passos, consequencias, estimativas, fatos, ...rest }): ImprovisationContent => ({
                        ...contentFrom({ titulo, ...rest }, { before: null, blocks, difficulty: null }),
                        time: planOf({ transicao, passos, consequencias, estimativas, fatos }, now, { action, told }),
                    }))
                    const fits = limit === null || options.some((option) => totalOf(option.time!.steps) <= limit)
                    if (!fits && !row.impasse) throw new OpexToolError(`Nenhuma opção cabe em ${timeText(limit)}: elas somam ${options.map((option) => timeText(totalOf(option.time!.steps))).join(", ")}, já com o tempo guardado para cenas e epílogo que elas não citam nem deixam de fora. Encurte ou, se for impossível, diga o motivo em \`impasse\` e mande a menor saída.`)
                    return options.map((option, at) => ({ content: option, time: { requestId, option: at, action, asked: minutes, told, limit, impasse: fits ? "" : row.impasse, ...basisNow(now) } }))
                },
            })
            if (created) countCampaign("pacing.improvise", "ok", context.time ? (Date.now() - context.time.startedAt) / 1000 : undefined)
            if (context.time) context.time.outcome = "done"
            return timeResult(docs, created)
        },
    })

/** `improvisacaoId`, `campanhaId` e `pedidoId` vêm primeiro: o cartão do chat é montado a partir deles. */
function timeResult(docs: readonly ImprovisationDoc[], created: boolean) {
    const [first] = docs
    const { action, limit, impasse, requestId } = first!.time!
    return {
        improvisacaoId: first!._id,
        campanhaId: first!.campaignId,
        pedidoId: requestId,
        acao: TIME_ACTION_LABELS[action],
        limite: limit === null ? "sem tempo combinado" : timeText(limit),
        ...(impasse ? { impasse } : {}),
        opcoes: docs.map((doc) => {
            const total = totalOf(doc.content.time!.steps)
            return { improvisacaoId: doc._id, revisao: doc.revision, titulo: doc.content.title, soma: timeText(total), tempo: fitText(fitOf(total, doc.time!.limit)) }
        }),
        aviso: created ? "Rascunhos privados do mestre: nada entrou na campanha. O cartão já mostra as opções; não as repita." : "Este pedido já tinha rascunhos guardados: são estes. Nada foi criado de novo.",
    }
}

/** O pedido do menu, para o modelo não depender de como a mensagem foi escrita. */
export function requestNote(request: TimeRequest) {
    const { action, minutes, place } = request
    const where = !place ? "" : ` Lugar do pedido: sessao ${place.sessionId}, ${place.sceneId ? `cena ${place.sceneId}` : "sem cena, sobre a sessão inteira"}; as opções ficam guardadas nele.`
    return `Pedido de tempo do Escudo: ${action} (${TIME_ACTION_LABELS[action]}), ${minutes === null ? "com o tempo que resta na partida" : `com ${minutes} minutos`}.${where} ${requestText({ ...request, told: "" })} Atenda com ${TIME_TOOL}.`
}
