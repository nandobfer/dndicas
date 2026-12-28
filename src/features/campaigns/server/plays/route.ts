import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { playAdaptSchema, playUndoSchema } from "../../play/adapt-schema"
import { closingSchema, manualPlaySchema, planLinkSchema, playEndSchema } from "../../play/closing-schema"
import { clueSchema, currentSchema, noteAddSchema, noteEditSchema, operationAgeSchema, paceClockSchema, paceDismissSchema, paceSettingsSchema, playStartSchema, sceneMarkSchema } from "../../play/schema"
import type { PlayCommand } from "../../play/types"
import { missing } from "../access"
import { loadMaster, requireWritable } from "../materials/access"
import { adaptPlay, dismissAlert, readAdapt, undoAdapt } from "./adapt"
import { analyzePlay, linkPlan, readClosing, registerPlay, saveClosing } from "./closing"
import { adoptScript, applyToPlay, endPlay, linkRecording, playOnTable, startPlay, unlinkRecording } from "./commands"
import { readCurrentScript, readPlay, readPlays, readPlayState } from "./queries"

/**
 * `/api/campaigns/[id]/plays/[[...path]]` (DND-131). A partida é do mestre: `campaigns.play`, vínculo ativo e propriedade da campanha em
 * toda chamada (o `*` do Perfix não dá acesso). `X-Operation` identifica o comando, `If-Match` leva a revisão do item que muda e
 * `X-Operation-Age`, há quantos milissegundos ele foi dado.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()

export const playsRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second, third] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre a partida de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    const body = () => req.json().catch(() => null)

    try {
        if (path.length > 3) throw missing()
        if (req.method === "GET") {
            if (!first) return reply(await readPlays(master))
            if (second === "closing" && !third) {
                const selected = closingSchema.shape.shared.parse(req.nextUrl.searchParams.getAll("shared"))
                return reply(await readClosing(master, uuid.parse(first), selected))
            }
            if (second === "adapt" && !third) return reply(await readAdapt(master, uuid.parse(first)))
            if (second) throw missing()
            if (first === "script") return reply(await readCurrentScript(master, uuid.parse(req.nextUrl.searchParams.get("session"))))
            return reply(await readPlay(master, uuid.parse(first)))
        }
        requireWritable(master)
        const operation = uuid.parse(req.headers.get("X-Operation"))
        const revision = () => z.coerce.number().int().min(0).parse(req.headers.get("If-Match") ?? undefined)
        if (!first) {
            if (req.method !== "POST") throw missing()
            return reply(await readPlay(master, await startPlay(master, playStartSchema.parse(await body()).sessionId, operation)), 201)
        }
        if (first === "manual" && !second && req.method === "POST") return reply(await readClosing(master, await registerPlay(master, manualPlaySchema.parse(await body()), operation)), 201)
        const id = uuid.parse(first)
        const age = operationAgeSchema.parse(req.headers.get("X-Operation-Age") ?? 0)
        const route = [req.method, second, third && "*"].filter(Boolean).join(" ")
        if (route === "POST current") {
            const { activate, ...input } = currentSchema.parse(await body())
            const current = { type: "current" as const, ...input, revision: revision() }
            await (activate ? playOnTable(master, id, operation, current, activate) : applyToPlay(master, id, operation, current, age))
            return reply(await readPlayState(master, id))
        }
        const command = async (): Promise<PlayCommand | null> => {
            if (route === "POST scenes *") return { type: "scene", sceneId: uuid.parse(third), ...sceneMarkSchema.parse(await body()), revision: revision() }
            if (route === "POST clues *") return { type: "clue", blockId: uuid.parse(third), ...clueSchema.parse(await body()), revision: revision() }
            if (route === "POST notes") return { type: "note-add", ...noteAddSchema.parse(await body()) }
            if (route === "PATCH notes *") return { type: "note-edit", id: uuid.parse(third), ...noteEditSchema.parse(await body()), revision: revision() }
            if (route === "DELETE notes *") return { type: "note-remove", id: uuid.parse(third), revision: revision() }
            if (route === "POST pace *" && third === "clock") return { type: "pace-clock", ...paceClockSchema.parse(await body()), revision: revision() }
            if (route === "POST pace *" && third === "settings") return { type: "pace-set", settings: paceSettingsSchema.parse(await body()), revision: revision() }
            if (route === "POST pace *" && third === "dismiss") return { type: "pace-dismiss", ...paceDismissSchema.parse(await body()) }
            return null
        }
        const change = await command()
        if (change) {
            await (change.type === "pace-dismiss" ? dismissAlert(master, id, operation, change, age) : applyToPlay(master, id, operation, change, age))
            return reply(await readPlayState(master, id))
        }
        if (route === "POST closing") await saveClosing(master, id, closingSchema.parse(await body()), revision(), operation)
        else if (route === "POST plan") await linkPlan(master, id, planLinkSchema.parse(await body()).sessionId, operation)
        else if (route === "POST analyze") await analyzePlay(master, id, operation)
        if (route === "POST closing" || route === "POST plan" || route === "POST analyze") return reply(await readClosing(master, id))
        if (route === "POST script") await adoptScript(master, id, operation)
        else if (route === "POST adapt") await adaptPlay(master, id, operation, playAdaptSchema.parse(await body()))
        else if (route === "POST adapt *" && third === "undo") await undoAdapt(master, id, operation, playUndoSchema.parse(await body()))
        else if (route === "POST end") {
            await endPlay(master, id, operation, playEndSchema.parse((await body()) ?? {}).closing)
        }
        else if (route === "POST recordings *") await linkRecording(master, id, uuid.parse(third), operation)
        else if (route === "DELETE recordings *") await unlinkRecording(master, id, uuid.parse(third), operation)
        else throw missing()
        return reply(await readPlay(master, id))
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar o roteiro ou uma anotação do mestre.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: second ?? first }, "Falha na partida")
        throw new DomainError(502, "O escudo está indisponível. Tente novamente.")
    }
})
