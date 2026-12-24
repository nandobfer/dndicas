// Laboratório em loopback: usuários de teste, MongoDB e S3 descartáveis. Eventos via SSE local.
const fs = require("node:fs"),
    path = require("node:path"),
    sharp = require("sharp"),
    assert = require("node:assert/strict")
const { chromium } = require("playwright"),
    { build } = require("esbuild")
const tokens = process.argv.includes("--tokens") ? require("./tokens.cjs") : null
const tools = process.argv.includes("--tools") ? require("./tools.cjs") : null
const dice = process.argv.includes('--dice')
// --checks: revoga e devolve a permissão de uma conta durante o ensaio, no HTTP e na sala.
const guard = `import {DomainError} from "@/lib/api/route";const allow=id=>{if(global.labRevoked?.has(id))throw new DomainError(403,"Acesso negado.")};`
const combat=process.argv.includes('--combat')
const checks=process.argv.includes('--checks')
const vision=process.argv.includes('--vision')
const battlemaps = process.argv.includes('--battlemaps') && require('./table-battlemaps.cjs')
// --windows: cada janela e painel da mesa, como mestre e jogador, com medidas de layout.
const windows = process.argv.includes("--windows") && require("./table-windows.cjs")
// --player-light: luz e visão no navegador do jogador durante o arraste, medidas no próprio Canvas.
const light = process.argv.includes("--player-light") && require("./table-player-light.cjs")
const barriers = process.argv.includes("--barriers")||!!light||vision||!!battlemaps||!!windows||process.argv.includes('--floors')
const media = process.argv.includes("--media")||!!windows
const sound = process.argv.includes("--sound") && require("./table-sound.cjs")
// --touch: mestre no desktop, jogador no celular e jogadora no tablet, com toques reais do Chromium.
const touch = windows || (process.argv.includes("--touch") && require("./table-touch.cjs"))
// --floors: mapa em vídeo, dois andares e a travessia, com ffmpeg de verdade no PATH.
const floors = process.argv.includes("--floors") && require("./table-floors.cjs")
const editor = floors || touch || sound || media || process.argv.includes("--editor") || dice || combat || checks || barriers
const live = editor || process.argv.includes("--realtime") ? require("./realtime.cjs") : null
const out = light?'docs/campaigns/dnd-152':floors?'docs/campaigns/dnd-107':windows?'docs/campaigns/dnd-148':touch?'docs/campaigns/dnd-106':sound?'docs/campaigns/dnd-105':checks?'docs/campaigns/dnd-104':battlemaps?'docs/campaigns/dnd-99':vision?'docs/campaigns/dnd-96':barriers ? 'docs/campaigns/dnd-95' : combat ? 'docs/campaigns/dnd-92' : dice ? process.env.DICE_OUT || 'docs/campaigns/dnd-91/revisao-visual' : editor
    ? "docs/campaigns/dnd-109"
    : live
      ? "docs/campaigns/dnd-110"
      : tools
        ? "docs/campaigns/dnd-89"
        : tokens
          ? "docs/campaigns/dnd-88"
          : "docs/campaigns/dnd-87"
const users = ["u", "p", "q"],
    members = users.map((userId, i) => ({
        userId,
        id: userId,
        name: ["Lia", "Rui", "Ada"][i],
        role: i ? "player" : "owner",
        primaryColor: [dice?'#60a5fa':"#ffcb80", "#83f3c1", "#a7bfff"][i],
    }))
global.actorScope = new (require("node:async_hooks").AsyncLocalStorage)()
const streams = new Map()
const inTable = new Set()
global.broker = ({ params }) =>
    Response.json({
        channels: Object.fromEntries(
            [...streams].map(([res, user]) => [params.filter_by_prefix + user + (inTable.has(res) ? "-table" : ""), {}]),
        ),
    })
let dropEvents = false
let recoveryRequests
global.notify = (channels, event, data) => {
    tokens?.event(channels, event, data)
    if (dropEvents || global.combatOffline) return
    for (const [res, user] of streams)
        if (channels.includes("private-campaigns-u-" + user)) res.write(`data: ${JSON.stringify({ event, data })}\n\n`)
}
const lab = {
    countRolls: dice,
    fixtures: {
        "@/features/auth/server/actor": guard+`export const requirePermissionActor=async()=>{const id=global.actorScope.getStore();allow(id);return {id,realUserId:id}};export const getActor=requirePermissionActor`,
        "@/features/users/models/user": `export const User={find:()=>({select:()=>({lean:()=>['u','p','q'].map((_id,i)=>({_id,name:['Lia','Rui','Ada'][i],roles:['r']}))})})}`,
        "@/features/perfix/server/access": guard+`export const roleRows=async()=>[{id:'r',ativo:true,permissoes:['campaigns.play']}]; export const resolveAccess=async id=>({userId:id,realUserId:id,viewAsHeader:'none'}), requireAccess=()=>resolveAccess(global.actorScope.getStore()), requirePermissions=a=>allow(a.userId)`,
        "@/lib/pusher/channels": `export const publishToChannels=global.notify,publishAppEvent=async()=>{}`,
        "@/lib/pusher/server": `export const pusher={},getRawPusherServer=()=>({get:global.broker}),isPusherServerConfigured=()=>true`,
        "@/lib/db": `export const AcaoAuditoria={};export async function dbConnect(){};export async function recordAudit(){}`,
        "@/lib/pusher/public-config": `export async function getPusherPublicConfig(){return null}`,
    },
    exports: `export * from '@/features/campaigns/server/scenes';export * from '@/features/campaigns/server/table';export * from '@/features/campaigns/server/members';export {GET as presence} from '@/app/api/campaigns/[id]/presence/route';export * from '@/features/campaigns/server/tokens';export * from '@/features/campaigns/server/token-assets';export * from '@/features/campaigns/models/preparation';export * from '@/features/campaigns/models/tokens';export {GET as npcs} from '@/app/api/campaigns/[id]/npcs/[[...path]]/route';export {GET as characters} from '@/app/api/campaigns/[id]/characters/[[...path]]/route';export {uploadFile} from '@/lib/storage/s3'`,
    async init(app, id) {
        if(dice)await app.MemberModel.updateOne({campaignId:id,userId:'u'},{$set:{primaryColor:members[0].primaryColor}})
        for (const m of members.slice(1)) await app.MemberModel.create({ ...m, campaignId: id })
        await tokens?.seed(app, id)
        if (live) {
            await live.seed(app, id)
            if (sound) await sound.seed(app)
            if (floors) floors.seed(app, id)
            if (media && !windows) await app.Characters.updateOne({campaignId:id}, {$set:{'sheet.slug':'lia','sheet.userId':'p'}})
            if (light) await light.seed(app, id)
            if (vision) await (await import("./table-vision.cjs")).seed(app, id)
            for (const m of members) m.id = String((await app.MemberModel.findOne({ campaignId: id, userId: m.userId }))._id)
        }
        if (tools) for (const m of members) m.id = String((await app.MemberModel.findOne({ campaignId: id, userId: m.userId }))._id)
    },
    async serve({ req, res, app, url, id, NextRequest, css }) {
        if(url.pathname==='/papel.webp'||/^\/(sounds|textures|dice)\/[\w./-]+$/.test(url.pathname)){
            res.end(fs.readFileSync('public'+url.pathname))
            return true
        }
        if (url.pathname === "/campanhas/mesa-offline.js") {
            res.setHeader("Content-Type", "application/javascript")
            res.end(fs.readFileSync("public/campanhas/mesa-offline.js"))
            return true
        }
        const user = req.headers.cookie?.match(/account=(\w+)/)?.[1]
        if (!users.includes(user)) {
            res.writeHead(403)
            res.end()
            return true
        }
        if (url.pathname === "/events") {
            res.writeHead(200, { "Content-Type": "text/event-stream" })
            res.write(": ready\n\n")
            streams.set(res, user)
            if (url.searchParams.has("mesa")) inTable.add(res)
            req.on("close", () => {
                streams.delete(res)
                inTable.delete(res)
            })
            return true
        }
        if (url.pathname.startsWith("/campanhas/")) {
            if (user === "q" && recoveryRequests && url.searchParams.get("mesa") === "1") {
                const method = req.method
                const status = recoveryRequests.some((r) => r.method === method) ? 200 : method === "HEAD" ? 502 : 503
                recoveryRequests.push({ method, status })
                if (status >= 500) {
                    res.writeHead(status, { "Cache-Control": "no-store" })
                    res.end("Proxy indisponível")
                    return true
                }
            }
            res.setHeader("Content-Type", "text/html; charset=utf-8")
            res.end(
                `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>${css}</style><script>document.documentElement.className="dark"</script><body class="bg-slate-950 text-white"><header style="height:${touch || process.argv.includes("--editor") ? 0 : 64}px"></header>${touch ? '<div class="safe-frame relative min-h-dvh w-full overflow-clip">' : ""}<main class="p-4 lg:p-6"></main>${touch ? "</div>" : ""}<script>window.campaign=${JSON.stringify({ id, me: members.find((m) => m.userId === user), members, name: "A torre de sal", ownerName: "Lia", status: "active", accessVersion: 1 })}</script><script src="/lab.js"></script>`,
            )
            return true
        }
        if (media && url.pathname === '/pdfjs-dist/build/pdf.worker.min.mjs') {
            res.setHeader('Content-Type','text/javascript')
            res.end(fs.readFileSync(require.resolve('pdfjs-dist/build/pdf.worker.min.mjs')))
            return true
        }
        if (url.pathname === "/lab.js") {
            res.setHeader("Content-Type", "text/javascript")
            res.end(lab.js)
            return true
        }
        if (!url.pathname.startsWith(`/api/campaigns/${id}/`) && !(media && url.pathname===`/api/campaigns/${id}`)) return false
        const [section, ...parts] = url.pathname.split("/").slice(4)
        if (live && section === "table" && parts[0] === "realtime") {
            try {
                return await live.access(req, res, app, id, user)
            } catch (error) {
                if (error.name !== "DomainError" || ![403, 404].includes(error.status)) throw error
                res.writeHead(error.status, { "Content-Type": "application/json" })
                res.end(JSON.stringify({ success: false, message: "Acesso indisponível." }))
                return true
            }
        }
        if (section === "remove" && user === "u") {
            const member = await app.MemberModel.findOne({ campaignId: id, userId: "q" })
            await app.removeMember(id, user, String(member._id))
            res.end()
            return true
        }
        if (windows && section === "recordings") return (windows.recordings({ req, res, url, user }), true)
        const sceneId = section === "scenes" && ["tokens", "barriers"].includes(parts[1]) ? parts[0] : undefined
        const handler =
            section === "places" ? app.placeRoute :
            section === "table" && parts[0] === "floor" ? app.floorRoute :
            section === "table" && parts[0] === "transitions" ? app.transitionRoute :
            section === "table" && parts[0] === "playback" ? app.playbackRoute :
            section === "table" && parts[0] === "video" ? app.videoRoute :
            battlemaps && section==='battlemaps'?app.battlemapRoute:
            live && section === 'sound' ? app.soundRoute :
            touch?.media && section === 'call' ? (req.method === 'POST' ? app.callAdmit : app.callRoster) :
            media && !section ? app.detail : media && section === 'media' ? app.mediaRoute :
            section==='table'&&parts[0]==='checks'?app.checksRoute:
            section==='table'&&parts[0]==='exploration'?app.explorationRoute:
            sceneId && parts[1] === "barriers" ? app.barrierRoute :
            section==='table'&&parts[0]==='combat'?(parts.splice(0,2),app.combatRoute):
            section==='table' && parts[0]==='rolls' ? (parts.shift(),parts.length?app.lookupRoute:app.historyRoute) :
            section === "table" && ["drawings", "tools", "commands", "operations"].includes(parts[0])
                ? app[parts.shift()]
                : sceneId
                  ? app.draftTokens
                  : section === "token-assets"
                    ? app.uploadToken
                    : section === "table" && parts[0] === "tokens"
                      ? app.tableTokens
                      : section === "npcs" || section === "characters"
                        ? app[section]
                        : section === "presence"
                          ? app.presence
                          : section === "maps"
                            ? app.GET
                            : section === "scenes"
                              ? app.sceneRoute
                              : parts.length
                                ? app.imageRoute
                                : app.tableRoute
        const request = new NextRequest(url, {
            method: req.method,
            headers: req.headers,
            body: req.method === "GET" ? undefined : req,
            duplex: "half",
        })
        const response = await global.actorScope.run(user, () =>
            handler(request, {
                params: Promise.resolve({
                    id,
                    sceneId,
                    operationId: parts[0],
                    path: sceneId ? parts.slice(2) : handler === app.tableTokens ? parts.slice(1) : parts,
                    version: parts[1],
                }),
            }),
        )
        res.writeHead(response.status, Object.fromEntries(response.headers))
        res.end(Buffer.from(await response.arrayBuffer()))
        return true
    },
}
lab.exports += `;export * from '@/features/campaigns/server/tools';export * from '@/features/campaigns/server/drawings'`
lab.exports += `;export * from '@/features/campaigns/server/combat'`
if (barriers) lab.exports += `;export {route as barrierRoute} from '@/features/campaigns/server/barriers'`
if (battlemaps) {
    global.labSharp = sharp
    lab.exports += `;export {route as battlemapRoute} from '@/features/campaigns/server/battlemaps/route'`
    Object.assign(lab.fixtures,battlemaps.fixtures)
}
if (editor)
    lab.exports += `;export {commands} from '@/features/campaigns/server/table-commands';export {GET as operations} from '@/app/api/campaigns/[id]/table/operations/[operationId]/route'`
if (live) {
    lab.exports += `;export * from '@/features/campaigns/server/dice-rolls'`
    lab.exports += `;export {checksRoute} from '@/features/campaigns/server/checks'`
    lab.live = true
    lab.exports += `;export * from '@/features/campaigns/server/realtime/room';export * from '@/features/hocuspocus/server/lifecycle'`
    lab.fixtures["@/features/auth/auth-options"] = "export const currentSessionVersion=async()=>0,authOptions={}"
}
if (live) lab.exports += `;export {placeRoute} from '@/features/campaigns/server/floors/places';export {floorRoute,transitionRoute} from '@/features/campaigns/server/floors/route';export {playbackRoute} from '@/features/campaigns/server/map-playback'`
if (floors) lab.exports += `;export * from '@/features/campaigns/models/floors'`
if (live) lab.exports += `;export {soundRoute} from '@/features/campaigns/server/sound/route'`
if (touch?.media) {
    lab.exports += `;export {GET as callRoster,POST as callAdmit} from '@/app/api/campaigns/[id]/call/access/route'`
    Object.assign(lab.fixtures, touch.media.fixtures)
}
if (media) {
    global.labSharp = sharp
    lab.exports += `;export {mediaRoute} from '@/features/campaigns/server/media/route';export {GET as detail} from '@/app/api/campaigns/[id]/route'`
    lab.fixtures['@/features/ai/server/settings'] = `export const getImageGeneratorSettings=async()=>({availability:{available:true},settings:{provider:'openai',model:'gpt-image-1'}})`
    global.labDispatches = []
    lab.fixtures['@/features/ai/server/image-generator'] = `export async function generateAndStoreDndImage({privateGeneration:job,referenceImages}){
        if(referenceImages.length !== 1) throw Error('Esperada uma referência')
        await job.dispatch(); global.labDispatches.push(job.dedupKey)
        const buffer=await global.labSharp(referenceImages[0].data).modulate({hue:global.labDispatches.length===2?155:240}).png().toBuffer();
        await job.save({buffer,mimeType:'image/png',referencesUsed:1})}`
}
async function main() {
    const postcss = require(require.resolve("postcss", { paths: [require.resolve("@tailwindcss/postcss")] }))
    const css = (
        await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css", "utf8"), {
            from: path.resolve("src/app/globals.css"),
        })
    ).css
    const fixtures = {
        '@/core/hooks/useAuth':`export const useAuth=()=>({userId:campaign.me.userId,isSignedIn:true,isLoaded:true})`,
        "next/navigation": `export const useRouter=()=>({replace:()=>document.body.innerText='Acesso revogado'});const query=new URLSearchParams(location.search);export const usePathname=()=>location.pathname;export const useSearchParams=()=>query`,
        "next/link": 'export default "a"',
        "@/features/rules/components/entity-renderers": "export function renderEntity(){}",
        "./CampaignCharacters": "export function CampaignCharacters(){}",
        "./CampaignNpcs": "export function CampaignNpcs(){}",
        "../hooks/useCampaigns": `import {useCampaignRealtime} from '@/features/campaigns/hooks/useCampaignRealtime';export function useCampaign(){useCampaignRealtime(campaign.me.userId,campaign.id);return {data:campaign}};export const useCampaignAction=()=>({}),useSaveCampaign=()=>({}),useInviteLink=()=>({link:{data:{}},rotate:{}})`,
        "@/lib/pusher/client": `const events=new EventSource('/events'+location.search),listeners=new Map();events.onmessage=e=>{const {event,data}=JSON.parse(e.data);listeners.get(event)?.(data)};const c={bind:(k,v)=>listeners.set(k,v),unbind:k=>listeners.delete(k)};export const isPusherClientAvailable=()=>true,acquireChannel=name=>name.startsWith('presence-')?{bind:(k,v)=>{if(k==='pusher:subscription_succeeded')queueMicrotask(v)},unbind(){}}:c,releaseChannel=()=>{},getPusherClient=()=>({connection:c})`,
    }
    fixtures['@/lib/pusher/client']+=';export function resetPusherClient(){}'
    if (!media) fixtures['../../hooks/useCampaigns'] = fixtures['../hooks/useCampaigns']
    fixtures['@/features/rules/components/entity-renderers']+=';export const ENTITY_RENDERERS={}'
    if(combat || media){delete fixtures['./CampaignCharacters'];delete fixtures['./CampaignNpcs']}
    // O botão global de dados mora no layout do app; `LabDice` usa a mesma ligação para abrir a barra da mesa.
    const js = await build({
        stdin: {
            loader: "tsx",
            resolveDir: process.cwd(),
            contents: `import {WindowProvider} from '@/core/context/window-context';import {GlassTooltipProvider} from '@/components/ui/glass-tooltip';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {CampaignPage} from '@/features/campaigns/components/CampaignPage';import {useEffect as onMount,useRef as keep} from 'react';import {useTableDice} from '@/features/dice-roller/components/table-dice-fab';function LabDice(){const dice=useTableDice(),button=keep(null),used=keep(false);onMount(()=>{if(!dice||used.current||!${dice || checks})return;used.current=true;dice.expand(button.current)},[dice]);return <button ref={button} aria-label='Abrir dados da mesa' hidden={!dice} style={{position:'fixed',right:16,bottom:16,width:44,height:44,zIndex:45}} onClick={()=>dice.expand(button.current)}>d20</button>}createRoot(document.querySelector('main')).render(<QueryClientProvider client={new QueryClient()}><WindowProvider><GlassTooltipProvider><CampaignPage campaignId={campaign.id} table={location.search==='?mesa=1'}/>${live ? '<LabDice/>' : ''}</GlassTooltipProvider></WindowProvider></QueryClientProvider>)`,
        },
        bundle: true,
        jsx: "automatic",
        write: false,
        loader: { ".css": "empty" },
        define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_BASE_PATH": '""', ...(media ? {'import.meta.url':'window.labUrl'} : {}) },
        plugins: [
            {
                name: "local",
                setup(b) {
                    if(dice)b.onLoad({filter:/\/hooks\/useCampaignDice\.ts$/},({path:file})=>({
                        contents:fs.readFileSync(file,'utf8').replace('color: c.me.primaryColor','color: window.labColor ?? c.me.primaryColor'),loader:'ts'
                    }))
                    if(dice) b.onLoad({filter:/\/visual\/dice-surface\.ts$/},({path:file})=>({
                        contents:fs.readFileSync(file,'utf8')
                            .replace('events.started?.(launch.result)', ';(window.labStarts ??= []).push(launch.result.rollId); events.started?.(launch.result)')
                            .replace('events.settled(launch.result,',';(window.labFaces ??= {})[id] = faces ?? null; events.settled(launch.result,'),loader:'ts'
                    }))
                    if (live?.baseline)
                        b.onLoad({ filter: /\/src\/features\/campaigns\/.*\.tsx?$/ }, ({ path: file }) => ({
                            contents: fs.readFileSync(path.resolve(process.env.LAB_BASE_ROOT, path.relative(process.cwd(), file)), "utf8"),
                            loader: file.endsWith("tsx") ? "tsx" : "ts",
                        }))
                    b.onResolve({ filter: /.*/ }, (a) =>
                        Object.hasOwn(fixtures, a.path) ? { path: a.path, namespace: "local" } : undefined,
                    )
                    b.onLoad({ filter: /.*/, namespace: "local" }, (a) => ({ contents: fixtures[a.path], resolveDir: process.cwd() }))
                },
            },
        ],
    })
    lab.js = 'window.process={env:{NODE_ENV:"production"}};' + (media ? 'window.labUrl=document.currentScript.src;' : '') + js.outputFiles[0].text
    const local = await require("./preview.cjs").preview(css, lab)
    let browser
    try {
        browser = await chromium.launch({ args: touch?.media?.args })
        fs.mkdirSync(out, { recursive: true })
        const base = local.origin + "/api/campaigns/" + local.id,
            route = local.origin + "/campanhas/" + local.id + "?mesa=1"
        const pages = await Promise.all(
            users.map(async (value, i) => {
                const context = await browser.newContext({
                    ...((live && (!dice || i < 2) && !process.argv.includes("--no-video")) || ((tools || tokens) && i === 2)
                        ? { recordVideo: { dir: live ? require("node:os").tmpdir() : out, size: { width: 980, height: 720 } } }
                        : {}),
                    viewport: [
                        { width: 1366, height: 768 },
                        { width: 1920, height: 1080 },
                        { width: 980, height: 720 },
                    ][i],
                    ...(touch || light)?.contexts?.[i],
                })
                const p = await context.newPage()
                await p.context().addCookies([{ name: "account", value, url: local.origin }])
                p.on("pageerror", (e) => console.error(e.message))
                p.on("response", (r) => {
                    if (r.status() >= 400) console.log(r.status(), r.url())
                })
                return p
            }),
        )
        const [master, p, q] = pages,
            masterContext = await browser.newContext({ storageState: await master.context().storageState() })
        const ready = (page) =>
            page
                .locator('canvas[aria-label="Mapa"][aria-busy="false"]')
                .last()
                .waitFor()
        async function command(path, data, revision = 1, version = 0, method = "POST") {
            const r = await master.request.fetch(base + path, {
                method,
                data,
                headers: {
                    "X-Operation": crypto.randomUUID(),
                    ...(barriers ? { "X-Access-Version": "1" } : {}),
                    "X-Map-Name": "Fortaleza",
                    "If-Match": String(revision),
                    "X-Table-Version": String(version),
                    "Content-Type": Buffer.isBuffer(data) ? "image/png" : "application/json",
                },
            })
            if (!r.ok()) throw Error(await r.text())
            return (await r.json()).data
        }
        const baseMap = sharp(
            Buffer.from(
                `<svg width="1600" height="1000" xmlns="http://www.w3.org/2000/svg"><rect width="1600" height="1000" fill="#173041"/><path d="M120 100H600V400H1000V100H1480V900H1000V600H600V900H120Z" fill="#416469" stroke="#afa281" stroke-width="40"/><circle cx="360" cy="500" r="160" fill="#203842" stroke="#a88f71" stroke-width="18"/></svg>`,
            ),
        )
        if(process.argv.includes('--large'))baseMap.extend({right:6400,bottom:3000,background:'#173041'})
        const png=await baseMap.png().toBuffer()
        const map = await command("/maps", png),
            v = await command("/maps/" + map.id, { grid: map.grid }, 1, 0, "PATCH")
        const a = await command("/scenes", { name: "Entrada", mapId: map.id, mapVersionId: v.versionId })
        // Os ensaios com sala preparam a Entrada antes de ativá-la, e o servidor só aceita preparação em cena fora da mesa (DND-159).
        const opening = (live && !battlemaps) || tokens ? await command("/scenes", { name: "Antessala", mapId: map.id, mapVersionId: v.versionId }) : a
        await command("/scenes/" + opening.id + "/activate", {})
        if (live)
            try {
                return await live.run({ pages, route, base, out, command, scene: a.id, mapId:map.id,mapVersionId:v.versionId })
            } catch (error) {
                if (process.env.LAB_FAILURES) await Promise.all(pages.map((page, i) => page.screenshot({ path: `${process.env.LAB_FAILURES}/falha-${i}.png` }).catch(() => {})))
                throw error
            }
        if (tools) return await tools.run({ pages, route, base, out, command, scene: a.id, map })
        if (tokens) return await tokens.run({ pages, route, base, out, command, scene: a.id })
        const shot = async (page, name) => {
            await page.waitForFunction(() =>
                [...document.querySelectorAll("canvas")].every(
                    (c) => !c.clientWidth || (c.width >= c.clientWidth && c.height >= c.clientHeight),
                ),
            )
            return page.screenshot({ path: `${out}/${name}.jpg`, quality: 80, animations: "disabled" })
        }
        await Promise.all(
            pages.map(async (page) => {
                await page.goto(route)
                await page.getByText("Na mesa: Entrada").waitFor()
                await page.locator('canvas[aria-label="Mapa"][aria-busy="false"]').waitFor()
            }),
        )
        await p.getByLabel("Aproximar").click()
        await q.getByLabel("Afastar").click()
        const button = (name) => master.getByRole("button", { name, exact: true }).click()
        const other = await command("/maps", await sharp(png).flop().negate({ alpha: false }).png().toBuffer())
        await command("/maps/" + other.id, { name: "Ruínas", grid: other.grid }, 1, 0, "PATCH")
        await button("Cenas")
        await button("Nova cena")
        const editor = master.locator("[data-glass-window]").filter({ has: master.getByLabel("Nome da cena") })
        const handle = editor.locator(".cursor-grab")
        await handle.hover()
        const startX = (await editor.boundingBox()).x
        await master.mouse.down()
        await master.mouse.move(startX + 620, 90, { steps: 18 })
        await master.mouse.up()
        const settle = () =>
            master.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
        await settle()
        const moved = (await editor.boundingBox()).x
        assert.ok(moved > startX + 50)
        await master.getByLabel("Nome da cena").fill("Cripta")
        await settle()
        assert.ok(Math.abs((await editor.boundingBox()).x - moved) < 2)
        await master
            .getByText(/Ruínas · v2/)
            .last()
            .click()
        await master
            .locator('canvas[aria-label="Mapa"][aria-busy="false"]')
            .nth(1)
            .waitFor()
        await master
            .locator("button:has(svg.lucide-minus)")
            .filter({ hasNot: master.locator("span") })
            .evaluateAll((nodes) =>
                nodes
                    .filter((n) => !n.ariaLabel)
                    .at(-1)
                    .click(),
            )
        await master.locator("button:visible:has(svg.lucide-x)").first().click()
        await master.getByRole("alertdialog").getByText("Voltar").click()
        await master.getByText(/Restaurar · Preparando/).click()
        assert.equal(await master.getByLabel("Nome da cena").inputValue(), "Cripta")
        await Promise.all(pages.map((page, i) => shot(page, "preparo-" + i)))
        await button("Salvar preparação")
        const start = Date.now()
        await button("Ativar cena")
        await Promise.all(pages.map((page) => page.getByRole("heading", { name: "Na mesa: Cripta", exact: true }).waitFor()))
        console.log("clique até três títulos (ms)", Date.now() - start)
        await Promise.all(pages.map(ready))
        console.log("clique até três imagens (ms)", Date.now() - start)
        await Promise.all(pages.map((page, i) => shot(page, "ativa-" + i)))
        await master.getByRole("article").filter({ hasText: "Entrada" }).getByText("Preparar").click()
        await master.getByLabel("Nome da cena").fill("Entrada sul")
        await command("/scenes/" + a.id, { name: "Entrada norte", mapId: map.id, mapVersionId: v.versionId }, 1, 2, "PATCH")
        await button("Salvar preparação")
        await master.getByText("Recarregar sem perder rascunho").waitFor()
        await shot(master, "conflito")
        await master.reload()
        await master.getByRole("link", { name: "Voltar ao lobby" }).click()
        await master.getByText("Entrar na mesa").waitFor()
        await shot(master, "lobby")
        await p.context().setOffline(true)
        await p.getByText(/Reconectando/).waitFor()
        await shot(p, "offline")
        // Ada recarrega; Rui mantém a aplicação montada para comparar os dois caminhos.
        await q.evaluate(async () => {
            await navigator.serviceWorker.ready
        })
        const ada = master.getByText("Ada", { exact: true }).locator("..")
        await ada.getByText("Na mesa").waitFor()
        await q.context().setOffline(true)
        await q.reload()
        await q.getByRole("heading", { name: "Mesa indisponível" }).waitFor()
        await ada.getByText("Offline").waitFor()
        await shot(q, "recarga-offline")
        await command("/scenes/" + a.id + "/activate", {}, 2, 2)
        const image = q.waitForResponse((r) => r.url() === base + "/table/image/3" && r.ok())
        recoveryRequests = []
        await q.context().setOffline(false)
        await q.getByRole("heading", { name: "Na mesa: Entrada norte" }).waitFor()
        assert.deepEqual(recoveryRequests, [
            { method: "HEAD", status: 502 },
            { method: "HEAD", status: 200 },
            { method: "GET", status: 503 },
            { method: "HEAD", status: 200 },
            { method: "GET", status: 200 },
        ])
        console.log("Recuperação sem intervenção:", recoveryRequests)
        await ready(q)
        assert.deepEqual(await (await image).body(), await (await master.request.get(base + "/table/image/3")).body())
        await ada.getByText("Na mesa").waitFor()
        await q.getByText("Ada", { exact: true }).locator("..").getByText("Na mesa").waitFor()
        await shot(q, "recarga-retorno")
        await p.context().setOffline(false)
        await p.getByText("Na mesa: Entrada norte").waitFor()
        await ready(p)
        await shot(p, "retorno")
        await master.request.post(base + "/remove")
        await q.getByText("Acesso revogado").waitFor()
        await shot(q, "remocao")
        await master.close()
        for (const zoom of [80, 100, 125, 150]) {
            await p.evaluate((z) => (document.body.style.zoom = z + "%"), zoom)
            await shot(p, "zoom-" + zoom)
        }
        await p.evaluate(() => (document.body.style.zoom = "100%"))
        await p.setViewportSize({ width: 390, height: 844 })
        await p.getByLabel("Ajustar à tela").click()
        await shot(p, "mobile")
        await p.getByText("Voltar ao lobby").click()
        await p.getByText("Entrar na mesa").click()
        await ready(p)
        await shot(p, "sem-mestre")
        dropEvents = true
        await masterContext.request.fetch(base + "/scenes/" + a.id, {
            method: "DELETE",
            headers: { "X-Operation": crypto.randomUUID(), "If-Match": "2", "X-Table-Version": "3" },
        })
        await p.getByText("Aguardando uma cena.").waitFor()
        await shot(p, "vazia")
    } finally {
        live?.stop()
        touch?.media?.stop()
        await browser?.close()
        await local.close()
    }
}
main().catch((e) => {
    console.error(e)
    process.exitCode = 1
})
