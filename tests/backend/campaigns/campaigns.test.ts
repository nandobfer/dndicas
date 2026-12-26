import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { getCampaignDetail, listMyCampaigns } from "@/features/campaigns/server/dto"
import { createCampaign, archiveCampaign, updateCampaign } from "@/features/campaigns/server/campaigns"
import { inviteLink, joinByInvite, previewInvite, rotateInvite } from "@/features/campaigns/server/invites"
import { removeMember, setMyColor } from "@/features/campaigns/server/members"
import { changeCover, readCover } from "@/features/campaigns/server/covers"
import { isPrivateUploadKey } from "@/lib/storage/public-proxy"
import { campaignsPresenceChannel, campaignsUserChannel } from "@/lib/pusher/channel-names"
import { AccessRole, AccessAudit } from "@/features/perfix/server/models"
import { grantCampaignsPlay } from "@/lib/db/migrations/grant-campaigns-play"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { DomainError } from "@/lib/api/route"
import { closers } from "@/features/hocuspocus/server/lifecycle"
import { collect, outcomes } from "../telemetry/signals"
import * as campaigns from "@/app/api/campaigns/route"
import * as detail from "@/app/api/campaigns/[id]/route"
import { GET as presence } from "@/app/api/campaigns/[id]/presence/route"
import * as invite from "@/app/api/campaigns/[id]/invite/route"
import * as join from "@/app/api/campaigns/invites/[token]/route"
import * as cover from "@/app/api/campaigns/[id]/cover/route"
import { PATCH as color } from "@/app/api/campaigns/[id]/members/me/color/route"
import { DELETE as remove } from "@/app/api/campaigns/[id]/members/[memberId]/route"
import { POST as archive } from "@/app/api/campaigns/[id]/archive/route"
import { POST as leave } from "@/app/api/campaigns/[id]/leave/route"
import { POST as authorize } from "@/app/api/pusher/auth/route"

const mock = vi.hoisted(() => ({ audit: vi.fn(), publish: vi.fn(), upload: vi.fn(), erase: vi.fn(), sign: vi.fn(() => ({ auth: "ok" })) }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: mock.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: mock.publish }))
const brokerGet = vi.fn()
vi.mock("@/lib/pusher/server", () => ({ getPusherServer: async () => ({ authorizeChannel: mock.sign }), getRawPusherServer: async () => ({ get: brokerGet }) }))
vi.mock("@/features/opex-agent/server/anonymous", () => ({ readAnonymousId: async () => null }))
const calls = vi.hoisted(() => vi.fn(async (_campaign?: string) => {}))
vi.mock("@/features/livekit/server/recovery", async (original) => ({ ...(await original<object>()), review: calls }))
vi.mock("@/lib/storage/s3", () => ({
    uploadFile: mock.upload,
    deleteFile: mock.erase,
    getFileObject: async () => ({ body: "image", contentType: "image/png" }),
}))
vi.mock("@/features/auth/server/actor", () => ({
    getActor: async () => actor,
    requirePermissionActor: async (key: string) => {
        if (!actor) throw new DomainError(401, "Entre")
        if (!actor.permissions.includes(key) && !actor.permissions.includes("*")) throw new DomainError(403, "Sem acesso")
        return actor
    },
}))

const oid = () => new mongoose.Types.ObjectId().toString()
const owner = oid(),
    player = oid(),
    other = oid()
let actor: { id: string; permissions: string[] } | null
let repl: MongoMemoryReplSet
beforeAll(async () => {
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri(), { dbName: "human_campaigns_test" })
    await Promise.all([ensureCampaignIndexes(), AccessRole.init(), AccessAudit.init()])
    await mongoose.connection
        .collection("users")
        .insertMany([owner, player, other].map((id, i) => ({ _id: new mongoose.Types.ObjectId(id), username: `user${i}`, email: `user${i}@example.com`, name: ["Ana", "Bia", "Caio"][i] })))
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
beforeEach(() => {
    vi.clearAllMocks()
    actor = { id: owner, permissions: ["campaigns.play"] }
})
const create = () => createCampaign({ name: "Ilha" }, owner)
const request = (body: unknown) => new NextRequest("http://localhost/api/campaigns", { method: "POST", body: JSON.stringify(body) })
const params = (id: string) => ({ params: Promise.resolve({ id }) })
async function setup() {
    const { id } = await create()
    const { token } = await rotateInvite(id, owner)
    return { id, token }
}
async function subscribe(channel_name: string) {
    return (
        await authorize(new NextRequest("http://localhost/api/pusher/auth", { method: "POST", body: new URLSearchParams({ channel_name, socket_id: "1.2" }) }))
    ).status
}

it("protege todos os handlers e recusa identidade e papel enviados pelo cliente", async () => {
    for (const handler of [
        campaigns.GET,
        campaigns.POST,
        detail.GET,
        presence,
        detail.PATCH,
        invite.GET,
        invite.POST,
        join.GET,
        join.POST,
        cover.GET,
        cover.DELETE,
        cover.POST,
        color,
        remove,
        archive,
        leave,
    ]) {
        actor = null
        expect((await handler(request({}), { params: Promise.resolve({} as never) })).status).toBe(401)
        actor = { id: player, permissions: ["maddox.play"] }
        expect((await handler(request({}), { params: Promise.resolve({} as never) })).status).toBe(403)
    }
    actor = { id: owner, permissions: ["campaigns.play"] }
    expect((await campaigns.POST(request({ name: "Ilha", ownerId: other }), { params: Promise.resolve({}) })).status).toBe(400)
    const response = await campaigns.POST(request({ name: "Ilha" }), { params: Promise.resolve({}) })
    expect(response.status).toBe(201)
    const { data } = await response.json()
    expect(data).toMatchObject({ system: "dnd", ownerName: "Ana", members: [{ role: "owner", userId: owner }] })
    expect((await detail.PATCH(request({ role: "owner" }), params(data.id))).status).toBe(400)
    expect((await detail.GET(request({}), params("inválido"))).status).toBe(404)
    expect((await color(request({ primaryColor: "#123456", userId: player }), params(data.id))).status).toBe(400)
    expect((await color(request({ primaryColor: "blue" }), params(data.id))).status).toBe(400)
    await color(request({ primaryColor: "#AaBbcC" }), params(data.id))
    expect((await getCampaignDetail(data.id, owner)).me.primaryColor).toBe("#aabbcc")
})

it("reverte criação parcial sem notificar ou auditar", async () => {
    const count = await CampaignModel.countDocuments()
    vi.spyOn(MemberModel.prototype, "save").mockRejectedValueOnce(new Error("interrupção"))
    await expect(create()).rejects.toThrow("interrupção")
    vi.restoreAllMocks()
    expect(await CampaignModel.countDocuments()).toBe(count)
    expect(mock.publish).not.toHaveBeenCalled()
    expect(mock.audit).not.toHaveBeenCalled()
})

it("isola campanhas e não concede poderes de mestre nem com *", async () => {
    const { id, token } = await setup()
    actor = { id: player, permissions: ["*"] }
    expect((await detail.GET(request({}), params(id))).status).toBe(404)
    expect((await listMyCampaigns(player)).some((c) => c.id === id)).toBe(false)
    await joinByInvite(token, player)
    const me = (await getCampaignDetail(id, owner)).me
    expect((await detail.PATCH(request({ name: "Nova" }), params(id))).status).toBe(403)
    for (const operation of [archiveCampaign, inviteLink, rotateInvite]) await expect(operation(id, player)).rejects.toMatchObject({ status: 403 })
    await expect(removeMember(id, player, me.id)).rejects.toMatchObject({ status: 403 })
    await expect(removeMember(id, owner, me.id)).rejects.toMatchObject({ status: 409 })
    await expect(removeMember(id, owner)).rejects.toMatchObject({ status: 409 })
    const second = await create()
    await expect(removeMember(second.id, owner, me.id)).rejects.toMatchObject({ status: 404 })
    await setMyColor(id, owner, "#fedcba")
    expect((await getCampaignDetail(second.id, owner)).me.primaryColor).not.toBe("#fedcba")
    expect(await updateCampaign(id, owner, { name: "Luar" })).toMatchObject({ name: "Luar" })
})

it("serializa aceites concorrentes e não expõe o token", async () => {
    const { id, token } = await setup()
    expect(await inviteLink(id, owner)).toEqual({ token })
    expect(await previewInvite(token, player)).toEqual({ campaignId: id, name: "Ilha", ownerName: "Ana", alreadyMember: false, memberCount: 1, presentation: null, characters: { create: true, link: true, pregens: 0 } })
    await Promise.all([player, player, other].map((user) => joinByInvite(token, user)))
    await joinByInvite(token, player)
    const lobby = await getCampaignDetail(id, player)
    expect(lobby.members).toHaveLength(3)
    expect(new Set(lobby.members.map((m) => m.primaryColor)).size).toBe(3)
    expect(mock.audit.mock.calls.filter(([evt]) => evt.acao === "ACEITAR_CONVITE")).toHaveLength(2)
    expect(
        JSON.stringify([lobby, await CampaignModel.findById(id).lean(), await listMyCampaigns(owner), mock.audit.mock.calls, mock.publish.mock.calls]),
    ).not.toContain(token)
})

it("invalida o convite aberto, resolve renovações simultâneas e arquiva em consulta", async () => {
    const { id, token } = await setup()
    await previewInvite(token, player)
    const links = await Promise.all([rotateInvite(id, owner), rotateInvite(id, owner)])
    const current = (await inviteLink(id, owner)).token!
    expect(links.filter((link) => link.token === current)).toHaveLength(1)
    await expect(joinByInvite(token, player)).rejects.toMatchObject({ status: 404 })
    await Promise.allSettled([joinByInvite(current, player), archiveCampaign(id, owner)])
    expect((await getCampaignDetail(id, owner)).status).toBe("archived")
    await Promise.all(
        [joinByInvite(current, other), rotateInvite(id, owner), updateCampaign(id, owner, { name: "Outra" }), setMyColor(id, owner, "#ffffff")].map((op) =>
            expect(op).rejects.toMatchObject({ status: 409 }),
        ),
    )
})

it("isola a assinatura mantida aberta sem aviso e recusa até a leitura em curso na remoção", async () => {
    const { id, token } = await setup()
    await joinByInvite(token, player)
    const { me } = await getCampaignDetail(id, player)
    const sockets = new Map<string, Set<() => void>>()
    const connect = async (userId: string, version: number) => {
        actor = { id: userId, permissions: ["campaigns.play"] }
        const name = campaignsPresenceChannel(id, version, userId)
        expect(await subscribe(name)).toBe(200)
        const receive = vi.fn()
        const subscribers = sockets.get(name) ?? new Set<() => void>()
        subscribers.forEach(notify => notify())
        subscribers.add(receive)
        sockets.set(name, subscribers)
        return { receive, close: () => {
            subscribers.delete(receive)
            subscribers.forEach(notify => notify())
            if (!subscribers.size) sockets.delete(name)
        } }
    }
    const master = await connect(owner, 1)
    const stale = await connect(player, 1)
    expect(await subscribe(campaignsPresenceChannel(id, 1, owner))).toBe(403)
    expect(await subscribe(`presence-campaigns-c-${id}-1`)).toBe(403)
    const snapshot = () => Response.json({ channels: Object.fromEntries([...sockets.keys()].map(key => [key, {}])) })
    const read = () => presence(request({}), params(id))
    brokerGet.mockImplementationOnce(snapshot)
    expect((await (await read()).json()).data.online.sort()).toEqual([owner, player].sort())
    brokerGet.mockImplementationOnce(async () => {
        await removeMember(id, owner, me.id)
        return snapshot()
    })
    expect((await read()).status).toBe(404)
    expect((await read()).status).toBe(404)
    master.close()
    await connect(owner, 2)
    expect(sockets.has(campaignsPresenceChannel(id, 1, player))).toBe(true)
    expect(stale.receive).not.toHaveBeenCalled()
    brokerGet.mockImplementationOnce(snapshot)
    expect((await (await read()).json()).data).toEqual({ version: 2, online: [owner], table: [] })
    const table = campaignsPresenceChannel(id, 2, owner) + '-table'
    expect(await subscribe(table)).toBe(200)
    sockets.set(table, new Set())
    brokerGet.mockImplementationOnce(snapshot)
    expect((await (await read()).json()).data).toEqual({version:2,online:[owner],table:[owner]})
    brokerGet.mockRejectedValueOnce(new Error("indisponível"))
    expect((await (await read()).json()).data).toBeNull()
})

it("preserva cor no retorno, revoga acesso e troca versão de presença", async () => {
    const { id, token } = await setup()
    const channel = (version: number) => campaignsPresenceChannel(id, version, actor!.id)
    expect(await subscribe(campaignsUserChannel(owner))).toBe(200)
    expect(await subscribe(campaignsUserChannel(player))).toBe(403)
    actor = { id: player, permissions: ["maddox.play"] }
    expect(await subscribe(campaignsUserChannel(player))).toBe(403)
    actor.permissions = ["campaigns.play"]
    expect(await subscribe(channel(1))).toBe(403)
    await joinByInvite(token, player)
    expect(await subscribe(channel(1))).toBe(200)
    expect(mock.sign).toHaveBeenLastCalledWith("1.2", channel(1), { user_id: player, user_info: {} })
    await setMyColor(id, player, "#123456")
    const { me } = await getCampaignDetail(id, player)
    await removeMember(id, player)
    await joinByInvite(token, player)
    expect((await getCampaignDetail(id, player)).me).toEqual(me)
    expect(await subscribe(channel(1))).toBe(403)
    expect(await subscribe(channel(2))).toBe(200)
    mock.publish.mockClear()
    await removeMember(id, owner, me.id)
    expect(await subscribe(channel(3))).toBe(403)
    actor.id = owner
    expect(await subscribe(channel(2))).toBe(403)
    expect(await subscribe(channel(3))).toBe(200)
    const renewed = await rotateInvite(id, owner)
    await expect(joinByInvite(renewed.token, player)).rejects.toMatchObject({ status: 403 })
    await expect(setMyColor(id, player, "#ffffff")).rejects.toMatchObject({ status: 404 })
    await expect(getCampaignDetail(id, player)).rejects.toMatchObject({ status: 404 })
    expect(mock.publish.mock.calls.filter(([channels]) => channels.includes(campaignsUserChannel(player)))).toEqual([
        [[campaignsUserChannel(player)], "campaigns.access.revoked", { campaignId: id }],
    ])
})

it("restringe capas, valida conteúdo e limpa o objeto substituído", async () => {
    const { id, token } = await setup()
    await joinByInvite(token, player)
    function upload(bytes = "89504e470d0a1a0a") {
        const body = new FormData()
        body.append("file", new Blob([Uint8Array.from(Buffer.from(bytes, "hex"))], { type: "image/png" }), "file.png")
        return new Request("http://localhost", { method: "POST", body })
    }
    await expect(changeCover(id, player, upload())).rejects.toMatchObject({ status: 403 })
    await expect(changeCover(id, owner, upload("ffaa"))).rejects.toMatchObject({ status: 400 })
    const first = await changeCover(id, owner, upload())
    const key = mock.upload.mock.calls[0][0]
    expect(isPrivateUploadKey(key)).toBe(true)
    await expect(readCover(id, other)).rejects.toMatchObject({ status: 404 })
    expect((await readCover(id, player)).status).toBe(200)
    mock.upload.mockRejectedValueOnce(new Error("storage"))
    await expect(changeCover(id, owner, upload())).rejects.toThrow("storage")
    expect((await getCampaignDetail(id, owner)).coverUrl).toBe(first.coverUrl)
    await changeCover(id, owner, upload())
    expect(mock.erase).toHaveBeenCalledWith(key)
    await changeCover(id, owner)
    expect((await getCampaignDetail(id, owner)).coverUrl).toBeNull()
})

it("migra apenas quem possui maddox.play, reverte falha e respeita revogações posteriores", async () => {
    const key = "campaigns.play",
        base = "maddox.play"
    const roles = await AccessRole.create(
        [[base], [], ["*", base], [base, key], []].map((permissoes, i) => ({
            slug: ["especial", "user", "admin", "ambos", "padrao"][i],
            nome: "Perfil",
            permissoes,
        })),
    )
    const read = async () => Promise.all(roles.map(async (role) => (await AccessRole.findById(role._id))!.permissoes))
    vi.spyOn(AccessAudit, "create").mockRejectedValueOnce(new Error("auditoria"))
    await expect(grantCampaignsPlay()).rejects.toThrow("auditoria")
    vi.restoreAllMocks()
    expect(await mongoose.connection.collection("migration_marks").countDocuments()).toBe(0)
    expect((await read())[0]).toEqual([base])
    await grantCampaignsPlay()
    expect(await read()).toEqual([[base, key], [], ["*", base], [base, key], []])
    expect((await AccessRole.findById(roles[0]._id))?.version).toBe(1)
    expect((await AccessAudit.findOne())?.after.roles).toEqual([String(roles[0]._id)])
    await AccessRole.updateOne({ slug: "especial" }, { $pull: { permissoes: key } })
    await AccessRole.updateOne({ slug: "user" }, { $addToSet: { permissoes: base } })
    await grantCampaignsPlay()
    expect((await read()).slice(0, 2)).toEqual([[base], [base]])
    expect(await AccessAudit.countDocuments()).toBe(1)
})

it("renovar o convite e trocar a capa não fecham a mesa; o que muda quem joga fecha, com o motivo (DND-108)", async () => {
    const { id } = await create()
    const close = vi.fn()
    closers.set(close, `${id}:cena`)
    try {
        const { token } = await rotateInvite(id, owner)
        await changeCover(id, owner)
        expect(mock.audit).toHaveBeenCalledWith(expect.objectContaining({ acao: "ENVIAR_CONVITE" }))
        expect(close).not.toHaveBeenCalled()
        await joinByInvite(token, player)
        expect(close).toHaveBeenLastCalledWith("administration")
    } finally {
        closers.delete(close)
    }
})
it("conta a entrada, a saída e a recusa do convite; voltar pela mesma URL não é outra entrada (DND-108)", async () => {
    collect()
    const { id } = await create()
    const { token } = await rotateInvite(id, owner)
    const before = [outcomes("invite.accept"), outcomes("member.leave")]
    await joinByInvite(token, player)
    await joinByInvite(token, player)
    await expect(joinByInvite("x".repeat(43), other)).rejects.toMatchObject({ status: 404 })
    expect(outcomes("invite.accept")).toEqual({ ...before[0], ok: (before[0]!.ok ?? 0) + 1, denied: (before[0]!.denied ?? 0) + 1 })
    await removeMember(id, player)
    expect(outcomes("member.leave").ok).toBe((before[1]!.ok ?? 0) + 1)
})
it("com o LiveKit e o armazenamento fora do ar, o lobby, o convite e a remoção continuam (DND-108)", async () => {
    calls.mockRejectedValue(new Error("LiveKit fora do ar"))
    mock.upload.mockRejectedValue(new Error("armazenamento fora do ar"))
    try {
        const { id } = await create()
        const { token } = await rotateInvite(id, owner)
        await joinByInvite(token, player)
        const joined = (await getCampaignDetail(id, owner)).members.find((member) => member.userId === player)!
        expect((await listMyCampaigns(player)).some((campaign) => campaign.id === id)).toBe(true)
        await removeMember(id, owner, joined.id)
        await vi.waitFor(() => expect(calls).toHaveBeenCalledWith(id))
        await expect(getCampaignDetail(id, player)).rejects.toMatchObject({ status: 404 })
        expect((await getCampaignDetail(id, owner)).members.some((member) => member.userId === player)).toBe(false)
    } finally {
        calls.mockReset().mockResolvedValue(undefined)
        mock.upload.mockReset()
    }
})
