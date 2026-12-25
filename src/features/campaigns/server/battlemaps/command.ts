import { createHash } from "node:crypto"
import { z } from "zod"
import { recordAudit } from "@/lib/db"
import { Versions } from "../../models/battlemaps"
import { MapAssets, MapVersions } from "../../models/maps"
import type { Draft } from "../../battlemaps/schema"
import { missing, requireCampaignOwner } from "../access"
import { requestDistribution } from "../cast/distribution/request"
import { discardAsset } from "../map-assets"
import { conflict, denied, mutate, type Actor } from "../media/access"
import { countRequest } from "../preparation-telemetry"
import { liveSceneMeter } from "../attempt-meter"
import { announceEdit } from "../scene-notice"
import { configuration, reserve } from "./jobs"
import { notifyBattlemaps } from "./realtime"
import { recover } from "./recovery"
import { applyToScene, approve, create, describe, edit, invalid, refreshSceneBase, save } from "./service"

export interface BattlemapCommand {
    /** Ausente ao criar. */
    id?: string
    cmd: string
    revision: number
    accessVersion: number
    operation: string
    input: unknown
}
/** Planta: o mestre autorizou uma chamada a mais se ela vier com erro. Sem o campo, não há autorização. */
const repair = z.object({ repair: z.boolean().optional() })
/** Uma ação sobre o rascunho. Repetir a mesma operação devolve o que ela já fez, sem pagar outra geração. */
export async function command(a: Actor, { id, cmd, revision, accessVersion, operation, input }: BattlemapCommand): Promise<Draft> {
    const { campaignId, userId: owner } = a
    const scope = { campaignId, owner }
    const signature = createHash("sha256")
            .update(JSON.stringify([id, cmd, revision, accessVersion, input]))
            .digest("hex")
    const stage = z.enum(["plan", "image", "detect", "review"]).safeParse(cmd).data
    const config = stage && !(await Versions.exists({ ...scope, operation })) ? await configuration(stage) : null
    let applied: Awaited<ReturnType<typeof applyToScene>> | undefined
    // Só conta como atualização da mesa o battlemap aplicado a uma cena que está nela.
    const measure = liveSceneMeter(() => cmd === "apply" && !!applied?.live)
    const attempt = mutate(a, async (session) => {
        const campaign = await requireCampaignOwner(campaignId, owner, session)
        if (accessVersion !== campaign.accessVersion) throw denied()
        const old = await Versions.findOne({ ...scope, operation }).session(session)
        if (old) {
            if (old.signature !== signature) throw conflict()
            return { data: old.data, repeat: true, cleanup: undefined }
        }
        const data = id
            ? (
                  await Versions.findOne({ ...scope, id })
                      .sort({ revision: -1 })
                      .session(session)
              )?.data
            : await create(a, input, session)
        if (!data) throw missing()
        if (data.job || data.revision !== revision) throw conflict()
        delete data.error
        delete data.failure
        let cleanup: string | undefined
        if (stage && config) await reserve(a, data, stage, operation, accessVersion, config, session, repair.safeParse(input).data?.repair)
        else
            switch (cmd) {
                case "create":
                    break
                case "edit":
                    edit(data, input)
                    break
                case "describe":
                    describe(data, input)
                    break
                case "approve":
                    approve(data)
                    break
                case "discard":
                    if (data.lastSaved && JSON.stringify(data.accepted) === JSON.stringify(data.current)) data.accepted = data.lastSaved
                    if (!data.accepted) throw invalid()
                    if (
                        !data.upload &&
                        data.current.asset &&
                        data.accepted.asset !== data.current.asset &&
                        !(await MapVersions.exists({ campaignId, assetId: data.current.asset }).session(session))
                    ) {
                        const abandoned = await MapAssets.updateOne(
                            { _id: data.current.asset, campaignId, state: "ready" },
                            { state: "pending" },
                            { session },
                        )
                        if (abandoned.modifiedCount) cleanup = data.current.asset
                    }
                    data.current = data.accepted
                    delete data.saved
                    if (data.lastSaved && JSON.stringify(data.lastSaved) === JSON.stringify(data.current)) data.saved = data.revision + 1
                    break
                case "save":
                    await save(data, a, operation, session)
                    break
                case "refresh-base":
                    await refreshSceneBase(data, input, session, a)
                    break
                case "apply":
                    applied = await applyToScene(data, input, a, operation, signature, session)
                    break
                default:
                    throw missing()
            }
        data.revision++
        await new Versions({ ...scope, id: data.id, operation, signature, revision: data.revision, data }).save({ session })
        return { data, repeat: false, cleanup }
    })
    const { data, repeat, cleanup } = await measure(attempt, (value) => value.repeat)
    if (cleanup) await discardAsset(cleanup)
    if (data.job) await recover(a, data.job)
    if (!repeat) {
        if (stage) countRequest("battlemap.run")
        await notifyBattlemaps(campaignId, owner)
        await recordAudit({
            userId: owner,
            entidade: "Battlemap",
            entidadeId: data.id,
            acao: "ATUALIZAR",
            depois: {
                campaignId,
                operation,
                action: cmd,
                revision: data.revision,
                ...(cmd === "approve" && data.current.approval ? { approval: data.current.approval } : {}),
            },
        })
        if (applied) await announceEdit(campaignId, owner, applied.sceneId, applied)
        if (cmd === "apply") await requestDistribution(campaignId, owner)
    }
    return data
}
