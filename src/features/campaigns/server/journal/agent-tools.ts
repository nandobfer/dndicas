import { z } from "zod"
import { defineTool, OpexToolError, type OpexToolContext, type OpexToolDef } from "@/features/opex-agent/server/tools/define"
import { excerptAround } from "@/features/campaign-shared/journal/search"
import { analysisSections, natureLabels, recapSections } from "../../analysis/constants"
import type { AnalysisItem } from "../../analysis/types"
import { playDate, type PlayWhen } from "../../play/when"
import { campaignRoutes } from "../../routes"
import { lines, sessions, transcripts } from "../../models/recordings"
import { normalizeSearch } from "../../recordings/transcript-types"
import { CAMPAIGNS_JOURNAL_AGENT_PERMISSION, JOURNAL_ENTRY_KINDS, JOURNAL_ENTRY_KIND_LABELS, JOURNAL_LIMITS, JOURNAL_STATUS_LABELS, JOURNAL_VISIBILITY_LABELS } from "../../journal/constants"
import { KNOWLEDGE_KIND_LABELS, KNOWLEDGE_SHOWN_LABELS, KNOWLEDGE_TRUTH_LABELS, type JournalKnowledgeDto } from "../../journal/knowledge"
import { entryLink, noteLink } from "../../journal/links"
import { RELATION_TYPE_LABELS } from "../../journal/relations"
import type { ChronologyEntityDto, ChronologyGroupDto, JournalEntryDto, JournalStateDto } from "../../journal/types"
import type { JournalEntryDoc } from "../../models/journal"
import { publishedSessions, type PublishedSession } from "../analysis/queries"
import { USABLE_TRANSCRIPT } from "../analysis/source"
import { measureCampaign } from "../telemetry"
import { effectiveText } from "../recordings/transcription/queries"
import { analysisRef, blockRefs, journalViewerOf } from "./agent-refs"
import { chronology, summaryItem } from "./chronology"
import { linkTargets, recordingLink } from "./dto"
import { getEntry, listEntries } from "./entries"
import { knowledgeRef } from "./knowledge-view"
import { searchJournal, summary, visibleSources } from "./search"
import { withoutJournalLinks } from "./markdown"
import { readState } from "./state"
import { recordingFilter, type JournalViewer } from "./visibility"

/**
 * Ferramentas do Agente Opex para o diário da campanha aberta (DND-102): somente leitura, sempre com o leitor revalidado e o `campaignId`
 * do contexto (nunca da entrada). Cada resultado traz o `link` que o modelo deve citar e registra em `context.journalRefs`
 * tudo de que depende (itens, destinos dos links do corpo e o que entrou em contagens), para a redação na retomada.
 */

const common = { group: "campaign-journal" as const, risk: "read" as const, minRole: "user" as const, permission: CAMPAIGNS_JOURNAL_AGENT_PERMISSION }

async function viewerOf(context: OpexToolContext) {
    try {
        const viewer = await journalViewerOf(context.scope)
        // Tudo o que as ferramentas devolvem (inclusive "nada encontrado") depende do acesso à campanha.
        context.journalRefs?.campaigns.add(viewer.campaignId)
        return viewer
    } catch (cause) {
        throw new OpexToolError("Você não tem mais acesso a esta campanha.", { cause })
    }
}

const note = (context: OpexToolContext, kind: "entries" | "notes" | "recordings" | "analyses", id: string) => context.journalRefs?.[kind].add(id)
/** Blocos revelados do texto que o jogador recebeu: a resposta vale enquanto eles continuarem à vista com o mesmo conteúdo. O mestre lê o texto inteiro. */
const noteBlocks = (context: OpexToolContext, viewer: JournalViewer, doc: JournalEntryDoc) => {
    if (!viewer.owner) blockRefs(doc).forEach((ref) => context.journalRefs?.blocks.add(ref))
}

function entrySummary(entry: Pick<JournalEntryDto, "id" | "kind" | "title" | "status" | "master">) {
    return {
        id: entry.id,
        tipo: JOURNAL_ENTRY_KIND_LABELS[entry.kind],
        titulo: entry.title,
        link: entryLink(entry.kind, entry.id),
        ...(entry.status ? { situacao: JOURNAL_STATUS_LABELS[entry.status] } : {}),
        ...(entry.master ? { mestre: { quemVe: JOURNAL_VISIBILITY_LABELS[entry.master.visibility.mode], jogadoresLeemTextoAnterior: entry.master.pending, aconteceu: entry.master.happened } } : {}),
    }
}

const quando = (startedAt: number, when?: PlayWhen) => ({ quando: new Date(startedAt).toISOString(), ...(when && when.precision !== "day" ? { dataIncerta: `O horário de \`quando\` só dá a ordem. Diga: ${playDate(startedAt, when, String)}.` } : {}) })

/** O que a pessoa sabe, já registrado como fonte: retirar ou corrigir redige a resposta. */
function knowledgeOf(context: OpexToolContext, item: JournalKnowledgeDto) {
    context.journalRefs?.knowledge.add(knowledgeRef(item))
    const links = linkTargets(item.text)
    links.entries.forEach((target) => note(context, "entries", target))
    links.notes.forEach((target) => note(context, "notes", target))
    const { how, session, who, names } = item.discovery
    return {
        tipo: KNOWLEDGE_KIND_LABELS[item.kind],
        ...(item.text ? { texto: item.text } : {}),
        ...(item.identity ? { identidade: item.identity.name } : {}),
        ...(item.shown === "confirmed" ? {} : { apresentadaComo: item.shown === "belief" && item.believer ? `Crença de ${item.believer.title}` : KNOWLEDGE_SHOWN_LABELS[item.shown] }),
        ...(how ? { comoDescobriu: how } : {}),
        ...(session ? quando(session.startedAt, session.when) : {}),
        ...(who === "you" ? { quemDescobriu: "quem conversa" } : names.length ? { quemDescobriu: names.join(", ") } : {}),
        ...(item.master ? { mestre: { verdade: KNOWLEDGE_TRUTH_LABELS[item.master.truth], quemSabe: item.master.to } } : {}),
    }
}

const searchTool = defineTool({
    ...common,
    name: "search_campaign_journal",
    label: "Buscar no diário",
    description:
        "Busca (sem distinção de acentos) nas entradas do diário desta campanha e nas notas pessoais visíveis a quem conversa. Devolve título, tipo, trecho e o `link` de cada resultado: cite sempre como [Título](link). Sem resultado = o diário não tem essa informação.",
    input: z.strictObject({ consulta: z.string().trim().min(JOURNAL_LIMITS.queryMin).max(JOURNAL_LIMITS.queryMax).describe("Termo ou frase a buscar") }),
    async execute(input, context) {
        const viewer = await viewerOf(context)
        // Um item além do limite: `haMais` depende dele, então ele também entra nas referências.
        const limit = JOURNAL_LIMITS.searchGroup
        const result = await searchJournal(viewer, input.consulta, limit + 1, (doc, known) => {
            noteBlocks(context, viewer, doc)
            known.forEach(({ dto }) => context.journalRefs?.knowledge.add(knowledgeRef(dto)))
        })
        result.entries.items.forEach((item) => note(context, "entries", item.id))
        result.notes.items.forEach((item) => note(context, "notes", item.id))
        return {
            entradas: result.entries.items.slice(0, limit).map((item) => ({ ...entrySummary({ ...item, master: undefined }), trecho: item.excerpt, ...(item.masterOnly ? { soMestre: true } : {}) })),
            notas: result.notes.items.slice(0, limit).map((item) => ({ id: item.id, titulo: item.title, trecho: item.excerpt, link: noteLink(item.id), ...(item.shared ? { compartilhadaComOMestre: true } : {}) })),
            estadoAtual: result.state?.excerpt ?? null,
            haMais: result.entries.items.length > limit || result.notes.items.length > limit,
        }
    },
})

const getTool = defineTool({
    ...common,
    name: "get_campaign_journal_entry",
    label: "Ler entrada do diário",
    description: "Lê uma entrada do diário desta campanha pelo id (de search_campaign_journal ou list_campaign_journal): corpo, relações, fontes gravadas, `oQueSeSabe` (o que quem conversa descobriu sobre ela) e o `link` para citar.",
    input: z.strictObject({ id: z.string().regex(/^[a-f0-9]{24}$/i, "Id inválido.") }),
    async execute(input, context) {
        const viewer = await viewerOf(context)
        const entry = await getEntry(viewer, input.id.toLowerCase(), (doc) => noteBlocks(context, viewer, doc)).catch((cause: unknown) => {
            throw new OpexToolError("Entrada não encontrada no diário da campanha.", { cause })
        })
        note(context, "entries", entry.id)
        entry.relations.forEach((relation) => note(context, "entries", relation.entryId))
        // O corpo já vem só com os links visíveis ao leitor: o modelo pode citar qualquer um deles.
        const links = linkTargets(entry.body)
        links.entries.forEach((target) => note(context, "entries", target))
        links.notes.forEach((target) => note(context, "notes", target))
        const recorded = entry.sources.flatMap((source) => (source.kind === "recording" ? [source] : []))
        recorded.forEach((source) => note(context, "recordings", source.recordingId))
        return {
            ...entrySummary(entry),
            texto: entry.body,
            tags: entry.tags,
            ...(entry.knowledge?.length ? { oQueSeSabe: entry.knowledge.map((item) => knowledgeOf(context, item)) } : {}),
            relacoes: entry.relations.map((relation) => ({ titulo: relation.title, tipo: JOURNAL_ENTRY_KIND_LABELS[relation.kind], rotulo: relation.label, ...(relation.type ? { natureza: RELATION_TYPE_LABELS[relation.type] } : {}), ...(relation.doubtful ? { confirmada: false } : {}), ...(relation.ended ? { encerrada: true } : {}), link: entryLink(relation.kind, relation.entryId) })),
            vinculo: entry.subject ? { tipo: entry.subject.kind === "npc" ? "NPC" : "Personagem", nome: entry.subject.name } : null,
            fontes: recorded.map((source) => ({ sessaoGravada: source.recordingId, link: source.link })),
            cronologia: entry.timeline,
            jogadoresLeemDesde: entry.publishedAt,
        }
    },
})

const listTool = defineTool({
    ...common,
    name: "list_campaign_journal",
    label: "Listar o diário",
    description: "Seções do diário desta campanha com as contagens e, se pedir um tipo, as entradas mais recentes dele (título e `link`).",
    input: z.strictObject({ tipo: z.enum(JOURNAL_ENTRY_KINDS).optional().describe("chapter, event, character, npc, location, faction, quest, item, relation, reference, clue (pista), secret (segredo), encounter (encontro) ou document (documento)") }),
    async execute(input, context) {
        const viewer = await viewerOf(context)
        // As contagens saem dos próprios ids registrados: perder qualquer entrada ou nota contada invalida a resposta.
        const [overview, sources] = await Promise.all([summary(viewer), visibleSources(viewer)])
        sources.entries.forEach((entry) => note(context, "entries", entry.id))
        sources.notes.forEach((id) => note(context, "notes", id))
        const contagens = Object.fromEntries(JOURNAL_ENTRY_KINDS.map((kind) => [JOURNAL_ENTRY_KIND_LABELS[kind], sources.entries.filter((entry) => entry.kind === kind).length]))
        const page = input.tipo ? await listEntries(viewer, { kinds: [input.tipo] }) : null
        page?.items.forEach((item) => note(context, "entries", item.id))
        overview.activeQuests.forEach((quest) => note(context, "entries", quest.id))
        return {
            campanha: overview.name,
            contagens,
            notasPessoais: sources.notes.length,
            missoesAtivas: overview.activeQuests.map((quest) => ({ titulo: quest.title, link: entryLink("quest", quest.id) })),
            ...(page ? { entradas: page.items.map(entrySummary), haMais: Boolean(page.next) } : {}),
        }
    },
})

/** Campos da situação sem o destino dos links internos: o alvo pode ser invisível ao leitor. */
const stateFields = (state: Pick<JournalStateDto, "scene" | "location" | "situation" | "pendingDecision">) => ({
    cena: withoutJournalLinks(state.scene),
    local: withoutJournalLinks(state.location),
    situacao: withoutJournalLinks(state.situation),
    decisaoAguardada: withoutJournalLinks(state.pendingDecision),
})

const stateTool = defineTool({
    ...common,
    name: "get_campaign_state",
    label: "Situação atual",
    description: "Situação atual publicada da campanha: cena, local, situação e a decisão aguardada.",
    input: z.strictObject({}),
    async execute(_input, context) {
        const viewer = await viewerOf(context)
        const state = await readState(viewer)
        return {
            ...stateFields(state),
            publicadaEm: state.publishedAt,
            ...(state.draft?.dirty ? { rascunhoDoMestre: stateFields(state.draft) } : {}),
        }
    },
})

const chronologyTool = defineTool({
    ...common,
    name: "get_campaign_timeline",
    label: "Linha do tempo",
    description: "O que aconteceu na campanha, sessão por sessão, da mais recente à mais antiga: acontecimentos, o que foi descoberto (como e por quem) e quem ou o que apareceu, com o `link` de cada item. `semSessao` traz o que não tem sessão definida. Use para perguntas sobre quando, em que ordem ou como algo foi descoberto.",
    input: z.strictObject({ continuarDe: z.string().regex(/^\d{1,6}$/).optional().describe("Campo `continuarDe` da resposta anterior, para ver as sessões mais antigas") }),
    async execute(input, context) {
        const viewer = await viewerOf(context)
        const page = await chronology(viewer, input.continuarDe ?? null, {
            onEntry: (doc) => noteBlocks(context, viewer, doc),
            onMoment: (ref) => context.journalRefs?.moments.add(ref),
            onSession: (session, published) => {
                const summary = published && summaryItem(published)
                if (published) noteItems(context, published.recordingId, summary ? [summary] : published.items.slice(0, 1))
                else if (session.shared && !viewer.owner) note(context, "recordings", session.shared)
            },
        })
        const item = (entry: ChronologyEntityDto) => {
            note(context, "entries", entry.id)
            return { tipo: JOURNAL_ENTRY_KIND_LABELS[entry.kind], titulo: entry.title, link: entryLink(entry.kind, entry.id) }
        }
        const groupOf = (group: ChronologyGroupDto) => ({
            acontecimentos: group.events.map((event) => ({
                ...item(event),
                ...(event.label ? { epoca: event.label } : {}),
                // O texto de uma época fica de fora: a referência do bloco revelado é a do texto de hoje.
                ...(event.shown === "today" && event.excerpt ? { trecho: event.excerpt } : {}),
                ...(event.master?.left ? { mestre: { jogadoresNaoVeem: event.master.left === "private" ? "só o mestre vê" : "ainda não aconteceu" } } : {}),
            })),
            descobertas: group.discoveries.map(({ entry, knowledge }) => ({ sobre: item(entry), ...knowledgeOf(context, knowledge) })),
            apareceram: group.entities.map(item),
        })
        return {
            sessoes: page.sessions.map((session) => ({ ...quando(session.session.startedAt, session.session.when), ...(session.title ? { titulo: session.title } : {}), ...(session.summary ? { resumo: session.summary.slice(0, 600) } : {}), ...(session.link ? { link: session.link } : {}), ...groupOf(session) })),
            ...(page.others ? { semSessao: groupOf(page.others) } : {}),
            continuarDe: page.next,
        }
    },
})

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const transcriptTool = defineTool({
    ...common,
    name: "search_campaign_transcripts",
    label: "Buscar nas transcrições",
    description: "Busca falas nas transcrições das sessões gravadas desta campanha que quem conversa pode abrir. Devolve o trecho, o horário e o `link` para ouvir a sessão naquele ponto.",
    input: z.strictObject({ consulta: z.string().trim().min(JOURNAL_LIMITS.queryMin).max(JOURNAL_LIMITS.queryMax) }),
    async execute(input, context) {
        const viewer = await viewerOf(context)
        const allowed = await sessions()
            .find(recordingFilter(viewer), { projection: { _id: 1, startedAt: 1 } })
            .sort({ startedAt: -1 })
            .limit(200)
            .toArray()
        const ready = new Set((await transcripts().find({ _id: { $in: allowed.map((row) => row._id) }, status: { $in: USABLE_TRANSCRIPT } }, { projection: { _id: 1 } }).toArray()).map((row) => row._id))
        const ids = allowed.filter((row) => ready.has(row._id)).map((row) => row._id)
        const term = normalizeSearch(input.consulta).trim()
        if (!ids.length || term.length < JOURNAL_LIMITS.queryMin) return { falas: [] }
        const rows = await lines()
            .find({ session: { $in: ids }, search: { $regex: escape(term) } })
            .sort({ at: -1, _id: -1 })
            .limit(12)
            .toArray()
        rows.forEach((row) => note(context, "recordings", row.session))
        return {
            falas: rows.map((row) => ({ sessao: row.session, quando: new Date(row.at).toISOString(), trecho: excerptAround(effectiveText(row), input.consulta), link: recordingLink(viewer.campaignId, row.session, row.at) })),
        }
    },
})

const SESSIONS_PAGE = 20
/** Só entra aqui o que vai na resposta: a referência é por item, e restringir um não redige o que não o usou. */
function noteItems(context: OpexToolContext, recordingId: string, items: AnalysisItem[]) {
    items.forEach((item) => note(context, "analyses", analysisRef(recordingId, item)))
    return items
}
const sessionHead = (campaignId: string, session: PublishedSession) => ({ id: session.recordingId, ...quando(session.startedAt, session.when), link: campaignRoutes.analysis(campaignId, session.recordingId) })
const featOf = ({ section, content }: AnalysisItem) => ({
    feito: content.title ?? "",
    jogadores: (content.members ?? []).map((member) => member.name),
    // O tempo de fala vem em milissegundos.
    ...(content.value === undefined ? {} : content.key === "speech" ? { minutos: Math.round(content.value / 60000) } : { valor: content.value }),
    ...(content.reason ?? content.criterion ? { motivo: content.reason ?? content.criterion } : {}),
    origem: section === "objective" ? "calculado com os dados da mesa" : "sugerido pela IA",
})

const sessionsTool = defineTool({
    ...common,
    name: "list_campaign_sessions",
    label: "Listar sessões analisadas",
    description: "Sessões desta campanha, gravadas ou registradas pelo mestre, com análise publicada, da mais recente à mais antiga: data, título, resumo curto, feitos por jogador e o `link` para citar. Use para perguntas sobre a última sessão, o histórico ou os feitos.",
    input: z.strictObject({ antesDe: z.iso.datetime().optional().describe("Campo `quando` da última sessão recebida, para ver as anteriores") }),
    async execute(input, context) {
        const viewer = await viewerOf(context)
        const before = input.antesDe ? Date.parse(input.antesDe) : Infinity
        const found = (await publishedSessions(viewer)).filter((session) => session.startedAt < before)
        // `haMais` depende da sessão seguinte.
        const next = found[SESSIONS_PAGE]
        if (next) noteItems(context, next.recordingId, next.items.slice(0, 1))
        return {
            sessoes: found.slice(0, SESSIONS_PAGE).map((session) => {
                const summary = session.items.find((item) => item.group === "recap" && item.section === "summary")
                const feats = session.items.filter((item) => item.group === "feat")
                // Sem resumo nem feitos, a sessão aparece por causa de outro item publicado.
                const used = [...(summary ? [summary] : []), ...feats]
                noteItems(context, session.recordingId, used.length ? used : session.items.slice(0, 1))
                return { ...sessionHead(viewer.campaignId, session), titulo: summary?.content.title ?? null, resumo: summary?.content.text?.slice(0, 600) ?? null, feitos: feats.map(featOf) }
            }),
            haMais: Boolean(next),
        }
    },
})

const analysisTool = defineTool({
    ...common,
    name: "get_campaign_session_analysis",
    label: "Ler análise da sessão",
    description: "Lê a análise publicada de uma sessão desta campanha pelo id (de list_campaign_sessions): resumo, decisões, descobertas, mistérios, ganchos, planos, análise dos personagens, feitos e destaques, com o `link` para citar. Itens com `natureza` são planos ou hipóteses, não fatos.",
    input: z.strictObject({ id: z.string().trim().min(1).max(64) }),
    async execute(input, context) {
        const viewer = await viewerOf(context)
        const [session] = await publishedSessions(viewer, [input.id])
        if (!session) throw new OpexToolError("Esta sessão não tem análise publicada.")
        const items = noteItems(context, session.recordingId, session.items)
        const texts = (group: AnalysisItem["group"], labels: Record<string, string>) =>
            items
                .filter((item) => item.group === group)
                .map(({ section, nature, content }) => ({
                    ...(labels[section] ? { secao: labels[section] } : {}),
                    ...(content.title ? { titulo: content.title } : {}),
                    ...(content.about ? { sobre: content.about } : {}),
                    texto: content.text ?? "",
                    ...(nature && nature !== "ocorreu" ? { natureza: natureLabels[nature] } : {}),
                }))
        return {
            ...sessionHead(viewer.campaignId, session),
            versao: session.version,
            resumo: texts("recap", recapSections),
            analise: texts("analysis", analysisSections),
            feitos: items.filter((item) => item.group === "feat").map(featOf),
            destaques: texts("highlight", {}),
        }
    },
})

const tools = [searchTool, getTool, listTool, stateTool, chronologyTool, transcriptTool, sessionsTool, analysisTool] as OpexToolDef<unknown>[]
/** Cada chamada do agente é uma consulta ao Diário, como a busca da tela. */
export const campaignJournalTools = tools.map((tool) => ({ ...tool, execute: (input: unknown, context: OpexToolContext) => measureCampaign("journal.consult", () => tool.execute(input, context)) }))

/** Bloco do prompt de sistema com a pessoa numa campanha (estável enquanto ela estiver lá). */
export function campaignJournalInstructions(campaignName: string, owner: boolean): string {
    return [
        "# Campanha aberta",
        `A pessoa está agora na campanha "${campaignName}" (lobby, mesa ou diário). Além das outras ferramentas, você tem as de consulta desta campanha: o diário, a situação atual, as análises publicadas das sessões e as transcrições das sessões gravadas.`,
        "- Perguntas sobre a história, os NPCs, os locais, as missões ou o que aconteceu na campanha: consulte essas ferramentas antes de responder. Nunca invente fatos, nomes, ids ou links.",
        "- Cite cada informação da campanha como [Título](link), usando exatamente o `link` devolvido pela ferramenta.",
        '- Se as ferramentas não trouxerem a informação, responda: "Não encontrei isso no diário da campanha."',
        "- Nas análises das sessões, o que vem com `natureza` é plano ou hipótese: nunca apresente como fato. Diga quando um feito foi sugerido pela IA.",
        "- `apresentadaComo` diz como a informação chegou à pessoa: trate rumor e crença como tal, nunca como fato confirmado.",
        "- No diário você só consulta: não narra, não joga, não decide pelo mestre e não promete alterar o diário.",
        owner ? "- Quem conversa é o mestre: as entradas que só ele vê aparecem marcadas (`soMestre`, `mestre.quemVe`), e `mestre.jogadoresLeemTextoAnterior` diz que os jogadores ainda leem outro texto. No texto, os blocos que começam com `[!segredo]` ou `[!revelar]` são só do mestre: avise sempre que usar algo deles. Deixe claro quando os jogadores não veem a fonte. `mestre.verdade` e `mestre.quemSabe` dizem se a informação é verdadeira e quem a recebeu. Das análises de sessões, você só lê o que já foi publicado." : "- Quem conversa é um jogador: você só enxerga o que o mestre liberou para ele. Não diga que outra pessoa sabe algo diferente nem que existe algo oculto.",
    ].join("\n")
}
