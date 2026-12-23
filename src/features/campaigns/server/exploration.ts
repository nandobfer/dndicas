import { deflateRawSync, inflateRawSync } from "node:zlib"
import { createHash } from "node:crypto"
import type { ClientSession } from "mongoose"
import { Memories, Parts } from "../models/exploration"
import { TableOps } from "../models/table-operations"
import { emptyMask, mark, merge, type Masks } from "../exploration/mask"
import type { FogCommand, Manifest } from "../exploration/schema"
import type { Ambient } from "../vision/schema"
import { rasterShape } from "../exploration/geometry"
import { changed, loadBarriers, type Scope } from "./barrier-scenes"
import { floorsOf } from "./floors/access"
import { snapshot } from "./maps"
import { roomScene, type RoomScene } from "./realtime/vision-scene"
import { rasterVisibility } from "../vision/raster"
import type { Perspective } from "./vision-projection"
import type { Grid } from "../maps/schema"

type Source = { mapId: string; mapVersionId: string }
type Identity = Scope & { assetId: string; memberId: string }
export function unpack(data?: Buffer) {
    return data?.length ? inflateRawSync(data, { maxOutputLength: 8192 }) : emptyMask()
}
export function pack(data: Buffer) {
    return data.some(Boolean) ? deflateRawSync(data, { level: 1 }) : Buffer.alloc(0)
}

/** O bloco pode ter algum ponto visto. Os demais nem são calculados. */
function reached(view: Perspective, x: number, y: number, size: number) {
    const touches = ({ origin, radius }: { origin: Perspective["observers"][number]["origin"]; radius: number }) =>
        origin.x + radius >= x && origin.x - radius < x + size && origin.y + radius >= y && origin.y - radius < y + size
    const observers = view.observers.filter(touches)
    return !!observers.length && (!!view.base || observers.some((o) => o.dark) || view.lights.some(touches))
}
export function discover(view: Perspective, width: number, height: number) {
    const result: Masks = new Map()
    for (let y = 0; y < height; y += 256)
        for (let x = 0; x < width; x += 256) {
            if (!reached(view, x, y, 256)) continue
            const w = Math.min(256, width - x),
                h = Math.min(256, height - y)
            const { mask } = rasterVisibility(view, [x, y, w, h])
            if (!mask.some(Boolean)) continue
            const bits = emptyMask()
            for (let i = 0; i < mask.length; i++) if (mask[i]) mark(bits, Math.floor(i / w) * 256 + (i % w))
            result.set(`${x}:${y}`, bits)
        }
    return result
}

// Todas as escritas compartilham o bloqueio da campanha e a transação do comando.
export async function applyMasks(identity: Identity, action: FogCommand["action"] | "discover", masks: Masks, session: ClientSession) {
    if (!masks.size && action !== "reset") return
    const state = (await Memories.findOne(identity).session(session)) ?? new Memories({ ...identity, generation: 0, revision: 0 })
    const explorationId = String(state._id),
        generation = state.generation,
        revision = state.revision + 1
    if (action === "reset") {
        await Parts.deleteMany({ explorationId }, { session })
        state.generation++
    } else {
        const coords = [...masks.keys()].map((key) => {
            const [x, y] = key.split(":").map(Number)
            return { x, y }
        })
        const existing = await Parts.find({ explorationId, generation, $or: coords }).session(session)
        const byKey = new Map(existing.map((t) => [`${t.x}:${t.y}`, t]))
        const writes = []
        for (const { x, y } of coords) {
            const key = `${x}:${y}`,
                old = byKey.get(key),
                bits = masks.get(key)!
            const automatic = unpack(old?.automatic),
                manual = unpack(old?.manual)
            const a = action !== "reveal" && merge(automatic, bits, action === "hide")
            const m = action !== "discover" && merge(manual, bits, action === "hide")
            if (!a && !m) continue
            const filter = { explorationId, generation, x, y }
            writes.push(
                !automatic.some(Boolean) && !manual.some(Boolean)
                    ? { deleteOne: { filter } }
                    : {
                          updateOne: {
                              filter,
                              update: { $set: { automatic: pack(automatic), manual: pack(manual), revision } },
                              upsert: true,
                          },
                      },
            )
        }
        if (!writes.length) return
        await Parts.bulkWrite(writes, { session })
    }
    if (action === "hide") state.hiddenAt = revision
    state.revision = revision
    state.updatedAt = new Date()
    await state.save({ session })
}
export async function forget(filter: Scope | { campaignId: string; memberId: string }, session: ClientSession) {
    const ids = await Memories.distinct("_id", filter).session(session)
    if (!ids.length) return
    await Parts.deleteMany({ explorationId: { $in: ids.map(String) } }, { session })
    await Memories.deleteMany(filter, { session })
}
export async function explore(scope: Scope, source: Source, scene: RoomScene, session: ClientSession, cmd?: FogCommand) {
    const { members, ambient, stamp } = scene
    if (!cmd && (!ambient.persistent || !members.length)) return
    const { asset } = await snapshot(scope.campaignId, source.mapId, source.mapVersionId, session)
    const { width, height } = asset,
        assetId = String(asset._id)
    const save = (memberId: string, action: FogCommand["action"] | "discover", masks: Masks) =>
        applyMasks({ ...scope, assetId, memberId }, action, masks, session)
    if (!cmd) {
        for (const id of ambient.shared ? members.slice(0, 1) : members)
            await save(ambient.shared ? "shared" : id, "discover", discover(scene.view(id), width, height))
        return
    }
    // Alterações alheias à mesa (ex.: combate) também incrementam a campanha.
    if (
        cmd.stamp !== stamp ||
        cmd.revision >= scene.sequence ||
        (cmd.revision < scene.sequence - 1 &&
            (await TableOps.exists({ ...scope, kind: "exploration", sequence: { $gt: cmd.revision, $lt: scene.sequence } }).session(
                session,
            )))
    )
        throw changed()
    const { target, action } = cmd
    if (!["shared", "players", "all", ...members].includes(target)) throw changed()
    let masks: Masks = new Map()
    if (action !== "reset") {
        if (
            !ambient.manualFog ||
            target === "all" ||
            ambient.shared !== (target === "shared") ||
            cmd.shape.points.some((p) => p.x > width || p.y > height)
        )
            throw changed()
        masks = rasterShape(cmd.shape, width, height)
        if (!masks.size) throw changed()
    }
    for (const id of target === "all" ? [...members, "shared"] : target === "players" ? members : [target]) await save(id, action, masks)
}
/** Alterações comuns a toda a mesa (vínculo, controle, permissões) valem para cada andar publicado. */
export async function exploreFloors(campaign: Parameters<typeof floorsOf>[0] & { _id: unknown }, session: ClientSession) {
    for (const floor of floorsOf(campaign)) await exploreActive(String(campaign._id), floor, session)
}
export async function exploreActive(
    campaignId: string,
    active: (Source & { sceneId: string; grid?: Grid }) | null | undefined,
    session: ClientSession,
) {
    if (!active?.grid) return
    const scope = { campaignId, sceneId: active.sceneId }
    if ((await loadBarriers(scope, session)).live.ambient?.persistent)
        await explore(scope, active, await roomScene(scope, active.grid, 0, 0, 0, session), session)
}
export async function memoryFor(
    scope: Scope,
    source: Source,
    ambient: Ambient,
    member: string,
    version: number,
    access: number,
    session?: ClientSession,
    keys?: string[],
) {
    const { asset } = await snapshot(scope.campaignId, source.mapId, source.mapVersionId, session)
    const identity = { ...scope, assetId: String(asset._id), memberId: ambient.shared ? "shared" : member }
    const state = await Memories.findOne(identity)
        .session(session ?? null)
        .lean()
    const filter = { explorationId: String(state?._id), generation: state?.generation ?? 0 }
    const manifest: Manifest = {
        scope: createHash("sha256")
            .update(
                JSON.stringify([
                    identity,
                    state?.generation ?? 0,
                    state?.hiddenAt,
                    version,
                    access,
                    member,
                    !!ambient.manualFog,
                    !!ambient.persistent,
                ]),
            )
            .digest("hex"),
        revision: state?.revision ?? 0,
        parts: {},
    }
    if (state)
        for (const row of await Parts.find({
            ...filter,
            ...(keys
                ? {
                      $or: keys.map((key) => {
                          const [x, y] = key.split(":").map(Number)
                          return { x, y }
                      }),
                  }
                : {}),
            ...(ambient.manualFog && ambient.persistent ? {} : { [ambient.persistent ? "automatic" : "manual"]: { $ne: Buffer.alloc(0) } }),
        })
            .select("x y revision")
            .session(session ?? null)
            .lean())
            manifest.parts[`${row.x}:${row.y}`] = row.revision
    return { manifest, filter, asset }
}
