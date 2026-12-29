// node tests/scripts/dnd-94-browser.cjs — happy-dom não calcula o alvo do clique por coordenadas.
const { chromium } = require("playwright")
const { build } = require("esbuild")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const tailwind = require("@tailwindcss/postcss")
const postcss = require(require.resolve("postcss", { paths: [require.resolve("@tailwindcss/postcss")] }))

const app = `
import {createRoot} from 'react-dom/client'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {CampaignCallProvider} from '@/features/campaigns/components/call/CampaignCallProvider'
import Table from '@/features/campaigns/components/table/CampaignTable'
import {defaults} from '@/features/campaigns/call/preferences'
const me={id:'a',userId:'u',name:'Ana',role:'player',primaryColor:'#ff0000'}
const campaign={id:'c',accessVersion:1,me,members:[me,{...me,id:'b',name:'Bia'}]}
localStorage.setItem('call:c:u:a',JSON.stringify({...defaults,volume:{b:25},positions:{a:{x:20,y:10}}}))
createRoot(document.querySelector('main')).render(<QueryClientProvider client={new QueryClient()}>
    <CampaignCallProvider campaign={campaign}><Table campaign={campaign}/></CampaignCallProvider>
</QueryClientProvider>)`

const mocks = {
    "next/link": 'export default "a"',
    "../../hooks/useCampaigns": "export function useCampaign(){}",
    "../../hooks/useCampaignRealtime": 'export const presenceLabel=()=>"Online"',
    "../../hooks/useCampaignTable": 'export const useCampaignResource=()=>({data:{version:1,activeScene:{id:"s",name:"Praça"}}})',
    "../../table/realtime/session":
        'import {createContext} from "react";export const TableContext=createContext(null),useTableSession=()=>({})',
    "../preparation/CampaignPreparation": "export const CampaignPreparation=()=>null",
    "../dice/TableDiceHistory": "export const HistoryButton=()=>null,SceneLessHistory=()=>null",
    "@/lib/api": `export const unwrapApi=x=>x,api={post:async()=>({data:{participants:[{identity:'b',memberId:'b'}]}})}`,
    "../tokens/TokenWorkspace": `
        import {DrawingOptions} from '@/features/campaigns/components/tools/DrawingOptions'
        import {MeasurementOptions} from '@/features/campaigns/components/tools/MeasurementOptions'
        export function TokenWorkspace(){return <div className="relative flex min-h-48 min-w-0 flex-1">
            {location.hash==='#draw'?<DrawingOptions mode="draw" style={{color:'#ffffff',width:1}} onKind={()=>window.clicked='draw'}/>:
            <MeasurementOptions options={{mode:'path'}} grid={{unit:'m'}} onChange={()=>window.clicked='measure'}/>}
        </div>}`,
    "livekit-client": `
        import {RemoteAudioTrack, Room as SDKRoom, RoomEvent, Track} from ${JSON.stringify(require.resolve("livekit-client"))}
        export * from ${JSON.stringify(require.resolve("livekit-client"))}
        export const supportsAudioOutputSelection=()=>false
        export class Room extends SDKRoom {
          connect=async()=>{
            const room=this,ctx=room.options.webAudioMix.audioContext,source=ctx.createMediaStreamDestination()
            await ctx.suspend()
            const resume=ctx.resume.bind(ctx)
            ctx.resume=()=>{
                if(window.event?.target?.closest?.('button')?.textContent.trim()!=='Ouvir chamada')
                    return new Promise(resolve=>ctx.addEventListener('statechange',resolve,{once:true}))
                ctx.resume=resume
                return resume()
            }
            window.playback=()=>[room.canPlaybackAudio,ctx.state]
            window.suspend=()=>ctx.suspend()
            let audio=new RemoteAudioTrack(source.stream.getAudioTracks()[0],'test',null,ctx)
            room.remoteParticipants.set('b',{identity:'b',getTrackPublication:source=>source===Track.Source.Microphone?{track:audio}:undefined,
                audioTrackPublications:new Map([['test',{track:audio}]]),setAudioContext(){}})
            window.gain=()=>audio.gainNode.gain.value*(audio.webAudioPluginNodes[0]?.gain.value??1)
            window.replaceMuted=async()=>{
                // O medidor fica entre a saída do SDK e o destino físico, antes da troca.
                const code=\`registerProcessor('peak',class extends AudioWorkletProcessor {
                    process(inputs){
                        let peak=0
                        for(const channel of inputs[0]) for(const sample of channel) peak=Math.max(peak,Math.abs(sample))
                        this.port.postMessage(peak)
                        return true
                    }
                })\`
                const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}))
                await ctx.audioWorklet.addModule(url)
                URL.revokeObjectURL(url)
                const meter=new AudioWorkletNode(ctx,'peak')
                window.peak=0
                window.blocks=0
                meter.port.onmessage=({data})=>{window.peak=Math.max(window.peak,data);window.blocks++}
                meter.connect(ctx.destination)
                Object.defineProperty(ctx,'destination',{value:meter})
                const next=ctx.createMediaStreamDestination(),tone=ctx.createOscillator()
                tone.connect(next)
                tone.start()
                audio=new RemoteAudioTrack(next.stream.getAudioTracks()[0],'replacement',null,ctx)
                room.remoteParticipants.get('b').audioTrackPublications.set('test',{track:audio})
                room.emit(RoomEvent.TrackSubscribed,audio,{track:audio},room.remoteParticipants.get('b'))
            }
            window.resume=async()=>{await ctx.suspend();await room.startAudio()}
          }
        }`,
}

async function run() {
    const { outputFiles } = await build({
        stdin: { contents: app, loader: "tsx", resolveDir: process.cwd() },
        write: false,
        bundle: true,
        jsx: "automatic",
        define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
        plugins: [
            {
                name: "isolated",
                setup(b) {
                    b.onResolve({ filter: /.*/ }, ({ path }) => (Object.hasOwn(mocks, path) ? { path, namespace: "mock" } : null))
                    b.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({
                        contents: mocks[path],
                        loader: "tsx",
                        resolveDir: process.cwd(),
                    }))
                },
            },
        ],
    })
    const from = path.resolve("src/app/globals.css")
    const { css } = await postcss([tailwind()]).process(fs.readFileSync(from, "utf8"), { from })
    const browser = await chromium.launch()
    try {
        for (const mode of ["draw", "measure"]) {
            const page = await browser.newPage({ viewport: { width: 390, height: 780 } })
            page.setDefaultTimeout(3500)
            page.on("pageerror", (e) => console.error(e.message))
            await page.route("**/*", (r) => r.fulfill({ contentType: "text/html", body: "<main></main>" }))
            await page.goto("https://test.invalid/#" + mode)
            await page.addStyleTag({ content: css })
            await page.addScriptTag({ content: outputFiles[0].text })
            await page.getByText("Entrar na chamada").click()
            const grip = page.getByTitle("Arrastar painel de vídeos")
            await grip.waitFor()
            const target = page.locator('section[aria-label^="Opções"] [role=group] button').first()
            // O painel vai para baixo das opções da ferramenta, que continuam recebendo o clique.
            const [from, to] = await Promise.all([grip.boundingBox(), target.boundingBox()])
            await page.mouse.move(from.x + 10, from.y + 10)
            await page.mouse.down()
            await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 })
            await page.mouse.up()
            const { x, y } = await target.evaluate((el) => {
                const box = el.getBoundingClientRect(),
                    x = box.x + box.width / 2,
                    y = box.y + box.height / 2
                if (!document.elementsFromPoint(x, y).some((node) => node.closest("[data-call-overlay]")))
                    throw Error("Sem interseção com o painel de vídeos")
                return { x, y }
            })
            await page.mouse.click(x, y)
            assert.equal(await page.evaluate(() => window.clicked), mode)
            await page.locator("audio").evaluate((el) => el.play())
            assert.equal(await page.locator("audio").evaluate((el) => el.muted && !el.paused), true)
            assert.deepEqual(await page.evaluate(() => window.playback()), [true, "suspended"])
            const listen = page.getByText("Ouvir chamada")
            await listen.click()
            await listen.waitFor({ state: "hidden" })
            assert.deepEqual(await page.evaluate(() => window.playback()), [true, "running"])
            await page.evaluate(() => window.suspend())
            await listen.click()
            await listen.waitFor({ state: "hidden" })
            await page.waitForFunction(() => Math.abs(window.gain() - 0.25) < 0.001)
            assert.equal(await page.locator("audio").evaluate((el) => el.muted), true)
            await page.getByLabel("Configurar chamada").click()
            await page.getByText("Este navegador usa a saída de áudio do sistema.").waitFor()
            await page.getByRole("dialog").getByLabel("Opções de Bia").click()
            await page.getByText("Silenciar para mim").click()
            await page.evaluate(() => window.resume())
            await page.evaluate(() => window.replaceMuted())
            await page.waitForFunction(() => window.blocks >= 150)
            await page.evaluate(() => window.resume())
            await page.waitForFunction(() => window.blocks >= 200)
            assert.equal(await page.evaluate(() => window.peak), 0)
            assert.equal(await page.locator("audio").evaluate((el) => el.srcObject), null)
            const slider = page.getByRole("slider", { name: "Volume de Bia" })
            for (const transition of ["faixa substituída", "mesma faixa"]) {
                await slider.press("ArrowRight")
                assert.equal(await slider.getAttribute("aria-valuenow"), "1")
                await page.waitForFunction(() => window.peak > 0.009)
                const start = await page.evaluate(() => window.blocks)
                await page.waitForFunction((n) => window.blocks >= n + 100, start)
                const peak = await page.evaluate(() => window.peak)
                console.log(transition, "pico de 0% a 1%:", peak)
                assert.ok(peak <= 0.0101)
                await slider.press("ArrowLeft")
                await page.waitForFunction(() => document.querySelector("audio").srcObject === null)
                const muted = await page.evaluate(() => window.blocks)
                await page.waitForFunction((n) => window.blocks >= n + 50, muted)
                await page.evaluate(() => { window.peak = 0 })
            }
            await page.getByText("Voltar a ouvir").click()
            await page.waitForFunction(() => window.peak > 0.1)
            console.log(mode, "OK: clique sobre cartão, saída do sistema, ganho 25% e 0%")
            await page.close()
        }
    } finally {
        await browser.close()
    }
}
run().catch((e) => {
    console.error(e)
    process.exitCode = 1
})
