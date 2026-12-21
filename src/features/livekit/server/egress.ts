import mongoose from "mongoose"
import { setTimeout as pause } from "node:timers/promises"
import { getIntegration } from "@/lib/integrations/config"
import { deployment } from "@/lib/integrations/deployment"
import { deleteFile, getFileObject, headFile } from "@/lib/storage/s3"
import { config, type Config } from "./config"

// Uma única prova de mídia por implantação. O nome da sala permite recuperar
// até um StartTrackEgress aceito pelo SFU cuja resposta se perdeu.
export type Run = {
    _id: string
    id: string
    owner: string
    deadline: number
    capturing: boolean
    storage?: string
}
export const runs = () => mongoose.connection.collection<Run>("livekit_diagnostics")
export const identities = ["tone440", "tone880"]
export function testRoom(c: Config, r: Run) {
    if (c.instance !== r._id || !/^[-a-f0-9]{36}$/.test(r.id)) throw Error("Execução inválida.")
    return `${c.prefix}diagnostic:${r.id}`
}
const files = (r: Run) => identities.map((name) => `campaigns/diagnostics/livekit/${r._id}/${r.id}/${name}.ogg`)
export const client = (c: Config) => new c.sdk.EgressClient(c.internal, c.key, c.secret, { requestTimeout: 8 })
export async function stop(c: Config, r: Run) {
    const roomName = testRoom(c, r),
        egress = client(c)
    for (let i = 0; i < 15; i++) {
        const active = (await egress.listEgress({ roomName, active: true })).filter((e) => e.roomName === roomName)
        if (!active.length) return
        await Promise.allSettled(
            active.filter((e) => e.status !== c.sdk.EgressStatus.EGRESS_ENDING).map((e) => egress.stopEgress(e.egressId)),
        )
        await pause(500)
    }
    throw Error("Encerramento pendente.")
}
export async function cleanup(c: Config, r: Run) {
    const room = testRoom(c, r)
    if (r.capturing) await stop(c, r)
    if ((await c.rooms.listRooms([room])).some((x) => x.name === room)) await c.rooms.deleteRoom(room)
    if (r.storage) {
        if ((await getIntegration("storage_s3")).version !== r.storage) throw Error("Storage alterado.")
        await Promise.all(files(r).map((key) => deleteFile(key)))
    }
    await runs().deleteOne({ _id: r._id, id: r.id })
}
export async function recoverRuns() {
    const r = await runs().findOne({
        _id: deployment("livekit").instance,
        deadline: { $lte: Date.now() },
    })
    if (r) await cleanup(await config(), r)
}
export async function capture(c: Config, r: Run) {
    const roomName = testRoom(c, r),
        egress = client(c)
    const { values: s, version } = await getIntegration("storage_s3")
    if (!s.bucket || !s.accessKey || !s.secretKey || !s.endpoint) throw Error("Storage indisponível.")
    r.storage = version
    if (!(await runs().updateOne({ _id: r._id, id: r.id }, { $set: { storage: version } })).matchedCount) throw Error("Teste expirado.")
    const participants = await c.rooms.listParticipants(roomName)
    const ids: string[] = []
    const paths = files(r)
    try {
        for (const [i, name] of identities.entries()) {
            const track = participants
                .find((p) => p.identity === name)
                ?.tracks.find((t) => t.source === c.sdk.TrackSource.MICROPHONE && t.type === c.sdk.TrackType.AUDIO && !t.muted)
            if (!track || Date.now() >= r.deadline) throw Error("Faixa ausente.")
            ids.push((await egress.startTrackEgress(roomName, outputFor(c, s, paths[i]), track.sid)).egressId)
        }
        for (let i = 0; i < 20; i++) {
            const list = await egress.listEgress({ roomName })
            if (ids.every((id) => list.some((e) => e.egressId === id && e.status === c.sdk.EgressStatus.EGRESS_ACTIVE))) break
            if (i === 19 || Date.now() > r.deadline) throw Error("Captura indisponível.")
            await pause(500)
        }
        await pause(4000)
    } finally {
        await stop(c, r)
    }
    return validateCapture(c, r, ids)
}
export function outputFor(
    c: Config,
    s: {
        endpoint?: string
        bucket: string
        region: string
        accessKey?: string
        secretKey?: string
    },
    path: string,
) {
    if (!s.bucket || !s.accessKey || !s.secretKey || !s.endpoint) throw Error("Storage indisponível.")
    const endpoint =
        /^https?:\/\/(localhost|127\.0\.0\.1):9000\/?$/.test(s.endpoint) || s.endpoint.replace(/\/$/, "") === "https://s3.nandoburgos.dev"
            ? "http://minio:9000"
            : s.endpoint
    return new c.sdk.DirectFileOutput({
        filepath: path,
        disableManifest: true,
        output: {
            case: "s3",
            value: new c.sdk.S3Upload({
                endpoint,
                bucket: s.bucket,
                region: s.region,
                accessKey: s.accessKey,
                secret: s.secretKey,
                forcePathStyle: true,
            }),
        },
    })
}
async function validateCapture(c: Config, r: Run, ids: string[]) {
    const roomName = testRoom(c, r),
        egress = client(c),
        paths = files(r)
    const done = await egress.listEgress({ roomName })
    if (!ids.every((id) => done.some((e) => e.egressId === id && e.status === c.sdk.EgressStatus.EGRESS_COMPLETE)))
        throw Error("Captura incompleta.")
    return Promise.all(
        paths.map(async (key) => {
            const size = (await headFile(key)).contentLength
            if (!size || size > 1_000_000) throw Error("Objeto inválido.")
            const { body } = await getFileObject(key, { range: "bytes=0-999999" })
            const bytes = Buffer.from(await new Response(body).arrayBuffer())
            if (bytes.length !== size || bytes.toString("ascii", 0, 4) !== "OggS" || !bytes.includes("OpusHead"))
                throw Error("Áudio inválido.")
            return bytes.toString("base64")
        }),
    )
}
