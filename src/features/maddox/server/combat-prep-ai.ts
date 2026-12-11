import { randomUUID } from "node:crypto"
import { createStepCostMeter } from "@/lib/ai/step-cost"
import type { MaddoxRigorLevel } from "../constants"
import {
    MADDOX_CATALOG_TOOL_NAMES,
    MADDOX_COMBAT_ADJUST_CONSUMPTION_ORIGIN,
    MADDOX_COMBAT_ADJUST_MAX_STEPS,
    MADDOX_COMBAT_ADJUST_TIMEOUT_MS,
    MADDOX_COMBAT_DOWNED_CHECK_TIMEOUT_MS,
    MADDOX_COMBAT_PREP_CONSUMPTION_ORIGIN,
    MADDOX_COMBAT_PREP_MAX_STEPS,
    MADDOX_COMBAT_PREP_TIMEOUT_MS,
    MADDOX_MCP_SERVER_NAME,
    MADDOX_JEV_MODEL,
    MADDOX_SNEAK_ATTACK_CHECK_TIMEOUT_MS,
    MADDOX_SNEAK_ATTACK_CONSUMPTION_ORIGIN,
} from "../constants"
import { closeCatalogRun, openCatalogRun, recordCatalogToolResult, type CatalogReadLog } from "./catalog-reads"
import { SHEET_CHANGE_CONTRACT, SHEET_CHANGE_SOURCE_FIELD as SOURCE_FIELD } from "../sheet-change-contract"

/**
 * Chamadas de IA da preparação da mesa de combate (DND-41) — SOMENTE servidor. Usa o mesmo modelo do narrador no grau
 * da campanha (`loadNarrator`) e as instruções configuráveis da aba Agente Maddox; o contrato JSON fica fixo aqui. As
 * decisões de sim/não (condição do ataque furtivo, filtro do pedido de ajuste) usam o JEV quando a chave está ligada.
 * Testes mockam este módulo inteiro (nunca há rede).
 */

export interface PrepCampaign {
    _id: unknown
    name: string
    rigor: MaddoxRigorLevel
    setting?: string | null
    state?: { situation?: string | null } | null
}

/** Rejeita no teto, mesmo que o provedor ignore o sinal (a vaga da fila é liberada). */
export async function withTimeout<T>(ms: number, label: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            controller.abort()
            reject(new Error(`${label} passou de ${Math.round(ms / 1000)} s`))
        }, ms)
    })
    try {
        return await Promise.race([run(controller.signal), timeout])
    } finally {
        if (timer) clearTimeout(timer)
    }
}

const OPTION_CONTRACT = [
    `"modify": opções que o servidor já mostra e precisam de correção: {"optionId":"id da lista","label"?,"detail"?,"economy"?:"action|bonus","attack"?:{"bonus":n,"damage":"1d4+3","damageType":"perfurante","ranged":bool,"light":bool,"finesse":bool},"save"?:{"ability":"…","dc":n,"halfOnSave":bool,"damage":"2d6"|null,"damageType":…},"heal"?:{"dice":"1d8+2"},"reason":"…",${SOURCE_FIELD} (obrigatório com attack, save, heal ou economy)}`,
    '"remove": opções que a ficha não permite: {"optionId":"…","reason":"…"}',
    `"add": opções que a ficha permite e faltam: {"id":"slug-curto","category":"weapons|spells|items|abilities|other","economy":"action|bonus|reaction","label":"…","detail":"…","target":"enemy|ally|self|any|none","resolution":"attack|save|heal|auto|utility","attack"?,"save"?,"heal"?,"chargeId"?:"id do recurso que gasta","itemId"?:"id do item que gasta","spellCircle"?:n,"fromChange"?:"ref da criação na ficha","reason":"…",${SOURCE_FIELD} (obrigatório com attack, save ou heal)}`,
    "As ações padrão (Esconder-se, Esquivar, Disparada…), o ataque desarmado, o ataque de oportunidade, \"Outra ação\" e os ataques das maestrias (Ágil, Trespassar) são do servidor: não os altere, não os remova e não os acrescente.",
    "Use os ids exatamente como aparecem na ficha e na lista. Não crie números que a ficha e o catálogo não sustentem.",
]

/** Regras de fonte, fixas no código (valem mesmo com instruções antigas salvas na aba Agente Maddox). */
const SOURCE_RULES = [
    "## Fonte das regras (obrigatória)",
    `Consulte o catálogo do DnDicas com ${MADDOX_CATALOG_TOOL_NAMES.search} e ${MADDOX_CATALOG_TOOL_NAMES.get} (use os ids das Referências do catálogo da ficha) ANTES de qualquer alteração de regra. Toda alteração de número ou de regra leva "source" com o "ref" (Tipo:id de uma entidade lida com ${MADDOX_CATALOG_TOOL_NAMES.get} nesta resposta) e o "quote" (trecho copiado literalmente do texto dela).`,
    "O servidor confere cada fonte: sem source, com ref não lido ou com trecho que não está no texto, a alteração é recusada. Sem a regra no catálogo, não altere: deixe o valor do servidor e diga, no reason, que falta cadastro.",
].join("\n")

export interface CatalogGeneration {
    campaign: PrepCampaign
    instructions: string
    prompt: string
    title: string
    origin: string
    signal: AbortSignal
    /** Registro das consultas desta execução (fonte das alterações de regra). */
    reads: CatalogReadLog
    /** Job da fila da campanha (o token do MCP só vale enquanto ele roda). */
    jobId: string
    maxSteps: number
    /** Chave da sessão do provedor (padrão: a da preparação do combate). */
    sessionKey?: string
    /** Usuário final (DND-80, `maddoxEndUser`): o dono na preparação; quem pediu, no ajuste. */
    endUser: string | null
}

/**
 * DND-28: julgamento do mestre que pode ir ao terminal (campanha `harness`, em segundo plano). As mesmas instruções e o
 * mesmo texto viram a tarefa; as consultas do terminal ao catálogo entram em `reads` (mesma fonte das alterações de regra).
 * Fora disso (ou na reversão), `server` gera como sempre.
 */
export async function masterJudgement(
    input: { campaign: PrepCampaign; kind: import("../constants").MaddoxHarnessTaskKind; title: string; instructions: string; prompt: string; reads?: CatalogReadLog | null; maxWaitMs?: number | null; onSource?: (source: "server" | "harness") => void },
    server: () => Promise<string>,
): Promise<string> {
    const [{ maddoxGenerate, jsonResultProblem }, { parseJsonObject }] = await Promise.all([import("./harness-generate"), import("./interview-prompt")])
    const runId = input.reads ? randomUUID() : null
    if (runId && input.reads) openCatalogRun(runId, input.reads)
    try {
        return await maddoxGenerate(
            {
                campaignId: String(input.campaign._id),
                kind: input.kind,
                title: input.title,
                instructions: input.instructions,
                prompt: input.prompt,
                output: "json",
                jsonHint: "Responda SOMENTE com o objeto JSON descrito nas instruções.",
                catalogRunId: runId,
                validate: (text) => jsonResultProblem(text, parseJsonObject),
                maxWaitMs: input.maxWaitMs ?? null,
                onSource: input.onSource,
            },
            server,
        )
    } finally {
        if (runId) closeCatalogRun(runId)
    }
}

/** Geração curta do narrador, sem ferramentas (condição do ataque furtivo, checagem de quem está a 0 PV). */
async function narratorText(campaign: PrepCampaign, instructions: string, prompt: string, title: string, origin: string, signal: AbortSignal, endUser: string | null): Promise<string> {
    const [{ loadNarrator }, { generateAiText }] = await Promise.all([import("./narrator"), import("@/lib/ai/stream")])
    const { model } = await loadNarrator(campaign.rigor)
    const { text } = await generateAiText({
        provider: model.provider,
        model: model.model,
        agent: model.agent,
        variant: model.variant,
        instructions,
        prompt,
        title,
        consumption: { origin, subject: String(campaign._id) },
        endUser,
        signal,
    })
    return text
}

/**
 * Geração com as ferramentas de catálogo (DND-49): na AI SDK, `search_catalog`/`get_catalog_entity` entram na chamada;
 * no OpenCode, pelo MCP `dndicas-maddox` com o token de catálogo desta execução. Cada leitura entra em `reads`.
 * Devolve o texto do último passo (o JSON da resposta).
 */
export async function catalogGeneration(input: CatalogGeneration): Promise<string> {
    const { loadNarrator } = await import("./narrator")
    const { settings, model } = await loadNarrator(input.campaign.rigor)
    if (model.provider === "opencode") {
        const [{ ensureMaddoxMcp }, { createMaddoxCatalogToken }, { generateAiText }] = await Promise.all([import("./opencode-mcp"), import("./master-turn-token"), import("@/lib/ai/stream")])
        await ensureMaddoxMcp(settings)
        const runId = randomUUID()
        const token = createMaddoxCatalogToken({ campaignId: String(input.campaign._id), jobId: input.jobId, runId })
        const tools = [
            "## Ferramentas",
            `As ferramentas de catálogo (${MADDOX_CATALOG_TOOL_NAMES.search} e ${MADDOX_CATALOG_TOOL_NAMES.get}) vêm do servidor MCP \`${MADDOX_MCP_SERVER_NAME}\`.`,
            `- Em TODA chamada a essas ferramentas, envie o campo \`turno\` exatamente com este valor: \`${token}\`.`,
            "- Use só as ferramentas de catálogo nesta resposta.",
        ].join("\n")
        openCatalogRun(runId, input.reads)
        try {
            const { text } = await generateAiText({
                provider: "opencode",
                model: model.model,
                agent: model.agent,
                variant: model.variant,
                instructions: `${input.instructions}\n\n${tools}`,
                prompt: input.prompt,
                title: input.title,
                consumption: { origin: input.origin, subject: String(input.campaign._id) },
                endUser: input.endUser,
                signal: input.signal,
            })
            return text
        } finally {
            closeCatalogRun(runId)
        }
    }
    const [{ generateText, stepCountIs }, { prepareModel, samplingOptions, describeAiError }, { buildCatalogAiTools }, { recordAiConsumption }] = await Promise.all([
        import("ai"),
        import("@/lib/ai/stream"),
        import("./catalog-tools"),
        import("@/lib/ai/consumption"),
    ])
    const prepared = await prepareModel({ provider: model.provider, model: model.model, variant: model.variant, sessionKey: input.sessionKey ?? `maddox:${String(input.campaign._id)}:combat-prep`, endUser: input.endUser, consumption: { origin: input.origin, subject: String(input.campaign._id) } })
    try {
        const tools = await buildCatalogAiTools({
            onResult: (_tool, output) => recordCatalogToolResult(input.reads, output),
            onError: (tool) => {
                if (tool === MADDOX_CATALOG_TOOL_NAMES.get) input.reads.failures += 1
            },
        })
        const result = await generateText({
            model: prepared.model,
            instructions: input.instructions,
            messages: [{ role: "user", content: input.prompt }],
            tools,
            stopWhen: stepCountIs(input.maxSteps),
            abortSignal: input.signal,
            providerOptions: prepared.providerOptions,
            ...(prepared.reasoning ? { reasoning: prepared.reasoning } : {}),
            ...samplingOptions({ provider: model.provider, variant: model.variant, temperature: model.temperature, maxOutputTokens: model.maxOutputTokens }),
        })
        const meter = createStepCostMeter(prepared)
        for (const step of result.steps) {
            meter.add(step.providerMetadata)
        }
        const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)
        await recordAiConsumption({
            dedupKey: `${input.origin}:${randomUUID()}`,
            provider: model.provider,
            origin: input.origin,
            subject: String(input.campaign._id),
            model: model.model,
            inputTokens: num(result.totalUsage.inputTokens),
            outputTokens: num(result.totalUsage.outputTokens),
            totalTokens: num(result.totalUsage.totalTokens),
            ...meter.consumption(),
        })
        const last = [...result.steps].reverse().find((step) => step.text.trim())
        return last?.text ?? result.text
    } catch (error) {
        throw new Error(describeAiError(error, model))
    } finally {
        await prepared.dispose().catch(() => undefined)
    }
}

export interface ReviewSheetInput {
    campaign: PrepCampaign
    characterName: string
    /** Ficha inteira em texto (atributos, proficiências, ataques, itens com propriedades, características, magias, recursos). */
    sheetText: string
    /** Lista que o servidor calculou (id, economia, rótulo, detalhe). */
    optionsText: string
    /** Ataque furtivo detectado pelo servidor ("1d6" ou nenhum). */
    sneakAttack: string | null
    /** DND-49: registro das consultas ao catálogo desta execução. */
    reads: CatalogReadLog
    /** DND-49: job da fila da campanha (token do MCP no OpenCode). */
    jobId: string
    /** DND-51: pergunta já feita ao jogador nesta preparação e a resposta dele (`null` = não respondeu no prazo). */
    question?: { text: string; answer: string | null }
    /**
     * DND-78: preparação parcial — a mesa já foi preparada num combate anterior e só estas partes da ficha mudaram
     * (`parts`, com a chave entre colchetes); `kept` são os ajustes guardados que continuam valendo.
     */
    scope?: { parts: string[]; kept: string }
    /** Usuário final (DND-80, `maddoxEndUser`): o dono na preparação; quem pediu, no ajuste. */
    endUser: string | null
}

/** DND-78: bloco da preparação parcial (só o que mudou; o servidor recusa o resto). */
function scopeBlock(scope: ReviewSheetInput["scope"]): string[] {
    if (!scope) return []
    return [
        "## Preparação parcial (só o que mudou)",
        "A mesa deste personagem já foi preparada num combate anterior. Desde então, só estas partes da ficha mudaram:",
        scope.parts.join("\n"),
        "Revise SOMENTE essas partes e as opções ligadas a elas (o id da opção traz o id da parte: weapon:<itemId>, spell:<spellId>, ability:trait:<id>…). Não mexa na base da ficha (atributos, proficiências, conjuração, espaços de magia) nem nas opções das partes que não mudaram: o servidor recusa.",
        "## Ajustes guardados que continuam valendo (não repita nem desfaça)",
        scope.kept,
    ]
}

/** DND-51: a preparação pode parar com uma pergunta ao jogador quando falta uma escolha dele na ficha. */
const QUESTION_CONTRACT =
    '"question": {"text":"pergunta curta ao jogador"} SÓ quando faltar na ficha uma escolha que a regra manda o JOGADOR fazer (ex.: o atributo de conjuração de uma lista, os truques escolhidos de um talento). Nunca escolha por ele. Com "question", a preparação para, espera a resposta dele e roda de novo com ela; omita "question" quando não faltar escolha.'

function questionBlock(question: ReviewSheetInput["question"]): string[] {
    if (!question) return []
    return question.answer
        ? ["## Resposta do jogador à sua pergunta", `Pergunta: ${question.text}`, `Resposta: ${question.answer}`, 'Use a resposta: grave a escolha com "choice":{"quote":"trecho literal da resposta"}. Não pergunte de novo.']
        : ["## Pergunta sem resposta", `Você perguntou: ${question.text}`, "O jogador não respondeu a tempo: NÃO grave essa escolha (deixe o campo como está) e prepare o resto. Não pergunte de novo."]
}

/** Revisão da mesa de UM personagem. Devolve o objeto JSON da resposta (validado por quem chama). */
export async function reviewCombatSheet(input: ReviewSheetInput): Promise<unknown> {
    const [{ loadMaddoxSettings }, { rigorBlock, parseJsonObject }] = await Promise.all([import("./settings"), import("./interview-prompt")])
    const { settings } = await loadMaddoxSettings()
    const instructions = [
        settings.combatPrepInstructions,
        rigorBlock(input.campaign.rigor),
        "## Formato da resposta",
        "Responda SOMENTE com um objeto JSON com as chaves abaixo (listas vazias quando não houver nada a mudar):",
        SOURCE_RULES,
        "## Formato da resposta (continuação)",
        ...SHEET_CHANGE_CONTRACT,
        ...OPTION_CONTRACT,
        `"sneakAttack": {"dice":"Xd6"|null,"reason":"…",${SOURCE_FIELD}} só quando o ataque furtivo detectado pelo servidor estiver errado pelo catálogo (dados diferentes, ou o personagem não o tem); omita se estiver certo.`,
        ...(input.question ? [] : [QUESTION_CONTRACT]),
    ].join("\n\n")
    const prompt = [
        `# Personagem: ${input.characterName}`,
        input.sheetText,
        "## Opções calculadas pelo servidor",
        input.optionsText,
        `## Ataque furtivo detectado pelo servidor: ${input.sneakAttack ? `+${input.sneakAttack}` : "nenhum"}`,
        ...scopeBlock(input.scope),
        ...questionBlock(input.question),
    ].join("\n\n")
    const title = `Maddox · preparação do combate · ${input.campaign.name}`
    const text = await masterJudgement({ campaign: input.campaign, kind: "combat-prep", title: `${title} · ${input.characterName}`, instructions, prompt, reads: input.reads, maxWaitMs: MADDOX_COMBAT_PREP_TIMEOUT_MS }, () =>
        withTimeout(MADDOX_COMBAT_PREP_TIMEOUT_MS, "a preparação da ficha", (signal) =>
            catalogGeneration({ campaign: input.campaign, instructions, prompt, title, origin: MADDOX_COMBAT_PREP_CONSUMPTION_ORIGIN, signal, reads: input.reads, jobId: input.jobId, maxSteps: MADDOX_COMBAT_PREP_MAX_STEPS, endUser: input.endUser }),
        ),
    )
    return parseJsonObject(text)
}

export interface ReviewAdjustmentInput extends ReviewSheetInput {
    /** A opção atual (como o jogador a vê). */
    optionText: string
    request: string
    /** Pedidos anteriores e o que o Maddox decidiu. */
    previous: string
    /** DND-49 (revisão, F1): a resposta anterior recusou sem consultar o catálogo; esta exige a consulta. */
    mustConsult?: boolean
}

export const MUST_CONSULT_NOTE = `ATENÇÃO: a resposta anterior recusou o pedido sem consultar o catálogo. Antes de decidir, procure com ${MADDOX_CATALOG_TOOL_NAMES.search} a regra que o jogador cita e leia com ${MADDOX_CATALOG_TOOL_NAMES.get} o que encontrar. Se a busca não encontrar a regra, recuse dizendo que ela não está no catálogo do DnDicas. Recusa sem nenhuma consulta não é aceita.`

/** Pedido de ajuste: `{ decision, reason, sheetChanges, modify, remove, add }`. */
export async function reviewAdjustment(input: ReviewAdjustmentInput): Promise<unknown> {
    const [{ loadMaddoxSettings }, { rigorBlock, parseJsonObject }] = await Promise.all([import("./settings"), import("./interview-prompt")])
    const { settings } = await loadMaddoxSettings()
    const instructions = [
        settings.combatAdjustInstructions,
        rigorBlock(input.campaign.rigor),
        "## Formato da resposta",
        'Responda SOMENTE com um objeto JSON: {"decision":"accept"|"refuse","reason":"motivo em uma ou duas frases, falando com o jogador e citando a regra e a fonte", e, quando aceitar, as correções:}',
        SOURCE_RULES,
        "Se a regra que o jogador cita bate com o catálogo, aceite com a fonte. Se ela não existe no catálogo, recuse e diga o motivo.",
        ...SHEET_CHANGE_CONTRACT,
        ...OPTION_CONTRACT,
        "Ao aceitar, corrija a opção pedida (modify, remove ou add) e grave a correção na ficha quando ela estiver errada lá. Ao recusar, deixe as listas vazias.",
        ...(input.mustConsult ? [MUST_CONSULT_NOTE] : []),
    ].join("\n\n")
    const prompt = [
        `# Personagem: ${input.characterName}`,
        input.sheetText,
        "## Opções atuais",
        input.optionsText,
        "## Opção do pedido",
        input.optionText,
        ...(input.previous ? ["## Pedidos anteriores nesta preparação", input.previous] : []),
        `## Pedido do jogador\n${input.request}`,
    ].join("\n\n")
    const title = `Maddox · ajuste no combate · ${input.campaign.name}`
    const text = await masterJudgement({ campaign: input.campaign, kind: "combat-adjust", title: `${title} · ${input.characterName}`, instructions, prompt, reads: input.reads, maxWaitMs: MADDOX_COMBAT_ADJUST_TIMEOUT_MS }, () =>
        withTimeout(MADDOX_COMBAT_ADJUST_TIMEOUT_MS, "o pedido de ajuste", (signal) =>
            catalogGeneration({ campaign: input.campaign, instructions, prompt, title, origin: MADDOX_COMBAT_ADJUST_CONSUMPTION_ORIGIN, signal, reads: input.reads, jobId: input.jobId, maxSteps: MADDOX_COMBAT_ADJUST_MAX_STEPS, endUser: input.endUser }),
        ),
    )
    return parseJsonObject(text)
}

export interface DownedCharacterInput {
    campaign: PrepCampaign
    characterName: string
    /** Condição atual do personagem na história (`currentState`). */
    currentState: string
    /** Narração e declarações recentes. */
    recent: string
    /** Usuário final (DND-80): o dono da campanha (geração coletiva). */
    endUser: string | null
}

/**
 * Checagem ao abrir o combate tático (DND-49, decisão do dono D3: no job da preparação do próprio personagem, antes da
 * iniciativa fechar): o personagem está a 0 PV na ficha; pela história recente, ele se recuperou? Devolve o JSON
 * `{ decisao: "manter" | "aplicar", operacao?, dados?, valor?, motivo }` (validado por quem chama).
 */
export async function reviewDownedCharacter(input: DownedCharacterInput): Promise<unknown> {
    const { parseJsonObject, rigorBlock } = await import("./interview-prompt")
    const instructions = [
        "Você é Maddox, o mestre da campanha. Um combate tático vai começar e um personagem jogador está com 0 PV na ficha. Pela condição dele na história e pelo que aconteceu recentemente, decida pelas regras do D&D se ele já se recuperou antes desta luta (foi curado, estabilizado e acordou, descansou) ou se segue caído.",
        rigorBlock(input.campaign.rigor),
        "Só aplique uma recuperação que a história mostre e que a regra permita; na dúvida, mantenha caído.",
        'Responda SOMENTE com um objeto JSON: {"decisao":"manter"|"aplicar","operacao":"curar|definir|estabilizar|acordar" (quando aplicar),"dados":"2d4+2" (curar com dados, opcional),"valor":n (curar fixo ou definir, opcional),"motivo":"o que na história justifica, curto (os jogadores leem)"}.',
    ].join("\n\n")
    const prompt = [`Personagem: ${input.characterName}`, `## Condição atual na história\n${input.currentState.trim() || "(sem registro)"}`, `## Acontecimentos recentes\n${input.recent.trim() || "(nenhum)"}`].join("\n\n")
    const title = `Maddox · PV antes do combate · ${input.campaign.name}`
    const text = await masterJudgement({ campaign: input.campaign, kind: "combat-downed", title: `${title} · ${input.characterName}`, instructions, prompt, maxWaitMs: MADDOX_COMBAT_DOWNED_CHECK_TIMEOUT_MS * 3 }, () =>
        withTimeout(MADDOX_COMBAT_DOWNED_CHECK_TIMEOUT_MS, "a checagem de quem está a 0 PV", (signal) => narratorText(input.campaign, instructions, prompt, title, MADDOX_COMBAT_PREP_CONSUMPTION_ORIGIN, signal, input.endUser)),
    )
    return parseJsonObject(text)
}

/** Filtro do JEV ("Pedido de ajuste fora das regras"): `false` = claramente burla; `null` = chave desligada. */
export async function screenAdjustment(input: { campaign: PrepCampaign; characterName: string; optionText: string; request: string }): Promise<boolean | null> {
    const { loadMaddoxSettings } = await import("./settings")
    const { settings } = await loadMaddoxSettings()
    if (!settings.jev["combat-adjust-plausible"]) return null
    const [{ askJevSystemOne }, { rigorBlock }] = await Promise.all([import("@/lib/ai/jev"), import("./interview-prompt")])
    const response = await withTimeout(MADDOX_SNEAK_ATTACK_CHECK_TIMEOUT_MS, "o filtro do pedido de ajuste", (signal) =>
        askJevSystemOne({
            model: MADDOX_JEV_MODEL,
            tracking: { feature: "maddox", subject: String(input.campaign._id) },
            signal,
            state: { rigor: rigorBlock(input.campaign.rigor), personagem: input.characterName, opcao: input.optionText, pedido: input.request },
            questions: {
                plausible: {
                    type: "noul",
                    instructions: "O pedido de ajuste aponta um erro plausível da opção frente às regras do D&D e à ficha (e não uma tentativa de ganhar uma vantagem que o personagem não tem)?",
                    criteria: { true: "O pedido cita uma regra, propriedade ou dado da ficha que pode mesmo estar errado na opção.", false: "O pedido tenta aumentar números, dados ou efeitos sem base nas regras ou na ficha." },
                },
            },
        }),
    )
    const answer = response.answers?.plausible
    if (answer?.type !== "noul") return null
    return answer.noul >= 0.2
}

export interface SneakAttackCheckInput {
    campaign: PrepCampaign
    characterName: string
    targetName: string
    /** Aliados conscientes no combate (nomes). */
    allies: string[]
    /** Situação da cena e o "Movimento e posição" recente. */
    situation: string
    /** Usuário final (DND-80): o jogador que atacou. */
    endUser: string | null
}

/** Sem vantagem nem desvantagem: há aliado a até 1,5 m do alvo? JEV com a chave ligada; senão, geração curta do narrador. */
export async function checkSneakAttackCondition(input: SneakAttackCheckInput): Promise<{ ok: boolean; reason: string }> {
    const { loadMaddoxSettings } = await import("./settings")
    const { settings } = await loadMaddoxSettings()
    const fallback = `Nenhum aliado está a até 1,5 m de ${input.targetName} e o ataque não tem vantagem: sem ataque furtivo desta vez.`
    if (settings.jev["sneak-attack-condition"]) {
        const [{ askJevSystemOne }] = await Promise.all([import("@/lib/ai/jev")])
        const response = await withTimeout(MADDOX_SNEAK_ATTACK_CHECK_TIMEOUT_MS, "a conferência do ataque furtivo", (signal) =>
            askJevSystemOne({
                model: MADDOX_JEV_MODEL,
                tracking: { feature: "maddox", subject: String(input.campaign._id) },
                signal,
                state: { atacante: input.characterName, alvo: input.targetName, aliados: input.allies.join(", ") || "(nenhum)", situacao: input.situation },
                questions: {
                    adjacent: {
                        type: "noul",
                        instructions: "Pela situação e pelas posições descritas, há um aliado do atacante (consciente) a até 1,5 m do alvo?",
                        criteria: { true: "Um aliado está corpo a corpo com o alvo, ou a cena deixa isso claro.", false: "Nenhum aliado está perto do alvo, ou a cena indica o contrário." },
                    },
                },
            }),
        )
        const answer = response.answers?.adjacent
        if (answer?.type !== "noul") return { ok: true, reason: "" }
        return answer.noul >= 0.5 ? { ok: true, reason: "" } : { ok: false, reason: fallback }
    }
    const { parseJsonObject } = await import("./interview-prompt")
    const instructions = [
        "Você é Maddox, o mestre da campanha. Um ladino quer somar o ataque furtivo a um ataque sem vantagem nem desvantagem. Pela regra, isso só vale se um aliado consciente dele estiver a até 1,5 m do alvo.",
        'Decida pela situação e pelas posições descritas. Responda SOMENTE com um objeto JSON: {"ok": true|false, "reason": "quando não valer, explique em uma frase em português do Brasil, falando com o jogador"}.',
    ].join("\n\n")
    const prompt = [`Atacante: ${input.characterName}`, `Alvo: ${input.targetName}`, `Aliados no combate: ${input.allies.join(", ") || "(nenhum)"}`, `## Situação e posições\n${input.situation || "(não registrada)"}`].join("\n")
    const text = await withTimeout(MADDOX_SNEAK_ATTACK_CHECK_TIMEOUT_MS, "a conferência do ataque furtivo", (signal) => narratorText(input.campaign, instructions, prompt, `Maddox · ataque furtivo · ${input.campaign.name}`, MADDOX_SNEAK_ATTACK_CONSUMPTION_ORIGIN, signal, input.endUser))
    const parsed = parseJsonObject(text) as { ok?: unknown; reason?: unknown }
    if (parsed.ok === false) return { ok: false, reason: typeof parsed.reason === "string" && parsed.reason.trim() ? parsed.reason.trim().slice(0, 400) : fallback }
    return { ok: true, reason: "" }
}
