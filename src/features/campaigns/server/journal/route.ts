import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { JOURNAL_ENTRY_KINDS, JOURNAL_BEING_STATUSES, JOURNAL_LIMITS, JOURNAL_QUEST_STATUSES } from "../../journal/constants"
import { journalBlockSchema, journalEntryInputSchema, journalHappenedSchema, journalNoteInputSchema, journalQuerySchema, journalStateInputSchema } from "../../journal/schema"
import { knowledgeCreateSchema, knowledgePreviewSchema, knowledgeRevokeSchema, knowledgeWriteSchema } from "../../journal/knowledge"
import { missing } from "../access"
import { changeBlock } from "./blocks"
import { chronology } from "./chronology"
import { createEntry, deleteEntry, getEntry, getEntryDraft, listEntries, listVersions, restoreVersion, setHappened, updateEntry } from "./entries"
import { attachmentFile, portraitFile, subjects } from "./files"
import { createKnowledge, deleteKnowledge, previewKnowledge, revokeKnowledge, updateKnowledge } from "./knowledge"
import { entryKnowledge } from "./knowledge-view"
import { searchMentions } from "./mentions"
import { presentSchema, revealSchema, withdrawSchema } from "../../journal/reveal"
import { hideMoments, readMoments } from "./moments"
import { createNote, deleteNote, getNote, listNotes, updateNote } from "./notes"
import { entryPreview } from "./preview"
import { gallery, searchJournal, summary } from "./search"
import { presentDocument, readReveal, reveal, withdraw } from "./reveal"
import { publishState, readState, saveStateDraft } from "./state"
import { requireOwnView, viewAs } from "./view-as"
import { loadViewer } from "./visibility"
import { readRecollection } from "../conclusion/recollection"
import { measureCampaign } from "../telemetry"

/**
 * `/api/campaigns/[id]/journal/[[...path]]` (DND-102). Fronteira: `campaigns.play` + vínculo ativo; escritas do mestre
 * exigem a propriedade da campanha (o `*` do Perfix não dá poder de mestre), campanha ativa, `X-Operation` (UUID) e
 * `If-Match` (revisão). `?as=<vínculo>` lê como aquele jogador (só o mestre, só GET). Respostas `no-store`.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })

const kindSchema = z.enum(JOURNAL_ENTRY_KINDS)
const statusSchema = z.enum([...JOURNAL_QUEST_STATUSES, ...JOURNAL_BEING_STATUSES])

async function journalAccount() {
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca lê nem escreve o diário de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    return account
}

export const journalRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second, third, fourth, fifth] = path
    const method = req.method
    const account = await journalAccount()
    const query = req.nextUrl.searchParams
    const as = query.get("as")
    requireOwnView(method, as)
    const viewer = await viewAs(await loadViewer(params.id, account.id), as)
    const campaignId = viewer.campaignId
    const kinds = () => (query.get("kind") ?? "").split(",").filter(Boolean).map((kind) => kindSchema.parse(kind))
    const operation = () => z.uuid().parse(req.headers.get("X-Operation"))
    const revision = () => z.coerce.number().int().nonnegative().parse(req.headers.get("If-Match"))
    const body = async () => (await req.json().catch(() => null)) ?? {}
    const recheck = async () => viewAs(await loadViewer(campaignId, (await journalAccount()).id), as)
    if (path.length > 5) throw missing()

    try {
        if (first === "summary" && !second && method === "GET") return reply(await summary(viewer))
        if (first === "chronology" && !second && method === "GET") return reply(await chronology(viewer, query.get("cursor")))
        if (first === "gallery" && !second && method === "GET") return reply(await gallery(viewer))
        // Recordação (DND-173): os textos do final que esta pessoa pode ler.
        if (first === "recollection" && !second && method === "GET") return reply(await readRecollection(viewer))
        if (first === "subjects" && !second && method === "GET") return reply(await subjects(viewer))
        // O `@` do editor (DND-125): vazio traz as mais recentes.
        if (first === "mentions" && !second && method === "GET") return reply(await searchMentions(viewer, (query.get("q") ?? "").slice(0, JOURNAL_LIMITS.queryMax), kinds()))
        if (first === "search" && !second && method === "GET") {
            const q = journalQuerySchema.safeParse(query.get("q") ?? "")
            if (!q.success) throw new DomainError(400, q.error.issues[0]?.message ?? "Busca inválida.")
            const limit = z.coerce.number().int().positive().max(JOURNAL_LIMITS.searchMax).parse(query.get("limit") ?? JOURNAL_LIMITS.searchGroup)
            const offset = z.coerce.number().int().nonnegative().parse(query.get("offset") ?? 0)
            return reply(await measureCampaign("journal.consult", () => searchJournal(viewer, q.data, limit, undefined, offset)))
        }
        if (first === "state" && method === "GET" && !second) return reply(await readState(viewer))
        if (first === "state" && method === "PUT" && !second) return reply(await saveStateDraft(campaignId, account.id, revision(), journalStateInputSchema.parse(await body())))
        if (first === "state" && second === "publish" && method === "POST" && !third) return reply(await publishState(campaignId, account.id, revision()))

        if (first === "notes") {
            if (!second && method === "GET") return reply(await listNotes(viewer, query.get("cursor")))
            if (second && !third && method === "GET") return reply(await getNote(viewer, second))
            if (!second && method === "POST") return reply(await createNote(campaignId, account.id, operation(), journalNoteInputSchema.parse(await body())), 201)
            if (second && !third && method === "PATCH") return reply(await updateNote(campaignId, account.id, second, revision(), journalNoteInputSchema.parse(await body())))
            if (second && !third && method === "DELETE") return reply(await deleteNote(campaignId, account.id, second, revision()))
            throw missing()
        }

        if (first === "entries") {
            if (!second) {
                if (method === "GET") {
                    const status = query.get("status") ? statusSchema.parse(query.get("status")) : null
                    return reply(await listEntries(viewer, { kinds: kinds(), status, cursor: query.get("cursor") }))
                }
                if (method === "POST") return reply(await createEntry(campaignId, account.id, operation(), journalEntryInputSchema.parse(await body())), 201)
                throw missing()
            }
            if (!third) {
                if (method === "GET") return reply(await getEntry(viewer, second))
                if (method === "PATCH") return reply(await updateEntry(campaignId, account.id, second, revision(), journalEntryInputSchema.parse(await body())))
                if (method === "DELETE") return reply(await deleteEntry(campaignId, account.id, second, revision()))
                throw missing()
            }
            if (third === "draft" && !fourth && method === "GET") return reply(await getEntryDraft(viewer, second))
            if (third === "preview" && !fourth && method === "GET") return reply(await entryPreview(viewer, second))
            if (third === "blocks" && !fourth && method === "POST") return reply(await changeBlock(campaignId, account.id, second, revision(), journalBlockSchema.parse(await body())))
            if (third === "happened" && !fourth && method === "POST") return reply(await setHappened(campaignId, account.id, second, revision(), journalHappenedSchema.parse(await body()).happened))
            // Documentos (DND-138): o que muda é só quem lê.
            if (third === "reveal" && !fourth && method === "GET") return reply(await readReveal(viewer, second))
            if ((third === "reveal" || third === "withdraw" || third === "present") && !fourth && method === "POST") {
                if (third === "reveal") {
                    const { to, present } = revealSchema.parse(await body())
                    await reveal(campaignId, account.id, second, revision(), to, present)
                } else if (third === "withdraw") await withdraw(campaignId, account.id, second, revision(), withdrawSchema.parse(await body()).from)
                else await presentDocument(viewer, second, presentSchema.parse(await body()).to)
                return reply(await readReveal(await recheck(), second))
            }
            // O que se sabe sobre a entrada (DND-142): o registro completo é só do mestre.
            if (third === "knowledge") {
                if (!fourth && method === "GET") return reply(await entryKnowledge(viewer, second))
                if (!fourth && method === "POST") {
                    const { knowledge, release, clue } = knowledgeCreateSchema.parse(await body())
                    return reply(await createKnowledge(campaignId, account.id, second, operation(), knowledge, release, clue), 201)
                }
                if (fourth === "preview" && !fifth && method === "POST") {
                    const { knowledge, memberId } = knowledgePreviewSchema.parse(await body())
                    return reply(await previewKnowledge(viewer, second, knowledge, memberId))
                }
                if (!fourth) throw missing()
                const target = () => ({ entryId: second, id: fourth, revision: revision(), operation: operation() })
                if (!fifth && method === "PATCH") {
                    const { knowledge, release } = knowledgeWriteSchema.parse(await body())
                    return reply(await updateKnowledge(campaignId, account.id, target(), knowledge, release))
                }
                if (!fifth && method === "DELETE") return reply(await deleteKnowledge(campaignId, account.id, target()))
                if (fifth === "revoke" && method === "POST") return reply(await revokeKnowledge(campaignId, account.id, target(), knowledgeRevokeSchema.parse(await body()).from))
                throw missing()
            }
            if (third === "moments" && !fourth && method === "GET") return reply(await readMoments(viewer, second))
            if (third === "moments" && fourth === "hide" && !fifth && method === "POST") return reply(await hideMoments(campaignId, account.id, second))
            if (third === "versions" && !fourth && method === "GET") return reply(await listVersions(viewer, second))
            if (third === "versions" && fourth && fifth === "restore" && method === "POST") return reply(await restoreVersion(campaignId, account.id, second, z.coerce.number().int().positive().parse(fourth), revision()))
            if (third === "attachments" && fourth && !fifth && method === "GET") return await attachmentFile(viewer, second, fourth, query.get("thumbnail") === "1", recheck)
            if (third === "portrait" && !fourth && method === "GET") return await portraitFile(viewer, second, recheck)
        }
        throw missing()
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.message && !error.issues[0].message.startsWith("Invalid") ? error.issues[0].message : "Confira os dados e tente novamente.")
        logger.warn({ err: error, method, section: first }, "Falha no diário da campanha")
        throw new DomainError(502, "Diário indisponível. Tente novamente.")
    }
})
