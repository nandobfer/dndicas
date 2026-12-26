import type { ImageFailure, PrepareImages } from "../../cast/constants"
import { castMembers, type CastMemberDoc } from "../../models/cast"
import type { ReadyStep } from "../../models/ready"
import { SCRIPT_KEY, type ReadyLevel } from "../../ready/constants"
import { inScenes, wanted } from "../../ready/rules"
import type { SessionPrepDto } from "../../session-prep/dto"
import type { PrepStartInput } from "../../session-prep/schema"
import { planOf } from "../cast/commands"
import type { Master } from "../materials/access"
import { houseRulesOf } from "../plan/house-rules"
import { draftsOf, type ReadyState } from "./sources"

/** O que "Preparar tudo" pediria a cada fila (DND-138). Só escolhe: quem prepara é a fila de cada recurso. */

export const LEVEL_IMAGES: Record<ReadyLevel, PrepareImages> = { narrative: "none", reuse: "existing", full: "generate" }
/** Falhas em que o pedido chegou a sair para o provedor. */
const CHARGEABLE: readonly ImageFailure[] = ["unknown", "provider", "oversize", "storage"]
const step = ({ key, name }: { key: string; name: string }): ReadyStep => ({ key, name, state: "pending", note: "" })
/** Pode ter sido cobrada: só volta a ser pedida quando o mestre toca em "Tentar de novo" neste participante. */
export const uncertain = ({ image }: Pick<CastMemberDoc, "image">) => image.state === "failed" && !!image.failure && CHARGEABLE.includes(image.failure)

export const CHARGED_ART = "A arte do mapa pode ter sido cobrada. Tente de novo neste lugar se quiser gerar outra."

export interface Scope {
    level: ReadyLevel
    scenes: readonly string[] | null
    only?: readonly string[]
    /** Pedido da one-shot (`ReadyRunDoc.coordinated`). */
    coordinated?: boolean
}
export async function selectSteps({ campaignId }: Master, sessionId: string, { items, sources, run }: Pick<ReadyState, "items" | "sources" | "run">, scope: Scope) {
    const images = LEVEL_IMAGES[scope.level]
    const found = wanted(items, scope)
    const byId = new Map(sources.cast.members.map((member) => [`cast:${member.id}`, member]))
    // A ficha pronta ainda pode querer o retrato que o nível pede: quem diz é o próprio elenco.
    const docs = await castMembers().find({ campaignId, sessionId, listed: true, busy: false }).toArray()
    const cast = docs.flatMap((doc) => {
        const item = items.find((row) => row.key === `cast:${doc._id}`)
        if (!item || !inScenes(item, scope.scenes) || (scope.only && !scope.only.includes(item.key)) || !byId.has(item.key)) return []
        return planOf(doc, images) ? [{ ...step(item), ...(uncertain(doc) && !scope.only ? { state: "skipped" as const, note: "A imagem pode ter sido cobrada. Tente de novo neste participante se quiser gerar outra." } : {}) }] : []
    })
    const of = (kind: string) => found.filter((item) => item.kind === kind).map(step)
    // O rascunho de uma rodada anterior só volta a andar se esta inclui a cena e pode gerar. Ligar um mapa já salvo não gera nada.
    const drafts = draftsOf(run)
    const held = (item: { target: string | null }) => {
        const phase = sources.drafts.get(item.target ?? "")?.phase
        return phase && (scope.level === "full" || phase === "saved") ? drafts.get(item.target!) : undefined
    }
    const places = found.filter((item) => item.kind === "place").map((item) => ({ ...step(item), ...held(item), ...(scope.coordinated && sources.drafts.get(item.target ?? "")?.charged ? { state: "skipped" as const, note: CHARGED_ART } : {}) }))
    // À espera do mestre ou em geração: nada a pedir agora, só continuar acompanhando.
    const waiting = items.flatMap((item): ReadyStep[] => {
        const open = item.kind === "place" && !item.canPrepare && !["ready", "adjust"].includes(item.state)
        const draft = open && scope.level === "full" && inScenes(item, scope.scenes) && (!scope.only || scope.only.includes(item.key)) && held(item)
        return draft ? [{ ...step(item), state: "waiting", ...draft }] : []
    })
    return { script: found.some((item) => item.key === SCRIPT_KEY) ? step({ key: SCRIPT_KEY, name: "Roteiro da sessão" }) : null, cast, places, waiting, documents: of("document"), images }
}

/** O pedido do roteiro com o que o mestre já tinha escolhido para esta sessão. */
export async function prepInput(master: Master, prep: SessionPrepDto): Promise<PrepStartInput> {
    const { minutes, pace, freedom, guidance } = prep.config
    return { sessions: [{ id: prep.session.id, revision: prep.run?.revision ?? 0, scopes: null }], minutes, pace, freedom, guidance, houseRules: await houseRulesOf(master.campaignId) }
}
