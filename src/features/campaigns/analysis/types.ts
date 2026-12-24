import type { PlayWhen } from "../play/when"
import type { CampaignRatio } from "@/lib/ai/providers"
import type { JournalEntryKind, JournalEntryStatus, JournalVisibilityMode } from "../journal/constants"
import type { RelationType } from "../journal/relations"
import type { SingleField } from "./contribution"
import type { PlanReviewContent } from "./plan-review"
import type { WikiContent, WikiDetails } from "./wiki"
import type { EvidenceOrigin } from "./origins"
import type { AnalysisAlert, AnalysisFailure, AnalysisStatus, ItemStatus, Nature } from "./constants"

/** Contratos da análise entre API e tela (DND-103). O que é só do mestre é opcional e nunca chega ao jogador. */
/**
 * Sem `link` nem `lineId` quando a gravação não está compartilhada com quem lê: fica só o instante. `from`, `speaker` e `text` (de
 * onde veio, quem falou e o trecho) só vão para o mestre (DND-132).
 */
export type AnalysisEvidence = { at: number; lineId?: string | null; link?: string; from?: EvidenceOrigin; speaker?: string; text?: string }
export type AnalysisContent = {
    title?: string
    text?: string
    about?: string
    reason?: string
    /** Feito objetivo: chave, critério e valor (ms no tempo de fala). */
    key?: string
    criterion?: string
    value?: number
    members?: { id: string; name: string }[]
}
export type AnalysisItem = {
    id: string
    group: "recap" | "analysis" | "feat" | "highlight" | "wiki" | "plan" | "state" | "outside"
    section: string
    nature?: Nature
    content: AnalysisContent
    evidence: AnalysisEvidence[]
    /** Só nos destaques com ilustração pronta. */
    image?: { assetId: string }
    /** Pedido de ilustração em vigor. Só para o mestre. */
    scene?: { description: string; references: string[]; ratio: CampaignRatio; model?: string }
    /** Proposta para o diário. Só para o mestre. */
    proposal?: WikiProposal
    /** O que a sessão fez com um item do roteiro. `suggestions`: entradas desta revisão que contam o mesmo. Só para o mestre. */
    plan?: Pick<PlanReviewContent, "nodeId" | "kind" | "outcome" | "marked"> & { suggestions: { entryId: string; title: string }[]; entryId: string | null }
    /** Campo da situação atual: o que o grupo lê hoje. `late`: uma sessão posterior já o mudou. Só para o mestre. */
    state?: { current: string; draft: string; late: boolean }
    /** Fora da história: a proposta criada por "Isto aconteceu". */
    became?: string
    /** Só para o mestre. `written`: já entrou na campanha (diário, roteiro ou situação), e recusar passa a ser retirar. */
    review?: { written?: boolean; status: ItemStatus; revision: number; alerts: AnalysisAlert[]; visibility: { mode: JournalVisibilityMode; memberIds: string[] }; machine: AnalysisContent | null }
}
/** Aprovação em conjunto: o que entrou e o que ficou, com o motivo. */
export type BatchResult = { applied: string[]; left: { id: string; reason: string }[] }
/** Proposta diante do diário de agora: `current` é a entrada como está, e `options`, os registros possíveis. */
export type WikiProposal = Omit<WikiContent, "relations" | "options" | "base"> & {
    /** `known`: já existe uma entrada com esse nome para receber a relação. */
    relations: { name: string; label: string; type?: RelationType | null; known: boolean }[]
    options: { id: string; title: string; kind: JournalEntryKind; entry: boolean }[]
    current: { entryId: string; revision: number; kind: JournalEntryKind; title: string; body: string; status: JournalEntryStatus | null; details: WikiDetails | null; pending: boolean; visibility: JournalVisibilityMode } | null
    /** `intact`: o trecho aprovado continua no diário como entrou, uma vez só. `unknown`: não dá para saber se ele veio da aprovação. `next`: o texto da entrada depois da correção. */
    applied: { entryId: string; intact: boolean; unknown?: true; created: boolean; next?: string } | null
    /** Nomes citados que ainda não têm entrada: a ligação entra quando a proposta deles for aprovada. */
    waiting: string[]
    /** Campos que uma sessão posterior já mudou: esta não os troca. */
    locked: SingleField[]
}
/** Visão da campanha: só o publicado e visível a quem lê. `drafts` só para o mestre. */
export type SessionsOverview = {
    owner: boolean
    /** `when`: a data é incerta. O jogador não recebe o texto da fonte. */
    sessions: { recordingId: string; startedAt: number; when?: PlayWhen; version: number; publishedAt: number; title: string; summary: string }[]
    feats: { member: { id: string; name: string }; feats: { recordingId: string; title: string; objective: boolean }[] }[]
    hooks: { recordingId: string; section: "hook" | "mystery" | "quest"; text: string }[]
    drafts?: { recordingId: string; startedAt: number; when?: PlayWhen; /** Título da partida, que vem do plano. */ title: string; status: AnalysisStatus; pending: number }[]
}
/** Imagem que pode orientar uma ilustração: retrato de personagem ou NPC, ou anexo de um Local. */
export type SceneReference = { id: string; name: string; kind: "character" | "npc" | "location" }
export type AnalysisStage = {
    key: string
    state: "pending" | "done" | "failed"
    /** Ainda vai tentar sozinha. */
    retrying: boolean
    attempts: number
    code?: AnalysisFailure
    model?: string
    usage?: { input: number; output: number; cost: number | null }
}
export type ItemCount = Partial<Record<AnalysisItem["group"], number>>
/** Versão publicada: quantos itens de cada tipo foram para os jogadores e, na que está no ar, quantos algum deles ainda vê. */
export type AnalysisVersion = { version: number; publishedAt: number; title: string; live: boolean; items: ItemCount; seen?: ItemCount }
export type SessionAnalysis = {
    recordingId: string
    startedAt: number
    when?: PlayWhen
    owner: boolean
    /** `none` = nunca iniciada; o jogador só recebe `published` ou `none`. */
    status: AnalysisStatus | "none" | "published"
    published: number
    items: AnalysisItem[]
    message?: string
    /** Só para o mestre. */
    revision?: number
    stale?: boolean
    incomplete?: boolean
    stages?: AnalysisStage[]
    /** Da mais recente à mais antiga. */
    versions?: AnalysisVersion[]
    agent?: { available: boolean; reason: string | null }
    /** A partida que a análise descreve (DND-132); `null`: gravação solta. */
    play?: { id: string; title: string; chapter: string; planned: boolean; open: boolean; endedAt: number | null; /** Reconstruída do histórico: só é analisada quando o mestre pede (DND-145). */ offered?: true } | null
    recordings?: { id: string; startedAt: number; endedAt: number }[]
    /** Revisão da situação atual, para aprovar os campos dela. */
    stateRevision?: number
    /** Análises que outras gravações desta partida já tinham antes do vínculo. */
    others?: { recordingId: string; startedAt: number }[]
}
