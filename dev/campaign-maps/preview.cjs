// Prévia em loopback. Usa o handler da aplicação e o cliente de storage contra serviços descartáveis.
const id = "0123456789abcdef12345678"
exports.preview = async function (css, table) {
    const { createServer } = await import("node:http")
    const { mkdtempSync, rmSync } = await import("node:fs")
    const { join, resolve } = await import("node:path")
    const {
        default: { MongoMemoryReplSet },
    } = await import("mongodb-memory-server")
    const { default: S3rver } = await import(require.resolve("s3rver"))
    const { build } = await import("esbuild")
    const { NextRequest } = await import("next/server.js")
    const { default: mongoose } = await import("mongoose")
    const dir = mkdtempSync(resolve("node_modules/.map-preview-"))
    const storage = new S3rver({
        address: "127.0.0.1",
        port: 0,
        directory: join(dir, "storage"),
        silent: true,
        // O navegador envia o vídeo direto ao armazenamento, em outra porta.
        configureBuckets: [{ name: "mapas", configs: ['<CORSConfiguration><CORSRule><AllowedOrigin>*</AllowedOrigin><AllowedMethod>PUT</AllowedMethod><AllowedHeader>*</AllowedHeader></CORSRule></CORSConfiguration>'] }],
    })
    let db, server
    async function close() {
        server?.close()
        await mongoose.disconnect()
        await db?.stop()
        await storage.close()
        rmSync(dir, { recursive: true, force: true })
    }
    try {
        const { port } = await storage.run()
        db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
        await mongoose.connect(db.getUri())
        const fixtures = {
            "@/features/auth/server/actor": `export const requirePermissionActor=async()=>({id:'u'})`,
            "@/lib/db": `export async function dbConnect(){};export async function recordAudit(){}`,
            "@/lib/pusher/channels": `export async function publishToChannels(){}`,
            "@/lib/integrations/debug": `export const integrationDebug=()=>({step(){},request(){},success(){},error(){}}),debugFetch=()=>fetch`,
            "@/lib/integrations/config": `export const getIntegration=async()=>({version:'local',values:{endpoint:'http://127.0.0.1:${port}',bucket:'mapas',region:'us-east-1',accessKey:'S3RVER',secretKey:'S3RVER'}})`,
        }
        if(table)Object.assign(fixtures,table.fixtures)
        if(table?.live)fixtures['@/lib/integrations/config']+=';export const getIntegrationConfig=()=>global.labHocusConfig(),getInternalBaseUrl=async()=>"http://127.0.0.1"'
        const outfile = join(dir, "routes.cjs")
        await build({
            stdin: {
                resolveDir: process.cwd(),
                contents: `export * from '@/app/api/campaigns/[id]/maps/[[...path]]/route';export * from '@/features/campaigns/models';export * from '@/features/campaigns/models/maps';${table?.exports??''}`,
            },
            bundle: true,
            platform: "node",
            packages: "external",
            outfile,
            plugins: [
                {
                    name: "local",
                    setup(b) {
                        if (table?.countRolls) b.onLoad({ filter: /\/dice-roller\/server\/dice-engine\.ts$/ }, ({ path }) => ({
                            contents: require('node:fs').readFileSync(path, 'utf8').replace('const randomInt = options.randomInt',
                                'globalThis.labDraws++; const randomInt = options.randomInt'),
                            loader: 'ts',
                        }))
                        // Hocuspocus próprio do laboratório, sem tocar no serviço compartilhado da porta 3011.
                        if (process.env.LAB_HOCUS_PORT) b.onLoad({ filter: /\/hocuspocus\/server\/environment\.ts$/ }, ({ path }) => ({
                            contents: require('node:fs').readFileSync(path, 'utf8').replace('127\\.0\\.0\\.1:3011', '127\\.0\\.0\\.1:' + Number(process.env.LAB_HOCUS_PORT)),
                            loader: 'ts',
                        }))
                        b.onResolve({ filter: /^@\// }, (a) =>
                            Object.hasOwn(fixtures, a.path) ? { namespace: "local", path: a.path } : undefined,
                        )
                        b.onLoad({ filter: /.*/, namespace: "local" }, (a) => ({ contents: fixtures[a.path], resolveDir: process.cwd() }))
                    },
                },
            ],
        })
        const { default: app } = await import(outfile)
        await app.CampaignModel.create({ _id: id, name: "Mesa", ownerId: "u" })
        await app.MemberModel.create({ campaignId: id, userId: "u", role: "owner", primaryColor: "#ffffff" })
        await Promise.all([app.Maps.init(), app.MapAssets.init(), app.MapVersions.init()])
        if(table)await table.init(app,id)
        const prefix = `/api/campaigns/${id}/maps`
        server = createServer(async (req, res) => {
            try {
                const url = new URL(req.url, "http://127.0.0.1")
                if(table&&await table.serve({req,res,app,url,id,NextRequest,css}))return
                if (url.pathname === "/") {
                    res.setHeader("Content-Type", "text/html; charset=utf-8")
                    return res.end(
                        `<style>${css}</style><body class="dark bg-slate-950 text-white"><header style="height:68px"></header><main class="mx-auto max-w-6xl p-5"></main></body>`,
                    )
                }
                if (!url.pathname.startsWith(prefix) || !["GET", "POST", "PATCH"].includes(req.method)) {
                    res.writeHead(404)
                    return res.end()
                }
                const request = new NextRequest(url, {
                    method: req.method,
                    headers: req.headers,
                    body: req.method === "GET" ? undefined : req,
                    duplex: "half",
                })
                const result = await app[req.method](request, {
                    params: Promise.resolve({ id, path: url.pathname.slice(prefix.length).split("/").filter(Boolean) }),
                })
                res.writeHead(result.status, Object.fromEntries(result.headers))
                res.end(Buffer.from(await result.arrayBuffer()))
            } catch (e) {
                console.error(e.message)
                res.writeHead(500)
                res.end()
            }
        })
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
        return { close, id, prefix, origin: `http://127.0.0.1:${server.address().port}` }
    } catch (e) {
        await close()
        throw e
    }
}
