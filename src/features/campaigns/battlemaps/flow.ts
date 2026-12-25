import { DEFAULT_ENVIRONMENT, ENVIRONMENT_LABELS, sameEnvironment } from "./environment"
import { isFree } from "./plan-v2"
import { stageMinutes } from "./stages"
import { analyzed, approvalOf, isApproved, type Approval, type Availability, type Draft, type Stage, type UnavailableReason } from "./schema"

/**
 * Estado derivado do fluxo de Battlemaps (DND-115): etapas, uma ação principal por estado, ações secundárias e
 * destrutivas separadas e avisos. Função pura: a janela só renderiza o que ela devolve.
 */
export type StepId = "request" | "plan" | "art" | "detect" | "review" | "finish"
export type StepState = "done" | "current" | "running" | "upcoming"
export type Step = { id: StepId; label: string; state: StepState }
export type ActionId = "plan" | "approve-plan" | "image" | "approve" | "review" | "detect" | "save" | "apply" | "discard" | "restore" | "resume"
/** `stage`: etapa de IA usada; quando a ação está indisponível por ela, a tela oferece o caminho da configuração. */
export type Action = { id: ActionId; label: string; disabled?: string; charge?: boolean; stage?: "plan" | "image" | "vision" }
export type Notice = { id: string; tone: "info" | "warning" | "error"; text: string; link?: boolean }
export type Flow = {
    steps: Step[]
    primary?: Action
    secondary: Action[]
    destructive: Action[]
    notices: Notice[]
    approval?: Approval
    status: "processing" | "saved" | "approved" | "draft"
    running?: Stage
    /** Etapa em que o fluxo está agora, aberta por padrão. */
    current: StepId
    pending: number
}

export const STEP_LABELS: Record<StepId, string> = {
    request: "Solicitar",
    plan: "Planta",
    art: "Arte",
    detect: "Detecção",
    review: "Revisão",
    finish: "Salvar e aplicar",
}
const LABELS: Record<ActionId, string> = {
    plan: "Solicitar planta",
    "approve-plan": "Aprovar planta",
    image: "Gerar arte",
    approve: "Aprovar revisão",
    review: "Conferir com IA",
    detect: "Detectar paredes e portas",
    save: "Salvar mapa",
    apply: "Aplicar à cena",
    discard: "Descartar candidata",
    restore: "Restaurar mapa salvo",
    resume: "Voltar à etapa atual",
}
export const RUNNING_LABELS: Record<Stage, string> = {
    plan: "Gerando a planta…",
    image: "Gerando a arte…",
    detect: "Detectando paredes e portas…",
    review: "Conferindo a arte com IA…",
}

type Turn = Pick<Draft, "repairing" | "verifying">
/** A correção autorizada é parte da planta, com rótulo próprio (DND-158). */
export const runningLabel = (stage: Stage, { repairing, verifying }: Turn = {}) => (verifying ? "Conferindo a arte guardada…" : repairing && stage === "plan" ? "Corrigindo planta…" : RUNNING_LABELS[stage])
export const runningHint = (stage: Stage, { verifying }: Turn = {}) =>
    verifying
        ? "O armazenamento não respondeu depois de uma interrupção. Só a conferência do arquivo se repete, por até 30 minutos, sem gerar outra arte."
        : `Pode levar até ${stageMinutes(stage)} minutos. Você pode fechar a janela e retomar depois.`

/** Motivo seguro e acionável de uma etapa indisponível. */
export function unavailableMessage(stage: "plan" | "image" | "vision", reason?: UnavailableReason) {
    const name = stage === "plan" ? "Planta por IA" : stage === "image" ? "Geração da arte" : "Conferência por IA"
    if (stage === "vision" && reason === "disabled") return "Conferência por IA desativada. Você pode aprovar o mapa manualmente."
    if (stage === "image")
        return reason === "references"
            ? "O Gerador de imagens atual não aceita imagens de referência. Escolha um modelo com referências."
            : "Gerador de imagens indisponível no momento."
    const suffix = stage === "vision" ? " Você pode aprovar o mapa manualmente." : ""
    if (reason === "disabled") return `${name} desativada.${suffix}`
    if (reason === "model") return `${name} sem modelo configurado.${suffix}`
    return `${name} indisponível: o provedor não respondeu.${suffix}`
}
/** Onde configurar a etapa (para quem tem acesso). */
export const settingsTab = (stage: "plan" | "image" | "vision") =>
    stage === "image" ? "/integracoes/ia?aba=gerador-imagens" : "/integracoes/ia?aba=battlemaps"

const action = (id: ActionId, extra: Partial<Action> = {}): Action => ({ id, label: LABELS[id], ...extra })

export function battlemapFlow(d: Draft, availability: Availability | undefined, dirty: boolean): Flow {
    const c = d.current,
        same = JSON.stringify(c) === JSON.stringify(d.accepted),
        running = d.job ? (d.running ?? (d.upload ? "detect" : !c.plan ? "plan" : !c.asset ? "image" : "review")) : undefined,
        approved = same && isApproved(c),
        pending = c.issues.filter((i) => !c.resolved.includes(i.key)).length,
        planApproved = !!c.plan && !!d.accepted?.plan && (!!c.asset || same)
    // Planta feita para outro ambiente: repita-a antes de gerar arte. Um mapa já aprovado continua valendo.
    const moved = !d.upload && !!c.plan && !sameEnvironment(c.plan.environment, d.settings.environment),
        reworded = !d.upload && !!c.plan && !!d.planned && (d.planned.description !== d.settings.description || d.planned.style !== d.settings.style)
    const again = "Repita a planta para o novo ambiente antes de gerar a arte."
    const charge = (stage: "plan" | "image" | "vision") =>
        !availability ? "Consultando disponibilidade…" : availability[stage].available ? undefined : unavailableMessage(stage, availability[stage].reason)
    const state = (done: boolean, current: boolean, stage?: Stage): StepState =>
        running && stage && running === stage ? "running" : done ? "done" : current ? "current" : "upcoming"
    const finished = !!d.saved && !!d.scene
    const steps: Step[] = d.upload
        ? [
              { id: "detect", label: STEP_LABELS.detect, state: state(analyzed(c), !analyzed(c) && !approved, "detect") },
              { id: "review", label: STEP_LABELS.review, state: state(approved, !approved, "review") },
              { id: "finish", label: STEP_LABELS.finish, state: state(finished, approved) },
          ]
        : [
              { id: "request", label: STEP_LABELS.request, state: state(!!c.plan || running === "plan", !c.plan) },
              { id: "plan", label: STEP_LABELS.plan, state: state(planApproved, !!c.plan && !planApproved, "plan") },
              { id: "art", label: STEP_LABELS.art, state: state(!!c.asset, planApproved && !c.asset, "image") },
              { id: "review", label: STEP_LABELS.review, state: state(approved, !!c.asset && !approved, "review") },
              { id: "finish", label: STEP_LABELS.finish, state: state(finished, approved) },
          ]
    const current = (steps.find((s) => s.state === "running" || s.state === "current") ?? steps[steps.length - 1]).id

    let primary: Action | undefined
    const secondary: Action[] = [],
        destructive: Action[] = [],
        notices: Notice[] = []
    if (!running && !dirty) {
        if (!d.upload && !c.plan) primary = action("plan", { charge: true, stage: "plan", disabled: charge("plan") })
        else if (moved && !c.asset) primary = action("plan", { label: "Repetir planta", charge: true, stage: "plan", disabled: charge("plan") })
        else if (!d.upload && !c.asset && !same) primary = action("approve-plan", { disabled: pending ? "Decida as pendências da planta." : undefined })
        else if (!d.upload && !c.asset) primary = action("image", { charge: true, stage: "image", disabled: charge("image") })
        else if (!approved) primary = action("approve", { disabled: pending ? `Decida ${pending} pendência(s) antes de aprovar.` : undefined })
        else if (!d.saved) primary = action("save")
        else primary = action("apply")

        // Repetições continuam válidas depois de salvar (o servidor as aceita); a confirmação avisa de cobrança e substituição.
        if (!d.upload && c.plan && primary.id !== "plan") secondary.push(action("plan", { label: "Repetir planta", charge: true, stage: "plan", disabled: charge("plan") }))
        if (!d.upload && c.plan && c.asset && same)
            secondary.push(action("image", { label: "Repetir arte", charge: true, stage: "image", disabled: moved ? again : charge("image") }))
        if (c.asset) secondary.push(action(d.upload ? "detect" : "review", { charge: true, stage: "vision", disabled: charge("vision") }))
        if (!same && d.accepted) destructive.push(action("discard"))
        if (same && !d.saved && d.lastSaved) destructive.push(action("restore"))
    }
    if (running)
        notices.push({ id: "running", tone: "info", text: `${runningLabel(running, d)} ${runningHint(running, d)}` })
    if (dirty) notices.push({ id: "dirty", tone: "warning", text: "Guarde ou desfaça os ajustes locais para continuar o fluxo." })
    if (d.error && !running) notices.push({ id: "failure", tone: "error", text: d.error, link: d.failure?.code === "unavailable" })
    if (moved && !running)
        notices.push({
            id: "environment",
            tone: "warning",
            text: `Esta planta foi feita para ${ENVIRONMENT_LABELS[c.plan?.environment ?? DEFAULT_ENVIRONMENT]} e o pedido agora é ${ENVIRONMENT_LABELS[d.settings.environment ?? DEFAULT_ENVIRONMENT]}. ${again}`,
        })
    else if (reworded && !running) notices.push({ id: "reworded", tone: "warning", text: "O pedido mudou depois desta planta. Repita a planta para usá-lo ou siga com a atual." })
    if (c.stale) notices.push({ id: "stale", tone: "warning", text: "A arte é anterior aos ajustes. Confira a sobreposição antes de aprovar." })
    if (isFree(c.plan)) {
        if (c.graph.walls.some((w) => w.void))
            notices.push({ id: "chasm", tone: "info", text: "Esta planta tem abismo: as peças dos jogadores param na beirada (linha tracejada), mas se vê o outro lado. Para mudar isso, use Editar paredes antes de aplicar." })
        if (c.graph.walls.some((w) => w.seeThrough))
            notices.push({ id: "roof", tone: "info", text: "Os telhados desta planta impedem a passagem, mas não tapam a visão nem a luz (linha pontilhada). Para mudar isso, use Editar paredes antes de aplicar." })
        if (c.plan.barriers.some((row) => row.blocks))
            notices.push({ id: "barrier", tone: "info", text: "Esta planta tem barreira fechada, sem porta: ela bloqueia passagem e visão. Para mudar isso, use Editar paredes antes de aplicar." })
    }
    if (pending) notices.push({ id: "pending", tone: "warning", text: `${pending} pendência(s) da análise aguardando decisão no painel.` })

    return {
        steps,
        primary,
        secondary,
        destructive,
        notices,
        approval: approved ? approvalOf(c) : undefined,
        status: running ? "processing" : d.saved && same ? "saved" : approved ? "approved" : "draft",
        running,
        current,
        pending,
    }
}
