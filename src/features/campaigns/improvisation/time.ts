import type { PaceReading } from "../play/pacing"
import { timeText } from "../session-prep/timing"

/** Improvisar dentro do tempo (DND-176): os pedidos, a conta do que cabe e o que faz um rascunho envelhecer. Módulo puro: a tela e o servidor fazem a mesma leitura. */

export const TIME_ACTIONS = ["shorten", "peace", "clue", "climax", "fill", "adapt", "end"] as const
export type TimeAction = (typeof TIME_ACTIONS)[number]
export const TIME_ACTION_LABELS: Record<TimeAction, string> = {
    shorten: "Encurtar a cena",
    peace: "Resolver sem luta",
    clue: "Recuperar uma pista",
    climax: "Ir para o clímax",
    fill: "Preencher um tempo",
    adapt: "Adaptar o restante",
    end: "Encerrar a sessão",
}
export const TIME_ACTION_HINTS: Record<TimeAction, string> = {
    shorten: "Chegar ao que importa nela em menos tempo.",
    peace: "Outra saída para o encontro, sem combate.",
    clue: "Outro caminho para o que ficou para trás.",
    climax: "Ligar o que aconteceu ao momento final.",
    fill: "Algo curto que não atrapalha o que vem depois.",
    adapt: "Rever as próximas cenas pelo que mudou.",
    end: "Um final que faça sentido com o que foi vivido.",
}
/** O pedido que cada opção envia ao Agente Opex. */
const TIME_REQUESTS: Record<TimeAction, string> = {
    shorten: "Encurte esta cena.",
    peace: "Dê saídas para resolver esta cena sem luta.",
    clue: "Dê outro caminho para o grupo chegar a uma pista que ficou para trás.",
    climax: "Leve o grupo ao clímax a partir do que aconteceu.",
    fill: "Sugira algo para preencher o tempo sem atrapalhar o que vem depois.",
    adapt: "Adapte o restante da sessão ao que aconteceu.",
    end: "Encerre a sessão com um final coerente com o que aconteceu.",
}
/** Só faz sentido com uma cena escolhida. As demais falam da sessão inteira. */
export const needsScene = (action: TimeAction) => action === "shorten" || action === "peace"
/** Vai até o fim da sessão: usa também o tempo guardado para o clímax e o epílogo. */
const toTheEnd = (action: TimeAction) => action === "climax" || action === "adapt" || action === "end"

export const TIME_PRESETS = [10, 15, 30, 45, 60] as const
export const TIME_LIMITS = {
    /** Duração pedida, em minutos. */
    minutes: { min: 5, max: 720 },
    step: { min: 1, max: 720 },
    options: 3,
    /** Os que o agente escreve. O tempo guardado que o servidor põe não gasta este limite. */
    steps: 10,
    stepText: 300,
    transition: 800,
    consequences: 1200,
    impasse: 400,
    scenes: 12,
    facts: 8,
    factText: 200,
    /** O relato do mestre sobre o desvio. */
    told: 1000,
    /** Quanto o tempo pode encurtar antes de o rascunho vencer: a própria revisão não invalida um plano justo. */
    tolerance: 5,
} as const

const MINUTE = 60_000

export interface TimeStep {
    id: string
    text: string
    minutes: number
    sceneId: string | null
    /** O epílogo da sessão: não é uma cena, mas também tem tempo guardado. */
    epilogue?: boolean
    /** Posto pelo servidor com o tempo guardado da cena ou do epílogo, que o plano esqueceu: segue a reserva. */
    reserved?: boolean
}
export interface Estimate {
    minutes: number | null
    required: boolean
}
/** O que muda na estimativa de uma cena; `before` é como ela estava quando foi lida. */
export interface SceneEstimate extends Estimate {
    sceneId: string
    before: Estimate
}
export interface TimePlanParts {
    steps: readonly TimeStep[]
    scenes: readonly SceneEstimate[]
    facts: readonly { key: string; text: string }[]
}

export const totalOf = (steps: readonly Pick<TimeStep, "minutes">[]) => steps.reduce((sum, step) => sum + step.minutes, 0)

/** O que o relógio da partida deixa para o pedido, em minutos. `null`: não há tempo combinado que permita dizer. */
export function clockLimit(action: TimeAction, reading: PaceReading | null, sceneId: string | null): number | null {
    if (!reading || reading.closed || reading.remaining === null) return null
    const minutes = (ms: number) => Math.max(0, Math.ceil(ms / MINUTE))
    if (toTheEnd(action)) return minutes(reading.remaining)
    // O que já está previsto até o fim, com as cenas obrigatórias, fica de fora da folga.
    if (action === "fill" && reading.projected) return minutes(reading.end! - reading.projected.at)
    // A reserva da própria cena é dela.
    const own = reading.reserved.rows.find((row) => row.id === sceneId)?.left ?? 0
    return minutes(reading.remaining - (reading.reserved.ms - own))
}

/** Uma cena ou, com `sceneId` nulo, o epílogo com tempo guardado, em minutos. */
export interface Reserve {
    sceneId: string | null
    minutes: number
}
export function reservesOf(reading: PaceReading | null): (Reserve & { title: string })[] {
    if (!reading) return []
    const { rows, epilogue } = reading.reserved
    return [...rows.flatMap(({ id, title, left }) => (left ? [{ sceneId: id, title, minutes: Math.ceil(left / MINUTE) }] : [])), ...(epilogue ? [{ sceneId: null, title: "Epílogo", minutes: Math.ceil(epilogue / MINUTE) }] : [])]
}

/**
 * O tempo guardado que o plano leva até o fim da sessão sem mencionar, nem deixar de fora: cenas e epílogo contam mesmo assim, uma vez.
 */
export function forgotten(action: TimeAction, reading: PaceReading | null, { steps, scenes }: { steps: readonly Pick<TimeStep, "sceneId" | "epilogue">[]; scenes: readonly Pick<SceneEstimate, "sceneId" | "required">[] }): ReturnType<typeof reservesOf> {
    if (!toTheEnd(action)) return []
    const seen = new Set([...steps.flatMap((step) => step.sceneId ?? []), ...scenes.flatMap((scene) => (scene.required ? [] : [scene.sceneId]))])
    return reservesOf(reading).filter(({ sceneId }) => (sceneId ? !seen.has(sceneId) : !steps.some((step) => step.epilogue)))
}
/** O passo que põe na soma um tempo guardado que o plano esqueceu. */
export const reservedStep = ({ sceneId, title, minutes }: ReturnType<typeof reservesOf>[number], id: string): TimeStep => ({ id, text: sceneId ? `“${title.slice(0, 140)}”, com o tempo guardado para ela.` : `${title}, com o tempo guardado para ele.`, minutes, sceneId, reserved: true, ...(sceneId ? {} : { epilogue: true }) })

export type TimeFit = { type: "fits" } | { type: "over"; by: number } | { type: "none" }
export const fitOf = (total: number, limit: number | null): TimeFit => (limit === null ? { type: "none" } : total <= limit ? { type: "fits" } : { type: "over", by: total - limit })
export const fitText = (fit: TimeFit) => (fit.type === "fits" ? "Cabe" : fit.type === "over" ? `Passa ${timeText(fit.by)}` : "Sem tempo combinado")

/** De onde o rascunho partiu. Só o servidor escreve. */
export interface TimeBasis {
    /** Nasce no menu e segue com a mensagem: repetir o pedido devolve os mesmos rascunhos. */
    requestId: string
    option: number
    action: TimeAction
    /** Duração dita pelo mestre, que vence o relógio; `null`, vale o relógio da partida. */
    asked: number | null
    /** O que o mestre contou ao pedir, inteiro: refazer leva o mesmo relato. */
    told: string
    /** O que havia na última conferência, em minutos. */
    limit: number | null
    /** Por que nada coube; vazio, alguma opção coube. */
    impasse: string
    /** Tempo jogado na última conferência, em ms: a pausa não gasta o prazo. */
    played: number
    /** O tempo guardado na última conferência. */
    reserves?: Reserve[]
    /** Cena que estava em jogo. */
    sceneId: string | null
    notes: number
    party: string
    fight: string | null
    checkedAt: number
}

/** A partida como está agora, no que interessa ao rascunho. */
export interface TimeSituation {
    playId: string | null
    sceneId: string | null
    /** O tempo combinado, se o mestre acompanha o ritmo. */
    reading: PaceReading | null
    /** Tempo jogado, em ms, com ou sem tempo combinado. */
    played: number
    /** Concluídas ou puladas. */
    resolved: ReadonlySet<string>
    /** Pela chave com a versão do texto (`factKey`): corrigir um fato troca a chave dele. */
    facts: ReadonlyMap<string, string>
    estimates: ReadonlyMap<string, Estimate>
    notes: number
    party: string
    fight: string | null
}

export const STALE_REASONS = ["ended", "play", "scene", "resolved", "fact", "estimate", "reserve", "time"] as const
export type StaleReason = (typeof STALE_REASONS)[number]
export const STALE_TEXT: Record<StaleReason, string> = {
    ended: "A partida em que ele nasceu foi encerrada.",
    play: "Uma partida começou depois dele.",
    scene: "O grupo está em outra cena.",
    resolved: "Uma cena deste plano já foi concluída ou pulada.",
    fact: "Algo de que ele partiu foi desfeito ou corrigido.",
    estimate: "A duração de uma cena mudou no roteiro.",
    reserve: "O tempo guardado para uma cena ou para o epílogo aumentou.",
    time: "Resta menos tempo do que ele pede.",
}
export const TIME_NOTICES = ["notes", "party", "fight"] as const
export type TimeNotice = (typeof TIME_NOTICES)[number]
export const NOTICE_TEXT: Record<TimeNotice, string> = {
    notes: "Há anotações novas na partida.",
    party: "A vida ou os recursos do grupo mudaram.",
    fight: "Um combate começou ou terminou.",
}

/** O relato vale sempre: é o que o mestre disse ao pedir. */
export const TOLD = "relato"
/** A chave leva a versão do texto: quem partiu de uma anotação que o mestre corrigiu depois não vale mais. */
export const factKey = (id: string, version: string) => `${id}@${version}`
/** O mesmo fato, em qualquer versão. */
export const sameFact = (a: string, b: string) => a.split("@", 1)[0] === b.split("@", 1)[0]
const sameEstimate = (a: Estimate, b: Estimate | undefined) => a.minutes === (b?.minutes ?? null) && a.required === (b?.required ?? true)

/** Minutos que o pedido ainda tem. */
export function minutesLeft({ asked, action, played }: Pick<TimeBasis, "asked" | "action" | "played">, now: Pick<TimeSituation, "reading" | "played">, sceneId: string | null): number | null {
    return asked === null ? clockLimit(action, now.reading, sceneId) : Math.max(0, asked - Math.floor(Math.max(0, now.played - played) / MINUTE))
}

export interface Freshness {
    /** Impedem incorporar até o mestre conferir. */
    reasons: StaleReason[]
    notices: TimeNotice[]
    left: number | null
    /** Uma partida encerrada não volta: o rascunho fica só para consulta. */
    canRevalidate: boolean
}
export function freshness({ basis, playId, sceneId, plan }: { basis: TimeBasis; playId: string | null; /** Cena do pedido. */ sceneId: string | null; plan: TimePlanParts }, now: TimeSituation): Freshness {
    const left = minutesLeft(basis, now, sceneId)
    // Só uma partida fica aberta por campanha: se a dele não é a de agora, ela acabou.
    if (playId && playId !== now.playId) return { reasons: ["ended"], notices: [], left, canRevalidate: false }
    const total = totalOf(plan.steps)
    // O que já passava do tempo quando o mestre viu não vence por isso: só pelo que encurtou desde então.
    const needed = Math.min(total, basis.limit ?? total)
    const cited = [...plan.steps.flatMap((step) => step.sceneId ?? []), ...plan.scenes.map((scene) => scene.sceneId)]
    const is: Record<Exclude<StaleReason, "ended">, boolean> = {
        play: playId !== now.playId,
        scene: basis.sceneId !== now.sceneId,
        resolved: cited.some((id) => now.resolved.has(id)),
        fact: plan.facts.some(({ key }) => key !== TOLD && !now.facts.has(key)),
        estimate: plan.scenes.some((scene) => !sameEstimate(scene.before, now.estimates.get(scene.sceneId))),
        // O limite de quem vai até o fim não muda com a reserva, e o que o plano deixa para ela, sim.
        reserve: toTheEnd(basis.action) && reservesOf(now.reading).some(({ sceneId, minutes }) => !plan.scenes.some((scene) => scene.sceneId === sceneId && !scene.required) && minutes > (basis.reserves?.find((row) => row.sceneId === sceneId)?.minutes ?? 0)),
        time: left !== null && needed - left > TIME_LIMITS.tolerance,
    }
    const noticed: Record<TimeNotice, boolean> = { notes: now.notes > basis.notes, party: now.party !== basis.party, fight: now.fight !== basis.fight }
    return { reasons: STALE_REASONS.filter((reason) => reason !== "ended" && is[reason]), notices: TIME_NOTICES.filter((notice) => noticed[notice]), left, canRevalidate: true }
}

/**
 * O plano conferido pelo mestre: o que não vale mais sai, e as estimativas partem das de agora. O passo que veio de um tempo guardado passa a
 * ter o de agora, e o que foi guardado depois entra na soma. O que o plano já citava, ou deixava de fora, continua como estava.
 */
export function reviewed<T extends TimePlanParts>(plan: T, now: TimeSituation, basis: Pick<TimeBasis, "action" | "reserves">, newId: () => string): T {
    const guarded = reservesOf(now.reading)
    const steps = plan.steps.flatMap((step) => {
        if (step.reserved && now.reading) return guarded.filter((row) => row.sceneId === step.sceneId).map(({ minutes }) => ({ ...step, minutes }))
        return [step.sceneId && now.resolved.has(step.sceneId) ? { ...step, sceneId: null } : step]
    })
    const added = forgotten(basis.action, now.reading, { steps, scenes: plan.scenes }).filter(({ sceneId }) => !basis.reserves?.some((row) => row.sceneId === sceneId))
    return {
        ...plan,
        steps: [...steps, ...added.map((row) => reservedStep(row, newId()))],
        scenes: plan.scenes.flatMap((scene) => (now.resolved.has(scene.sceneId) ? [] : [{ ...scene, before: now.estimates.get(scene.sceneId) ?? { minutes: null, required: true } }])),
        facts: plan.facts.flatMap((fact) => {
            if (fact.key === TOLD) return [fact]
            const found = [...now.facts].find(([key]) => sameFact(key, fact.key))
            return found ? [{ key: found[0], text: found[1] }] : []
        }),
    }
}

const estimateText = ({ minutes, required }: Estimate) => `${minutes === null ? "sem estimativa" : timeText(minutes)}${required ? "" : ", opcional"}`
export const estimateChange = ({ before, minutes, required }: SceneEstimate) => `${estimateText(before)} → ${estimateText({ minutes: minutes ?? before.minutes, required })}`

/** O pedido que nasce no menu e viaja com a mensagem. */
export interface TimeRequest {
    requestId: string
    action: TimeAction
    minutes: number | null
    /** O que aconteceu, nas palavras do mestre. */
    told: string
    /** De onde o mestre pediu: é lá que as opções aparecem. `sceneId` nulo, a sessão inteira; tudo nulo, fora do plano. */
    place: { sessionId: string; sceneId: string | null } | null
    /** Pedido que este refaz: os rascunhos dele saem quando os novos ficam prontos. */
    replaces?: string
}
/** O mesmo pedido, com o que mudou na partida: a duração dita pelo mestre vira a que ainda resta. */
export const redone = ({ requestId, action, asked, left, place }: { requestId: string; action: TimeAction; asked: number | null; left: number | null; place: TimeRequest["place"] }, told: string, fresh: string): TimeRequest => ({ requestId: fresh, action, place, minutes: asked === null ? null : Math.max(TIME_LIMITS.minutes.min, left ?? asked), told, replaces: requestId })
/** Opções do mesmo pedido juntas, na ordem em que o agente as mandou; o resto fica como veio. */
export function byRequest<T extends { time: { requestId: string; option: number } | null }>(items: readonly T[]): (T | T[])[] {
    const seen = new Set<string>()
    return items.flatMap((item): (T | T[])[] => {
        const { time } = item
        if (!time) return [item]
        if (seen.has(time.requestId)) return []
        seen.add(time.requestId)
        return [items.filter((row) => row.time?.requestId === time.requestId).sort((a, b) => a.time!.option - b.time!.option)]
    })
}
/** Pedidos de que só parte das opções em rascunho veio na lista. */
export function incomplete(items: readonly { time: { requestId: string; siblings: number } | null }[]): string[] {
    const count = new Map<string, number>()
    for (const { time } of items) if (time) count.set(time.requestId, (count.get(time.requestId) ?? 0) + 1)
    return [...new Set(items.flatMap(({ time }) => (time && time.siblings + 1 > count.get(time.requestId)! ? [time.requestId] : [])))]
}
export const requestText = ({ action, minutes, told, replaces }: TimeRequest) =>
    [TIME_REQUESTS[action], minutes === null ? "Use o tempo que resta." : `Tenho ${timeText(minutes)}.`, replaces ? "Refaça com o que mudou na partida." : "", told && `O que aconteceu: ${told}`].filter(Boolean).join(" ")
