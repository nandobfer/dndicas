// node tests/scripts/dnd-183-browser.cjs [chromium|firefox|webkit] — happy-dom não mede leiaute, camadas nem o alvo do clique.
const playwright = require("playwright")
const { build } = require("esbuild")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const tailwind = require("@tailwindcss/postcss")
const postcss = require(require.resolve("postcss", { paths: [require.resolve("@tailwindcss/postcss")] }))

const app = `
import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {WindowProvider, useWindows} from '@/core/context/window-context'
import {TableHeader} from '@/features/campaigns/components/table/TableHeader'
import {TableDock} from '@/features/campaigns/components/table/TableDock'
import {PreparationWindow} from '@/features/campaigns/components/table/PreparationWindow'
import {ReturnToMaster} from '@/features/campaigns/components/table/ReturnToMaster'
import {TableWindow} from '@/features/campaigns/components/window'
import {FloorRequests} from '@/features/campaigns/components/floors/FloorRequests'
import {SceneViewport} from '@/features/campaigns/components/maps/SceneViewport'
import {DiceRollerProvider} from '@/features/dice-roller/components/dice-roll-context'
import {GlobalFabGroup} from '@/features/dice-roller/components/global-fab-group'
import {useTableShell} from '@/features/campaigns/hooks/useTableShell'
function Desk(){
    const {addWindow}=useWindows(), {compact,side}=useTableShell()
    const [open,set]=useState([])
    window.openWindows=(...names)=>set(names)
    window.openEntity=(title='Ladino')=>addWindow({id:title,title,content:'Classe'})
    return <section data-campaign-table className="fixed inset-0 flex flex-col overflow-hidden">
        <TableHeader back="/" campaign="A maldição da ilha de Santo Expedito do Norte" title="Na mesa: Salão submerso do templo esquecido" compact={compact} call={null}
            participants={<span id="who" className="shrink-0">Ana · Na mesa</span>}>
            {['Som','Gravação','Ocultar cursores','Escudo','Preparação','Cenas','Biblioteca','Diário','Fichas','Combate','Testes','Histórico','Qualidade']
                .map(name=><button key={name} className="h-9 shrink-0 px-3" onClick={()=>window.used.push(name)}>{name}</button>)}
        </TableHeader>
        <SceneViewport cover map={{image:'/m',grid:{}}}/>
        <ReturnToMaster name="Aurélio Vasconcelos de Albuquerque" onReturn={()=>window.used.push('master')}/>
        {/* Dois pedidos de descrição longa: não cabem juntos no celular deitado. */}
        <FloorRequests campaign={{me:{role:'owner'},members:[{id:'p',name:'Ana'},{id:'q',name:'Bia'}]}} floors={{busy:false,send:({action,target})=>window.used.push(action+' '+target),
            state:{floors:[],requests:['p','q'].map(id=>({operation:id,memberId:id,tokens:['Aurélio Vasconcelos de Albuquerque','Lobo das montanhas geladas'],
                passage:'Escadaria em caracol da torre norte do templo esquecido',from:'a',to:'b'}))}}}/>
        <div id="top-control" className="absolute right-2 top-[calc(var(--table-top)_+_0.5rem)] size-9"/>
        <div id="bottom-control" className="absolute bottom-[calc(var(--table-bottom)_+_0.5rem)] right-2 size-9"/>
        <PreparationWindow title="Escudo do Mestre" size="shield" close={()=>{}}><input aria-label="Nota"/></PreparationWindow>
        {open.includes('cena')&&<PreparationWindow title="Preparação · Salão submerso do templo esquecido de Santo Expedito do Norte" close={()=>{}}>Cena</PreparationWindow>}
        {open.includes('som')&&<PreparationWindow compact title="Som da mesa" close={()=>{}}>Trilha</PreparationWindow>}
        {open.includes('gravação')&&<TableWindow title="Gravação da sessão" size="recording" close={()=>{}}>Gravando</TableWindow>}
        {compact&&<TableDock side={side}/>}
    </section>
}
document.documentElement.className='dark'
createRoot(document.querySelector('main')).render(<QueryClientProvider client={new QueryClient()}>
    <WindowProvider><DiceRollerProvider><div className="p-4 lg:p-6"><Desk/></div><GlobalFabGroup/></DiceRollerProvider></WindowProvider>
</QueryClientProvider>)`

const mocks = {
    "next/link": `import {forwardRef} from 'react'
        export default forwardRef(function Link({prefetch,...props},ref){return <a ref={ref} {...props} onClick={e=>{e.preventDefault();window.used.push('voltar')}}/>})`,
    "./MapViewport": `import {useEffect} from 'react'
        export function MapViewport({control}){
            useEffect(()=>{control.current={zoom:()=>window.used.push('zoom'),fit(){}}},[control])
            return <canvas id="map" className="size-full" onPointerDown={()=>window.used.push('mapa')}/>
        }`,
    "@/features/owlbear/hooks/use-is-owlbear-available": "export const useIsOwlbearAvailable=()=>false",
    "@/features/owlbear/hooks/use-is-owlbear-catalog-embed": "export const useIsOwlbearCatalogEmbed=()=>false",
    // O botão do Opex depende da sessão: aqui ele tem as mesmas classes de tamanho.
    "@/features/opex-agent/components/OpexFab": `export const useOpexFabEnabled=()=>true
        export const OpexFab=()=><button aria-label="Agente Opex" className="rounded-full p-[1.5px]"><span className="flex rounded-full p-3.5"><i className="size-5"/></span></button>`,
    "next/image": "export default function Image(){return null}",
    "next/navigation": `export const usePathname=()=>'/campanhas/c',useRouter=()=>({}),useParams=()=>({}),useSearchParams=()=>new URLSearchParams()`,
}

async function run() {
    const { outputFiles } = await build({
        stdin: { contents: app, loader: "tsx", resolveDir: process.cwd() },
        write: false,
        bundle: true,
        logLevel: "error",
        jsx: "automatic",
        outdir: "out",
        loader: { ".css": "empty" },
        define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
        plugins: [
            {
                name: "isolated",
                setup(b) {
                    b.onResolve({ filter: /.*/ }, ({ path }) => (Object.hasOwn(mocks, path) ? { path, namespace: "mock" } : null))
                    b.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({ contents: mocks[path], loader: "tsx", resolveDir: process.cwd() }))
                },
            },
        ],
    })
    const from = path.resolve("src/app/globals.css")
    const { css } = await postcss([tailwind()]).process(fs.readFileSync(from, "utf8"), { from })
    const engine = process.argv[2] ?? "chromium", gestures = engine === "chromium"
    const browser = await playwright[engine].launch()
    try {
        for (const [width, height, touch] of [[1920, 1080], [1366, 768], [820, 1180, true], [390, 844, true], [844, 390, true]]) {
            const context = await browser.newContext({ viewport: { width, height }, hasTouch: !!touch })
            const page = await context.newPage()
            page.setDefaultTimeout(10000)
            const errors = []
            page.on("pageerror", (e) => errors.push(e.message))
            await page.route("**/*", (r) => r.fulfill({ contentType: "text/html", body: "<main></main>" }))
            await page.goto("https://test.invalid/")
            await page.evaluate(() => { window.used = [] })
            await page.addStyleTag({ content: css })
            await page.addScriptTag({ content: outputFiles.find((file) => file.path.endsWith(".js")).text })
            const at = `${width}x${height}`
            const strip = page.locator("[data-table-strip]"),
                toggle = strip.getByRole("button", { name: "Ações da mesa" }),
                bar = page.getByTestId("glass-windows-taskbar")
            await toggle.waitFor()
            const open = () => toggle.getAttribute("aria-expanded").then((value) => value === "true")
            const until = async (value) => page.waitForFunction((value) => document.querySelector("[data-table-header-toggle]").getAttribute("aria-expanded") === value, String(value))
            const box = (selector) => page.locator(selector).boundingBox()
            const used = () => page.evaluate(() => window.used.splice(0))

            // Sair da frente para testar o mapa e a barra única.
            await page.getByRole("button", { name: "Minimizar janela Escudo do Mestre" }).click()
            await page.evaluate(() => window.openEntity())
            await page.getByRole("button", { name: "Minimizar janela Ladino" }).click()
            const names = ["Escudo do Mestre", "Ladino"].map((name) => bar.getByRole("button", { name: `Restaurar janela ${name}` }))
            for (const name of names) await name.waitFor()
            await page.waitForTimeout(600)
            const [a, b] = await Promise.all(names.map((name) => name.boundingBox()))
            if (width > 500) assert.ok(Math.abs(a.y - b.y) < 2, `${at}: Ladino e Escudo na mesma linha`)

            const map = await box("#map")
            assert.deepEqual(map, { x: 0, y: 0, width, height }, `${at}: o mapa vai até as quatro bordas`)
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), `${at}: sem rolagem`)
            const closed = await strip.boundingBox(), top = await box("#top-control"), bottom = await box("#bottom-control"), windows = await bar.boundingBox()
            assert.ok(closed.height < 64, `${at}: a faixa tem uma linha`)
            assert.ok(top.y >= closed.y + closed.height, `${at}: controles do topo abaixo da faixa`)
            assert.ok(bottom.y + bottom.height <= windows.y + 1, `${at}: controles da base acima da barra de janelas`)

            // Abrir pelo espaço vazio ou pelo título não move nada.
            const title = await strip.getByRole("heading").boundingBox()
            const point = [title.x + title.width / 2, title.y + title.height / 2]
            if (touch) await page.touchscreen.tap(...point)
            else await page.mouse.move(...point)
            await until(true)
            await page.waitForTimeout(300)
            assert.deepEqual(await box("#map"), map, `${at}: expandir não redimensiona o mapa`)
            assert.deepEqual(await strip.boundingBox(), closed, `${at}: expandir não muda a faixa`)
            assert.deepEqual(await box("#top-control"), top, `${at}: expandir não empurra os controles`)
            await used()
            const action = page.getByRole("button", { name: "Diário" })
            const target = await action.boundingBox()
            assert.ok(target.x >= 0 && target.x + target.width <= width, `${at}: ações dentro da tela`)
            if (touch) await action.tap()
            else await action.click()
            assert.deepEqual(await used(), ["Diário"], `${at}: o clique não chega ao mapa`)

            // Recolher.
            if (touch) await page.touchscreen.tap(width / 2, height * 0.6)
            else await page.mouse.move(width / 2, height * 0.6)
            await until(false)
            assert.equal(await open(), false)
            if (!touch) {
                // Um arraste que cruza a faixa não a abre.
                await page.mouse.down()
                await page.mouse.move(...point, { steps: 5 })
                assert.equal(await open(), false, `${at}: arraste não abre a faixa`)
                await page.mouse.move(width / 2, height * 0.6)
                await page.mouse.up()
            }
            // Em "Ver como" com um pedido pendente: a volta e a resposta, as duas à mão, e nada da barra de zoom.
            await used()
            const first = page.getByRole("region", { name: "Pedido de Ana" }), last = page.getByRole("region", { name: "Pedido de Bia" })
            for (const button of [page.getByRole("button", { name: /Voltar à visão do mestre/ }), first.getByRole("button", { name: "Recusar" })])
                await button[touch ? "tap" : "click"]()
            assert.deepEqual(await used(), ["master", "refuse p"], `${at}: volta e pedido recebem o clique`)
            assert.equal(await page.getByRole("button", { name: /^(Aproximar|Afastar|Restaurar zoom|Ajustar à tela)$/ }).count(), 0, `${at}: sem barra de zoom`)

            // O último pedido, sem sair de "Ver como". O clique do Playwright rolaria até a mesa, que é recortada: aqui só o dedo ou a roda, como a pessoa faria.
            const list = first.locator("xpath=..")
            const scroll = () => list.evaluate((list) => ({ top: list.scrollTop, rest: list.scrollHeight - list.clientHeight - list.scrollTop }))
            // Tocar em Recusar pode ter rolado a lista: ela volta ao topo, para sobrar o que rolar, e cada conferência parte da posição medida.
            await list.evaluate((list) => { list.scrollTop = 0 })
            const start = await scroll(), overflow = start.rest
            if (height < 500) assert.ok(overflow > 1, `${at}: os dois pedidos não cabem, e a lista precisa rolar`)
            const area = await list.boundingBox()
            if (touch && gestures) {
                // Gesto de toque do próprio navegador: ao contrário da roda, ele obedece a `touch-action`.
                const cdp = await context.newCDPSession(page)
                const swipe = () => cdp.send("Input.synthesizeScrollGesture", {
                    x: Math.round(area.x + 30), y: Math.round(area.y + area.height - 10), yDistance: -Math.round(area.height - 20), gestureSourceType: "touch",
                })
                if (overflow > 1) {
                    // Prova de que o gesto acusa o bloqueio: com ele, a lista não sai do lugar.
                    await list.evaluate((list) => { list.style.touchAction = "none" })
                    const before = await scroll()
                    await swipe()
                    await page.waitForTimeout(200)
                    assert.equal((await scroll()).top, before.top, `${at}: o gesto respeita touch-action`)
                    await list.evaluate((list) => { list.style.touchAction = "" })
                }
                for (let i = 0; i < 6; i++) {
                    const before = await scroll()
                    if (before.rest <= 1) break
                    await swipe()
                    await page.waitForTimeout(200)
                    assert.ok((await scroll()).top > before.top, `${at}: o gesto avança a lista`)
                }
                await cdp.detach()
            } else {
                if (touch) console.warn(`${at}: rolagem por toque não conferida, só o chromium a simula`)
                await page.mouse.move(area.x + 30, area.y + 20)
                await page.mouse.wheel(0, 2000)
                await page.waitForTimeout(400)
            }
            const end = await scroll()
            assert.ok(end.rest <= 1 && (overflow <= 1 || end.top > start.top), `${at}: a lista rola até o último pedido`)
            assert.deepEqual(await used(), [], `${at}: rolar a lista não aciona o mapa nem os botões`)
            assert.deepEqual(await box("#map"), map, `${at}: rolar a lista não desloca o mapa`)
            for (const [name, action] of [["Recusar", "refuse q"], ["Liberar", "approve q"]]) {
                const button = last.getByRole("button", { name })
                const covered = await button.evaluate((button) => {
                    const { left, top, width, height } = button.getBoundingClientRect()
                    return [[0.1, 0.5], [0.5, 0.1], [0.5, 0.5], [0.5, 0.9], [0.9, 0.5]].filter(([x, y]) => !button.contains(document.elementFromPoint(left + width * x, top + height * y)))
                })
                assert.deepEqual(covered, [], `${at}: ${name} do último pedido à vista`)
                const { x, y, width: w, height: h } = await button.boundingBox()
                if (touch) await page.touchscreen.tap(x + w / 2, y + h / 2)
                else await page.mouse.click(x + w / 2, y + h / 2)
                assert.deepEqual(await used(), [action], `${at}: ${name} responde ao último pedido`)
            }
            assert.equal(await page.locator("[data-campaign-table]").evaluate((table) => table.scrollTop), 0, `${at}: a mesa não rola`)
            if (!touch) await page.mouse.move(width / 2, height * 0.6)

            // Som, Escudo e Gravação: ir e voltar pela barra de título, por clique e só com o teclado.
            await names[0].click()
            await page.evaluate(() => window.openWindows("som"))
            await page.getByRole("group", { name: "Som da mesa" }).waitFor()
            await page.evaluate(() => window.openWindows("som", "gravação"))
            await page.getByRole("group", { name: "Gravação da sessão" }).waitFor()
            await page.waitForTimeout(600)
            const shortcut = (name) => page.locator("[data-window-actions]").getByRole("button", { name: `Mostrar · ${name}` })
            const focused = (name) => page.waitForFunction((name) => document.activeElement?.matches("[data-window-title]") && document.activeElement.textContent === name, name)
            for (const keyboard of [false, true]) {
                for (const name of ["Escudo do Mestre", "Som da mesa"]) {
                    if (!keyboard) await shortcut(name)[touch ? "tap" : "click"]()
                    else {
                        for (let i = 0; i < 4 && !(await shortcut(name).evaluate((button) => button === document.activeElement)); i++) await page.keyboard.press("Tab")
                        await page.keyboard.press("Enter")
                    }
                    await focused(name)
                }
                // Do som à Gravação, o caminho é o rodapé dele.
                const footer = page.getByText("Mostrar · Gravação da sessão", { exact: true })
                if (!keyboard) await footer[touch ? "tap" : "click"]()
                else {
                    for (let i = 0; i < 8 && !(await footer.evaluate((text) => text.parentElement === document.activeElement)); i++) await page.keyboard.press("Tab")
                    await page.keyboard.press("Enter")
                }
                await focused("Gravação da sessão")
            }
            await page.evaluate(() => window.openWindows("cena"))
            await page.getByRole("button", { name: /^Minimizar janela Preparação/ }).click()
            await page.getByRole("button", { name: "Minimizar janela Escudo do Mestre" }).click()

            // Com a barra cheia e um título longo, os botões globais continuam recebendo o clique.
            for (let i = 0; i < 6; i++) {
                await page.evaluate((title) => window.openEntity(title), `Entidade ${i}`)
                await page.getByRole("button", { name: `Minimizar janela Entidade ${i}` }).click()
            }
            await page.waitForTimeout(600)
            for (const id of ["opex", "search"]) assert.ok(await page.locator(`[data-fab-id=${id}] button`).isVisible(), `${at}: ${id} à vista`)
            const long = await bar.getByRole("button", { name: /^Fechar janela Preparação/ }).evaluate((button) => {
                const { left, top, right, width, height } = button.getBoundingClientRect()
                return { hit: button.contains(document.elementFromPoint(left + width / 2, top + height / 2)), right, limit: button.closest("[data-testid=glass-windows-taskbar]").getBoundingClientRect().right }
            })
            assert.ok(long.hit && long.right <= long.limit, `${at}: o título longo encurta e os botões da entrada ficam na barra`)
            const blocked = await page.locator("[data-testid=global-fab-group] button").evaluateAll((buttons) =>
                buttons.filter((button) => button.offsetWidth).flatMap((button) => {
                    const { left, top, width, height } = button.getBoundingClientRect()
                    return [0.1, 0.5, 0.9].filter((part) => !button.contains(document.elementFromPoint(left + width * part, top + height / 2))).map(() => button.textContent)
                }))
            assert.deepEqual(blocked, [], `${at}: a barra de janelas não cobre os botões globais`)
            assert.deepEqual(errors, [], at)
            await context.close()
            console.log(`ok ${at}`)
        }
    } finally {
        await browser.close()
    }
}
run().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
