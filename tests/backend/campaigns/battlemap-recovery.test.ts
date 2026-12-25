import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import mongoose from "mongoose"
import sharp from "sharp"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Versions } from "@/features/campaigns/models/battlemaps"
import { MapAssets } from "@/features/campaigns/models/maps"
import { Jobs } from "@/features/campaigns/models/media"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { PlanError } from "@/features/campaigns/battlemaps/problems"
import { amend } from "@/features/campaigns/server/battlemaps/repair"
import { GET } from "@/app/api/campaigns/[id]/battlemaps/[[...path]]/route"
import { execute } from "@/features/campaigns/server/battlemaps/jobs"
import { recoverBattlemaps } from "@/features/campaigns/server/battlemaps/recovery"
import { stageAsset } from "@/features/campaigns/server/map-assets"
import type { Draft } from "@/features/campaigns/battlemaps/schema"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../telemetry/signals"

/** DND-158: uma correção por planta, posse de quem executa e retomada depois de uma queda. */
const m = vi.hoisted(() => ({
    generate: vi.fn(),
    image: vi.fn(),
    schedule: vi.fn(),
    publish: vi.fn(),
    files: new Map<string, Buffer>(),
    storage: { down: false },
    production: false,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock("@/lib/logger", async (original) => ({ ...(await original<object>()), logger: m.log }))
vi.mock("@/lib/integrations/deployment", async (original) => ({ ...(await original<object>()), deployment: () => ({ instance: "esta", label: "Teste" }), isProductionDeployment: () => m.production }))
vi.mock("@/lib/pusher/channels", async (original) => ({ ...(await original<object>()), publishToChannels: m.publish }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: "owner", permissions: ["*"] }) }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/features/perfix/server/access", () => ({ resolveAccess: vi.fn(), requirePermissions: vi.fn() }))
vi.mock("@/lib/storage/s3", async (original) => ({
    storageErrorInfo: (await original<typeof import("@/lib/storage/s3")>()).storageErrorInfo,
    uploadFile: async (key: string, b: Buffer) => m.files.set(key, b),
    getFileObject: async (key: string) => ({ body: m.files.get(key) }),
    headFile: async (key: string) => {
        if (m.storage.down) throw Object.assign(Error("fora do ar"), { name: "TimeoutError" })
        if (!m.files.has(key)) throw Object.assign(Error("ausente"), { name: "NotFound" })
        return {}
    },
    deleteFile: vi.fn(),
}))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ notifyScenes: vi.fn(), authorizedUsers: async () => ["owner"] }))
vi.mock("@/features/ai/server/battlemaps", () => ({
    loadBattlemap: async () => {
        const model = { enabled: true, provider: "openai", model: "planta", instructions: "" }
        return { settings: { plan: model, vision: model } }
    },
}))
vi.mock("@/features/ai/server/settings", () => ({
    availability: async () => ({ available: true }),
    getImageGeneratorSettings: async () => ({ settings: { provider: "openai", model: "gpt-image-1" }, availability: { available: true } }),
}))
vi.mock("@/lib/ai/stream", () => ({ generateAiText: m.generate }))
vi.mock("@/features/ai/server/image-generator", () => ({
    generateAndStoreDndImage: async ({ privateGeneration: j, referenceImages: r }: { privateGeneration: { dispatch: () => Promise<void>; save: (image: { buffer: Buffer }) => Promise<string> }; referenceImages: { data: Buffer }[] }) => {
        await j.dispatch()
        const key = await j.save({ buffer: r[0]!.data })
        await m.image()
        return { key }
    },
}))
vi.mock("@/features/campaigns/server/media/generations", async (original) => ({ ...(await original<object>()), schedule: m.schedule }))

let db: MongoMemoryReplSet, id: string
const settings = { name: "Santuário", description: "segredo do mestre", style: "", environment: "underground", columns: 15, rows: 15, unit: "m", distance: 1.5 }
const P = (...points: [number, number][]) => points.map(([x, y]) => ({ x, y }))
/** O santuário: gruta contínua, runas no chão e uma barreira circular em volta do altar. */
const sanctuary = {
    floors: [
        { shape: "polygon", name: "Gruta", group: "gruta", natural: true, curve: true, points: P([1, 7], [3, 2], [9, 1], [13, 4], [13, 10], [9, 13], [4, 12]) },
        { shape: "tunnel", name: "Túnel", group: "gruta", natural: true, width: 2, points: P([8, 11], [8, 15]) },
    ],
    accesses: [{ kind: "mouth", x: 8, y: 15, width: 2 }],
    features: [{ shape: "ellipse", name: "Runas", kind: "rune", x: 7, y: 6, rx: 2, ry: 2 }],
    barriers: [{ shape: "ellipse", name: "Barreira de luz", blocks: false, x: 7, y: 6, rx: 2.5, ry: 2.5 }],
}
const broken = { ...sanctuary, accesses: [{ kind: "portal-secreto", x: 8, y: 15, width: 2 }] }
const replies = (...answers: unknown[]) => {
    for (const answer of answers)
        m.generate.mockImplementationOnce(async ({ dispatch }) => {
            await dispatch()
            return { text: typeof answer === "string" ? answer : JSON.stringify(answer) }
        })
}
const records = (operation: string) => [m.log.info, m.log.warn].flatMap((log) => log.mock.calls.map(([row]) => row)).filter((row) => row?.operation === `battlemaps/${operation}`)

beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([Versions.createIndexes(), Jobs.createIndexes(), MapAssets.createIndexes()])
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    m.generate.mockReset()
    m.storage.down = m.production = false
    await Jobs.deleteMany({})
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: "owner" }))._id)
    await MemberModel.create({ userId: "owner", campaignId: id, role: "owner", primaryColor: "#abcdef" })
})
async function call(path = "", body?: unknown, rev = 0): Promise<Draft> {
    const res = await GET(
        new NextRequest("http://localhost/", {
            method: body === undefined ? "GET" : "POST",
            headers: { "X-Operation": crypto.randomUUID(), "X-Access-Version": "1", "If-Match": String(rev), "Content-Type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
        { params: Promise.resolve({ id, path: path ? path.split("/") : [] }) },
    )
    const json = await res.json()
    expect(res.status, JSON.stringify(json)).toBe(200)
    return json.data
}
const start = () => call("", settings)
const send = (d: Draft, stage: string, input: object = {}) => call(`${d.id}/${stage}`, input, d.revision)
const jobOf = async (d: Draft) => Jobs.findById(d.job).orFail()
async function generate(d: Draft, stage: string, input: object = {}) {
    const sent = await send(d, stage, input)
    await execute(await jobOf(sent))
    return call(d.id)
}
/** Como a queda deixa o trabalho: em andamento, com uma posse que ninguém mais renova. */
const crash = (d: Draft, fields: object = {}) => Jobs.updateOne({ _id: d.job }, { status: "running", claim: "caiu", until: new Date(Date.now() - 1000), startedAt: new Date(Date.now() - 60000), ...fields })

describe("correção automática da planta", () => {
    it("devolve a planta reprovada ao mesmo modelo com o erro apontado, uma vez, e aproveita a correção", async () => {
        replies(broken, sanctuary)
        const d = await generate(await start(), "plan", { repair: true })
        expect(d.failure).toBeUndefined()
        expect(d.current.plan).toMatchObject({ version: 2, floors: [{ name: "Gruta" }, { name: "Túnel" }] })
        expect(d.repairing).toBeUndefined()
        const [first, second] = m.generate.mock.calls.map(([input]) => input)
        expect([second.provider, second.model]).toEqual([first.provider, first.model])
        expect(second.prompt).toContain("accesses[0].kind")
        expect(second.prompt).toContain("Valores aceitos: mouth, passage")
        expect([first, second].map((row) => row.consumption.origin)).toEqual(["campaign-battlemap-plan", "campaign-battlemap-repair"])
        expect(await Jobs.findOne({ battlemap: d.id })).toMatchObject({ status: "done", dispatched: true, repaired: true })
        expect(records("plan")).toEqual([expect.objectContaining({ result: "done", repair: "done", place: "underground", issues: [{ path: "accesses[0].kind", reason: "choice" }] })])
        expect(records("repair")).toEqual([expect.objectContaining({ result: "done", problems: 1, left: 0 })])
    })
    it("mostra 'Corrigindo planta' durante a segunda chamada", async () => {
        replies(broken)
        const sent = Promise.withResolvers<void>(),
            answer = Promise.withResolvers<void>()
        m.generate.mockImplementationOnce(async ({ dispatch }) => {
            await dispatch()
            sent.resolve()
            await answer.promise
            return { text: JSON.stringify(sanctuary) }
        })
        const d = await send(await start(), "plan", { repair: true }),
            run = execute(await jobOf(d))
        await sent.promise
        expect(await call(d.id)).toMatchObject({ running: "plan", repairing: true })
        answer.resolve()
        await run
        expect((await call(d.id)).repairing).toBeUndefined()
    })
    it.each([
        ["sem autorização", {}, [broken], 1, "contract", undefined],
        ["a correção também falha", { repair: true }, [broken, broken], 2, "contract", true],
        ["JSON ilegível nunca é corrigido", { repair: true }, ['{"floors": ['], 1, "unreadable", undefined],
    ] as const)("%s: para, diz o que ajustar e guarda a última planta válida", async (_, input, answers, calls, code, repaired) => {
        replies(sanctuary)
        const valid = await generate(await start(), "plan")
        m.generate.mockClear()
        replies(...answers)
        const d = await generate(valid, "plan", input)
        expect(m.generate).toHaveBeenCalledTimes(calls)
        expect(d.failure).toMatchObject({ stage: "plan", code })
        expect(d.failure?.repaired).toBe(repaired)
        if (code === "contract") expect(d.error).toContain("Acesso 1 (tipo): o valor não é um dos aceitos.")
        expect(d.current).toEqual(valid.current)
        expect(JSON.stringify([d.error, d.failure, m.log.info.mock.calls, m.log.warn.mock.calls])).not.toContain("portal-secreto")
    })
    it("falha do provedor não gera outra chamada", async () => {
        m.generate.mockRejectedValueOnce(Error("rede"))
        expect((await generate(await start(), "plan", { repair: true })).failure).toMatchObject({ code: "provider" })
        expect(m.generate).toHaveBeenCalledOnce()
    })
    it("sem um minuto de prazo, a segunda chamada nem sai", async () => {
        const now = Date.now()
        vi.useFakeTimers({ toFake: ["Date"], now })
        try {
            m.generate.mockImplementationOnce(async ({ dispatch }) => {
                await dispatch()
                vi.setSystemTime(now + 9.5 * 60000)
                return { text: JSON.stringify(broken) }
            })
            const d = await generate(await start(), "plan", { repair: true })
            expect(d.failure).toMatchObject({ code: "contract" })
            expect(m.generate).toHaveBeenCalledOnce()
            expect(records("plan")).toEqual([expect.objectContaining({ repair: "skipped" })])
        } finally {
            vi.useRealTimers()
        }
    })
})

describe("a correção não troca o que estava certo", () => {
    it("fica só com o elemento apontado, mesmo que a resposta mexa em outros", async () => {
        const [cave, tunnel] = sanctuary.floors
        replies(broken, { ...sanctuary, floors: [{ ...cave, name: "Gruta", points: P([2, 7], [4, 3], [9, 2], [12, 4], [12, 10], [9, 13], [4, 12]) }, tunnel], features: [], barriers: [{ ...sanctuary.barriers[0], blocks: true }] })
        const d = await generate(await start(), "plan", { repair: true })
        expect(d.failure).toBeUndefined()
        expect(d.current.plan).toMatchObject({ floors: sanctuary.floors.map(({ points }) => ({ points })), accesses: [{ kind: "mouth" }], features: [{ name: "Runas" }], barriers: [{ blocks: false }] })
    })
    it("alargar uma porta não tira a porta secreta que a resposta omitiu", async () => {
        const rooms = [{ shape: "rect", name: "A", x: 1, y: 2, w: 5, h: 6 }, { shape: "rect", name: "B", x: 6, y: 7.3, w: 5, h: 5 }, { shape: "rect", name: "C", x: 6, y: 2, w: 5, h: 5.3 }],
            [stairs, secret, between] = [{ kind: "stairs", x: 3, y: 5 }, { kind: "secret", x: 6, y: 3.5, width: 1 }, { kind: "door", x: 8.5, y: 7.3, width: 1 }]
        replies({ floors: rooms, accesses: [secret, { kind: "door", x: 6, y: 7.65, width: 1 }, between, stairs] }, { floors: rooms, accesses: [{ kind: "door", x: 6, y: 6, width: 1 }, between, stairs] })
        const d = await generate(await start(), "plan", { repair: true })
        expect(d.failure).toBeUndefined()
        expect(m.generate.mock.calls[1]![0].prompt).toContain("accesses[1]")
        expect(d.current.plan).toMatchObject({ accesses: [secret, { kind: "door", y: 6 }, between, stairs] })
        expect(d.current.graph.doors.filter((door) => door.secret)).toHaveLength(1)
    })
    it("alargar a porta com o piso vizinho não tira a porta secreta ao lado", async () => {
        const rooms = [{ shape: "rect", name: "A", x: 1, y: 2, w: 5, h: 6 }, { shape: "rect", name: "B", x: 6, y: 7.3, w: 5, h: 5 }, { shape: "rect", name: "C", x: 6, y: 2, w: 5, h: 5.3 }],
            [stairs, secret, between] = [{ kind: "stairs", x: 3, y: 5 }, { kind: "secret", x: 6, y: 5.8, width: 1 }, { kind: "door", x: 8.5, y: 7.3, width: 1 }],
            wide = [{ ...rooms[0]!, h: 7.5 }, ...rooms.slice(1)],
            door = { kind: "door", x: 6, y: 8.4, width: 1 }
        // A porta só cabe com a sala A mais comprida, e a resposta esquece a porta secreta.
        replies({ floors: rooms, accesses: [secret, { ...door, y: 7.65 }, between, stairs] }, { floors: wide, accesses: [door, between, stairs] })
        const d = await generate(await start(), "plan", { repair: true })
        expect(d.failure).toBeUndefined()
        expect(d.current.plan).toMatchObject({ floors: [{ h: 7.5 }, { name: "B" }, { name: "C" }], accesses: [secret, door, between, stairs] })
        expect(d.current.graph.doors.filter((row) => row.secret)).toHaveLength(1)
    })
    it("outra porta secreta por perto não substitui a que a resposta omitiu", async () => {
        const rooms = [{ shape: "rect", name: "A", x: 1, y: 2, w: 5, h: 6 }, { shape: "rect", name: "B", x: 6, y: 7.3, w: 5, h: 5 }, { shape: "rect", name: "C", x: 6, y: 2, w: 5, h: 5.3 }],
            [stairs, secret, between] = [{ kind: "stairs", x: 3, y: 5 }, { kind: "secret", x: 6, y: 5.8, width: 1 }, { kind: "door", x: 8.5, y: 7.3, width: 1 }],
            [door, other] = [{ kind: "door", x: 6, y: 8.4, width: 1 }, { ...secret, y: 4.4 }]
        replies({ floors: rooms, accesses: [secret, { ...door, y: 7.65 }, between, stairs] }, { floors: [{ ...rooms[0]!, h: 7.5 }, ...rooms.slice(1)], accesses: [other, door, between, stairs] })
        const d = await generate(await start(), "plan", { repair: true })
        expect(d.failure).toBeUndefined()
        expect(d.current.plan).toMatchObject({ floors: [{ h: 7.5 }, { name: "B" }, { name: "C" }], accesses: [secret, door, between, stairs, other] })
        expect(d.current.graph.doors.filter((row) => row.secret)).toHaveLength(2)
    })
    const beside = { floors: [{ name: "A", shape: "rect", x: 1, y: 2, w: 5, h: 6 }], accesses: [{ kind: "secret", x: 6, y: 5.8, width: 1 }, { kind: "door", x: 6, y: 7.65, width: 1 }] },
        stuck = [{ phase: "geometry", path: "accesses[1]", reason: "crowded" }] as const
    /** Só vale com a sala maior e sem a porta secreta no lugar original, reprovada ali pelo motivo dado. */
    const moving = (reason: "access" | "crowded", answered: unknown[]) =>
        amend(beside, { floors: [{ ...beside.floors[0]!, h: 7.5 }], accesses: answered }, stuck, (value) => {
            const plan = value as typeof beside
            if (plan.floors[0]!.h !== 7.5) throw new PlanError([...stuck])
            const i = plan.accesses.findIndex((row) => row.kind === "secret" && row.y === 5.8)
            if (i >= 0) throw new PlanError([{ phase: "geometry", path: `accesses[${i}]`, reason }])
            return plan
        })
    const fixedDoor = { kind: "door", x: 6, y: 8.4, width: 1 },
        hidden = (y: number) => ({ kind: "secret", x: 6, y, width: 1 })
    it.each(["access", "crowded"] as const)("um acesso que o erro não apontou nunca é trocado nem sai: se a planta só vale sem ele, a correção é recusada (%s)", async (reason) => {
        for (const answered of [[fixedDoor], [fixedDoor, hidden(5.3)], [fixedDoor, hidden(4.4)], [fixedDoor, hidden(5.4), hidden(6.2)]])
            await expect(moving(reason, answered)).rejects.toMatchObject({ problems: [{ reason: "changed" }] })
    })
    it("a divisória da porta secreta some: a de outra divisória não a substitui, e a última planta válida fica", async () => {
        const [a, b, c] = [{ shape: "rect", name: "A", x: 1, y: 2, w: 5, h: 6 }, { shape: "rect", name: "B", x: 6, y: 7.3, w: 5, h: 5 }, { shape: "rect", name: "C", x: 6, y: 2, w: 5, h: 5.3 }],
            [stairs, secret, between, door] = [{ kind: "stairs", x: 3, y: 7 }, { kind: "secret", x: 6, y: 5.8, width: 1 }, { kind: "door", x: 9.5, y: 7.3, width: 1 }, { kind: "door", x: 6, y: 8.4, width: 1 }]
        replies({ floors: [{ ...a, h: 7.5 }, b, c], accesses: [secret, door, between, stairs] })
        const valid = await generate(await start(), "plan")
        expect(valid.failure).toBeUndefined()
        // A sala A deixa de encostar na C. A porta secreta nova, a única por perto, liga C e B.
        const answer = { floors: [{ ...a, y: 6.5, h: 3 }, b, c], accesses: [{ ...secret, x: 7.2, y: 7.3 }, door, between, stairs] }
        replies({ floors: [a, b, c], accesses: [secret, { ...door, y: 7.65 }, between, stairs] }, answer)
        const d = await generate(valid, "plan", { repair: true })
        expect(d.failure).toMatchObject({ stage: "plan", code: "invalid", repaired: true })
        expect(d.current).toEqual(valid.current)
        // Sozinha, a resposta seria uma planta válida: só a perda da porta secreta a impede.
        replies(answer)
        expect((await generate(d, "plan")).failure).toBeUndefined()
    })
    it.each([
        ["outra porta no lugar dela", [{ kind: "door", x: 6, y: 8.4, width: 1 }, { kind: "passage", x: 6, y: 5.5, width: 1 }], [{ kind: "secret", x: 6, y: 5.8, width: 1 }, { kind: "door", x: 6, y: 8.4, width: 1 }, { kind: "passage", x: 6, y: 5.5, width: 1 }]],
        ["o mesmo tipo, um pouco deslocado", [{ kind: "door", x: 6, y: 8.4, width: 1 }, { kind: "secret", x: 6, y: 5.5, width: 1 }], [{ kind: "secret", x: 6, y: 5.8, width: 1 }, { kind: "door", x: 6, y: 8.4, width: 1 }]],
    ])("um acesso vizinho não apontado fica como estava quando não precisa mudar: %s", async (_name, answered, accesses) => {
        const row = { floors: [{ name: "A", shape: "rect", x: 1, y: 2, w: 5, h: 6 }], accesses: [{ kind: "secret", x: 6, y: 5.8, width: 1 }, { kind: "door", x: 6, y: 7.65, width: 1 }] },
            narrow = [{ phase: "geometry", path: "accesses[1]", reason: "crowded" }] as const
        const plan = await amend(row, { floors: [{ ...row.floors[0]!, h: 7.5 }], accesses: answered }, narrow, (value) => {
            if ((value as typeof row).floors[0]!.h !== 7.5) throw new PlanError([...narrow])
            return value as typeof row
        })
        expect(plan.accesses).toEqual(accesses)
    })
    describe("um acesso que já estava errado, escondido por um erro de formato em outra lista", () => {
        const cave = { floors: [{ shape: "rect", name: "Gruta", natural: true, x: 0, y: 2, w: 10, h: 8 }], accesses: [{ kind: "stairs", x: 7, y: 6 }, { kind: "mouth", x: 0, y: 6, width: 2 }] },
            at = (x: number, y: number) => ({ ...cave, accesses: [cave.accesses[0]!, { ...cave.accesses[1]!, x, y }] })
        it.each([
            ["fora do mapa", at(-0.6, 6)],
            ["fora do mapa, com tipo e números em outra escrita", { ...cave, accesses: [cave.accesses[0]!, { kind: " MOUTH ", x: "-0,6", y: "6", width: "2" }] }],
            ["longe de qualquer parede", at(4, 6)],
            ["com um tipo que não existe, além do limite de erros listados", { ...cave, accesses: [cave.accesses[0]!, { kind: "portal", x: 0, y: 6, width: 2 }], solids: [1, 2, 3, 4, 5] }],
        ])("%s: a correção vale", async (_name, first) => {
            replies({ ...first, barriers: "nenhuma" }, { ...cave, solids: [], barriers: [] })
            const d = await generate(await start(), "plan", { repair: true })
            expect(d.failure).toBeUndefined()
            expect(d.current.plan).toMatchObject(cave)
            expect(m.generate).toHaveBeenCalledTimes(2)
        })
        it.each([
            ["omitido", [cave.accesses[0]!]],
            ["trocado por outro tipo", [cave.accesses[0]!, { kind: "secret", x: 0, y: 6, width: 2 }]],
        ])("%s pela resposta, a correção é recusada", async (_name, accesses) => {
            replies({ ...at(-0.6, 6), barriers: "nenhuma" }, { ...cave, accesses, barriers: [] })
            const d = await generate(await start(), "plan", { repair: true })
            expect(d.failure).toMatchObject({ stage: "plan", code: "invalid", repaired: true })
        })
        it.each(["mouth", " MOUTH "])("a boca escrita como '%s' não vira a escada que a resposta pôs no lugar dela", async (kind) => {
            const answer = { ...cave, accesses: [cave.accesses[0]!, { kind: "stairs", x: 3, y: 6 }], barriers: [] }
            replies({ ...cave, accesses: [cave.accesses[0]!, { kind, x: -0.6, y: 6, width: 2 }], barriers: "nenhuma" }, answer)
            const d = await generate(await start(), "plan", { repair: true })
            expect(d.failure).toMatchObject({ stage: "plan", code: "invalid", repaired: true })
            replies(answer)
            expect((await generate(d, "plan")).failure).toBeUndefined()
        })
        it("se é o piso corrigido que tira a parede dele, continua protegido", async () => {
            const [b, c] = [{ shape: "rect", name: "B", x: 6, y: 7.3, w: 5, h: 5 }, { shape: "rect", name: "C", x: 6, y: 2, w: 5, h: 5.3 }],
                a = { shape: "rect", name: "A", x: 1, y: 6.5, w: 5, h: 3 },
                secret = { kind: "secret", x: 6, y: 5, width: 1 },
                others = [{ kind: "door", x: 6, y: 8.4, width: 1 }, { kind: "door", x: 9.5, y: 7.3, width: 1 }, { kind: "stairs", x: 3, y: 8 }],
                answer = { floors: [a, b, c], accesses: [{ ...secret, x: 7.2, y: 7.3 }, ...others] }
            replies({ floors: [{ ...a, y: 2, h: "alta" }, b, c], accesses: [secret, ...others] }, answer)
            const d = await generate(await start(), "plan", { repair: true })
            expect(d.failure).toMatchObject({ stage: "plan", code: "invalid", repaired: true })
            replies(answer)
            expect((await generate(d, "plan")).failure).toBeUndefined()
        })
    })
    it("sem índice apontado, um acesso omitido também fica", async () => {
        const row = { floors: [], accesses: [{ kind: "secret", x: 2, y: 2 }, { kind: "door", x: 3, y: 2 }] },
            seen: unknown[] = []
        await amend(row, { floors: [], accesses: [{ kind: "door", x: 3.2, y: 2 }] }, [{ phase: "geometry", path: "accesses", reason: "narrow" }], (plan) => seen.push((plan as typeof row).accesses))
        expect(seen).toEqual([[{ kind: "secret", x: 2, y: 2 }, { kind: "door", x: 3.2, y: 2 }]])
    })
    it("posições em texto não fazem duas portas distantes parecerem a mesma", async () => {
        const seen: unknown[] = []
        await amend({ floors: [], accesses: [{ kind: "secret", x: "6", y: "5,8" }] }, { floors: [], accesses: [{ kind: "SECRET", x: "6", y: "14" }] }, [{ phase: "geometry", path: "accesses", reason: "narrow" }], (plan) => seen.push((plan as { accesses: unknown }).accesses))
        expect(seen).toEqual([[{ kind: "secret", x: 6, y: 5.8 }, { kind: "secret", x: 6, y: 14 }]])
    })
    it("duas respostas sem as listas da planta falham e guardam a última planta válida", async () => {
        replies({ solids: [{ shape: "ellipse", name: "Rochedo", kind: "rock", x: 5, y: 5, rx: 2, ry: 2 }], features: [], paths: [{ name: "Trilha", width: 2, points: P([0, 10], [15, 10]) }] })
        const valid = await generate(await call("", { ...settings, environment: "outdoor" }), "plan")
        expect(valid.current.plan).toMatchObject({ solids: [{ name: "Rochedo" }] })
        replies({ error: "não consegui" }, {})
        const d = await generate(valid, "plan", { repair: true })
        expect(m.generate).toHaveBeenCalledTimes(3)
        expect(d.failure).toMatchObject({ stage: "plan", code: "contract", repaired: true })
        expect(d.current).toEqual(valid.current)
    })
    const candidate = { floors: [{ name: "Longe", shape: "rect", x: 1, y: 1, w: 3, h: 3 }, { name: "Perto", shape: "rect", x: 20, y: 20, w: 3, h: 3 }], accesses: [{ kind: "door", x: 21, y: 20 }] },
        problems = [{ phase: "geometry", path: "accesses[0]", reason: "access" }] as const
    type Rooms = typeof candidate
    it("recusa a correção que só vale por mexer longe do erro", async () => {
        const answer = { ...candidate, floors: [{ ...candidate.floors[0]!, w: 9 }, candidate.floors[1]!] }
        const check = (plan: unknown) => {
            if ((plan as Rooms).floors[0]!.w !== 9) throw new PlanError([...problems])
            return plan
        }
        await expect(amend(candidate, answer, problems, check)).rejects.toMatchObject({ problems: [{ reason: "changed" }] })
    })
    it("libera o vizinho quando só com ele o erro se resolve", async () => {
        const answer = { ...candidate, floors: [{ ...candidate.floors[0]!, w: 9 }, { ...candidate.floors[1]!, w: 5 }] }
        const check = (plan: unknown) => {
            if ((plan as Rooms).floors[1]!.w !== 5) throw new PlanError([...problems])
            return plan as Rooms
        }
        expect((await amend(candidate, answer, problems, check)).floors.map((row) => row.w)).toEqual([3, 5])
    })
})
it("o registro da planta soma o consumo das duas chamadas e nunca trata custo desconhecido como zero", async () => {
    const spend = async (fields: object) => {
        for (const [i, answer] of [broken, sanctuary].entries())
            m.generate.mockImplementationOnce(async ({ dispatch, consumption }) => {
                await dispatch()
                await AiConsumption.collection.insertOne({ dedupKey: crypto.randomUUID(), ...consumption, inputTokens: 100, outputTokens: 40, ...(i ? fields : { costUsd: 0.01 }) })
                return { text: JSON.stringify(answer) }
            })
        await generate(await start(), "plan", { repair: true })
    }
    await spend({ costUsd: 0.02 })
    await spend({ costUsd: null })
    const [known, unknown] = records("plan")
    expect(known).toMatchObject({ result: "done", calls: 2, metered: 2, inputTokens: 200, outputTokens: 80 })
    expect(known.costUsd).toBeCloseTo(0.03)
    expect(known).not.toHaveProperty("partialCostUsd")
    expect(unknown).toMatchObject({ calls: 2, metered: 2, inputTokens: 200, costUsd: null, partialCostUsd: 0.01 })
})
it("uma correção enviada que cai antes de registrar o consumo não faz a soma parcial passar por total", async () => {
    m.generate.mockImplementationOnce(async ({ dispatch, consumption }) => {
        await dispatch()
        await AiConsumption.collection.insertOne({ dedupKey: crypto.randomUUID(), ...consumption, inputTokens: 100, outputTokens: 40, costUsd: 0.01 })
        return { text: JSON.stringify(broken) }
    })
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        await dispatch()
        throw Error("conexão caiu")
    })
    expect((await generate(await start(), "plan", { repair: true })).failure).toBeDefined()
    expect(records("plan")).toEqual([expect.objectContaining({ calls: 2, metered: 1, inputTokens: null, outputTokens: null, costUsd: null, partialCostUsd: 0.01 })])
})

describe("retomada depois de uma queda", () => {
    it("o que não saiu volta para a fila até três vezes e depois se encerra", async () => {
        const d = await send(await start(), "plan")
        m.schedule.mockClear()
        await crash(d)
        await recoverBattlemaps()
        expect(await jobOf(d)).toMatchObject({ status: "queued", requeues: 1 })
        expect(m.schedule).toHaveBeenCalledOnce()
        expect((await call(d.id)).job).toBe(d.job)
        await crash(d, { requeues: 3 })
        await recoverBattlemaps()
        const ended = await call(d.id)
        expect(ended.job).toBeUndefined()
        expect(ended.failure).toEqual({ stage: "plan", code: "interrupted" })
        expect(ended.error).not.toContain("cobrada")
    })
    it("o que já saiu se encerra uma vez, com aviso de cobrança, mesmo com três passadas ao mesmo tempo", async () => {
        const d = await send(await start(), "plan")
        await crash(d, { dispatched: true })
        await Promise.all([recoverBattlemaps(), recoverBattlemaps(), call(d.id)])
        const ended = await call(d.id)
        expect(ended.failure).toEqual({ stage: "plan", code: "interrupted" })
        expect(ended.error).toContain("cobrada")
        expect(ended.revision).toBe(d.revision + 1)
        expect(records("recovery")).toEqual([expect.objectContaining({ stage: "plan", result: "interrupted", sent: true })])
        expect(m.generate).not.toHaveBeenCalled()
    })
    it("não toca no que está vivo em outro processo nem no que é de outra implantação", async () => {
        const live = await send(await start(), "plan"),
            other = await send(await start(), "plan")
        await crash(live, { until: new Date(Date.now() + 25000), dispatched: true })
        await crash(other, { instance: "outra", dispatched: true })
        await recoverBattlemaps()
        for (const d of [live, other]) expect(await jobOf(d)).toMatchObject({ status: "running", claim: "caiu" })
    })
    /** A queda logo depois de guardar o arquivo: a arte existe, e ninguém a ligou ao rascunho. */
    async function lostArt() {
        replies(sanctuary)
        const planned = await generate(await start(), "plan"),
            accepted = await call(`${planned.id}/approve`, {}, planned.revision)
        const d = await send(accepted, "image")
        const image = await sharp({ create: { width: d.width, height: d.height, channels: 3, background: "#555" } }).webp().toBuffer()
        const kept = await stageAsset(new Request("https://local.invalid", { method: "POST", headers: { "Content-Type": "image/webp" }, body: new Uint8Array(image) }), id, "owner", d.job!)
        await crash(d, { dispatched: true })
        return { d, planned, kept }
    }
    it("a arte que já estava guardada entra sem outra chamada, e a planta fica", async () => {
        const { d, planned, kept } = await lostArt()
        await recoverBattlemaps()
        const done = await call(d.id)
        expect(done.failure).toBeUndefined()
        expect(done.current.asset).toBe(String(kept._id))
        expect(done.current.plan).toEqual(planned.current.plan)
        expect(m.image).not.toHaveBeenCalled()
        expect(records("recovery")).toEqual([expect.objectContaining({ stage: "image", result: "reconciled" })])
    })
    it("com o armazenamento fora do ar, a arte guardada espera e entra quando ele volta", async () => {
        const { d, kept } = await lostArt()
        m.storage.down = true
        await recoverBattlemaps()
        const waiting = await call(d.id)
        expect(waiting).toMatchObject({ running: "image", verifying: true, job: d.job })
        expect(waiting.failure).toBeUndefined()
        expect(records("recovery")).toEqual([])
        m.storage.down = false
        await Jobs.updateOne({ _id: d.job }, { until: new Date(Date.now() - 1000) })
        await recoverBattlemaps()
        const done = await call(d.id)
        expect(done.current.asset).toBe(String(kept._id))
        expect([done.failure, done.verifying, done.job]).toEqual([undefined, undefined, undefined])
        expect(m.image).not.toHaveBeenCalled()
    })
    it("depois de 30 minutos sem resposta do armazenamento, encerra dizendo o motivo", async () => {
        const { d } = await lostArt()
        m.storage.down = true
        await crash(d, { dispatched: true, verifying: new Date(Date.now() - 31 * 60000) })
        await recoverBattlemaps()
        const ended = await call(d.id)
        expect(ended.failure).toEqual({ stage: "image", code: "interrupted" })
        expect(ended.error).toContain("armazenamento não respondeu")
        expect(ended.error).toContain("cobrada")
    })
    it("a arte comprovadamente ausente se encerra na primeira passada", async () => {
        const { d } = await lostArt()
        m.files.clear()
        await recoverBattlemaps()
        expect((await call(d.id)).failure).toEqual({ stage: "image", code: "interrupted" })
    })
    it("a reserva na fila da versão anterior é retomada pela produção, sem abrir a tela, e nunca por uma prévia", async () => {
        const d = await send(await start(), "plan")
        await Jobs.collection.updateOne({ _id: new mongoose.Types.ObjectId(d.job) }, { $unset: { instance: 1 } })
        m.schedule.mockClear()
        await recoverBattlemaps()
        expect(m.schedule).not.toHaveBeenCalled()
        m.production = true
        await recoverBattlemaps()
        expect(m.schedule).toHaveBeenCalledOnce()
        expect(await jobOf(d)).toMatchObject({ status: "queued", instance: "esta" })
    })
    it("a demora da recuperação conta da queda, e não do começo da etapa", async () => {
        const d = await send(await start(), "plan")
        await crash(d, { dispatched: true, startedAt: new Date(Date.now() - 8 * 60000), until: new Date(Date.now() - 20000) })
        await recoverBattlemaps()
        const [{ durationMs }] = records("recovery")
        expect(durationMs).toBeGreaterThanOrEqual(20000)
        expect(durationMs).toBeLessThan(60000)
    })
    it("quem perdeu a posse não grava o resultado atrasado", async () => {
        const d = await send(await start(), "plan")
        m.generate.mockImplementationOnce(async ({ dispatch }) => {
            await dispatch()
            await Jobs.updateOne({ _id: d.job }, { claim: "outro", until: new Date(Date.now() + 30000) })
            return { text: JSON.stringify(sanctuary) }
        })
        await execute(await jobOf(d))
        const after = await call(d.id)
        expect(after.current.plan).toBeUndefined()
        expect(after.revision).toBe(d.revision)
        expect(await jobOf(d)).toMatchObject({ status: "running", claim: "outro" })
    })
})

it("avisa só o canal do mestre, só com a campanha, e o registro não leva identificadores nem textos", async () => {
    replies(sanctuary)
    const d = await generate(await start(), "plan", { repair: true })
    expect(m.publish.mock.calls.length).toBeGreaterThan(0)
    for (const [channels, event, data] of m.publish.mock.calls) {
        expect(channels).toEqual([expect.stringContaining("owner")])
        expect(event).toBe("campaigns.battlemaps.changed")
        expect(data).toEqual({ campaignId: id })
    }
    const logged = JSON.stringify(records("plan"))
    expect(records("plan")[0]).toMatchObject({ environment: "Teste", version: expect.any(String) })
    for (const secret of [id, d.id, "owner", "segredo", "Santuário", "Gruta"]) expect(logged).not.toContain(secret)
})

it("a cópia de preparação não leva as marcas de trabalho em curso do rascunho", async () => {
    const { cleanBattlemap } = await import("@/features/campaigns/server/adventures/clean/board")
    const data = { job: "j", running: "plan", repairing: true, verifying: true, current: {} }
    const row = cleanBattlemap({ _id: "r", id: "b", data } as never, { ownerId: "o", has: () => true } as never)
    expect(row?.data).toEqual({ current: {} })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(() => fresh())

    it("a etapa conta uma vez, com a correção dentro dela e a espera à parte", async () => {
        replies(broken, sanctuary)
        const d = await send(await start(), "plan", { repair: true })
        const job = await jobOf(d)
        await execute(job)
        await execute(job)
        expect(results("battlemap.run")).toEqual({ ok: 1 })
        expect(preparation("wait_seconds_count")).toEqual({ "battlemap.run": 1 })
        expect(preparation("operation_duration_seconds_count", "battlemap.run")).toEqual({ "": 1 })
        expect(preparation("resumes_total")).toEqual({})
        expect(telemetry.render()).not.toMatch(new RegExp(`Santuário|segredo|Gruta|${d.id}|${d.job}|${id}`))
    })

    it("a falha do provedor é um erro, com a categoria dela", async () => {
        m.generate.mockRejectedValueOnce(Error("rede"))
        await generate(await start(), "plan")
        expect(results("battlemap.run")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "battlemap.run/provider": 1 })
    })

    it("a que caiu volta para a fila, é retomada e conta desde o primeiro início", async () => {
        replies(sanctuary)
        const d = await send(await start(), "plan")
        await crash(d, { metered: { round: d.job, at: Date.now() - 600_000 } })
        await recoverBattlemaps()
        expect(results("battlemap.run")).toEqual({})
        await execute(await jobOf(d))
        expect(results("battlemap.run")).toEqual({ ok: 1 })
        expect(preparation("resumes_total")).toEqual({ "battlemap.run/interrupted": 1 })
        expect(preparation("wait_seconds_count")).toEqual({})
        expect(preparation("operation_duration_seconds_sum")["battlemap.run"]).toBeGreaterThanOrEqual(600)
    })

    it("a interrompida depois do envio se encerra uma vez, mesmo com passadas simultâneas", async () => {
        const d = await send(await start(), "plan")
        await crash(d, { dispatched: true })
        await Promise.all([recoverBattlemaps(), recoverBattlemaps(), call(d.id)])
        expect(results("battlemap.run")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "battlemap.run/internal": 1 })
    })

    it("desligada, a etapa segue igual e nada é gravado para ela", async () => {
        telemetry.configure({ enabled: false })
        replies(sanctuary)
        const d = await send(await start(), "plan")
        await execute(await jobOf(d))
        expect(await jobOf(d)).toMatchObject({ status: "done" })
        expect((await jobOf(d)).metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
    })
})
