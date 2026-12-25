// node tests/scripts/dnd-163-browser.cjs [chromium|firefox|webkit] — happy-dom não calcula camadas nem o alvo do clique.
const playwright = require("playwright")
const { build } = require("esbuild")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const tailwind = require("@tailwindcss/postcss")
const postcss = require(require.resolve("postcss", { paths: [require.resolve("@tailwindcss/postcss")] }))

const app = `
import {createRoot} from 'react-dom/client'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {GlassHeader} from '@/components/ui/glass-header'
import {WindowProvider, useWindows} from '@/core/context/window-context'
function Open(){
    const {addWindow}=useWindows()
    window.openWindow=(id,x,width)=>addWindow({id,title:id,content:'conteúdo',initialPosition:{x,y:64},initialSize:{width,height:'300px'}})
    return null
}
document.documentElement.className='dark'
createRoot(document.querySelector('main')).render(<QueryClientProvider client={new QueryClient()}>
    <WindowProvider><GlassHeader/><Open/></WindowProvider>
</QueryClientProvider>)`

const mocks = {
    "next/link": `import {forwardRef} from 'react'
        export default forwardRef(function Link({prefetch,onClick,...props},ref){
            return <a ref={ref} {...props} onClick={e=>{e.preventDefault();window.visited.push(props.href);onClick?.(e)}}/>
        })`,
    "next/image": "export default function Image(){return null}",
    "next/navigation": `export const usePathname=()=>'/',useRouter=()=>({}),useParams=()=>({}),useSearchParams=()=>new URLSearchParams()`,
    "@/core/hooks/useAuth": `export const useAuth=()=>({isLoaded:true,isSignedIn:true,can:()=>true,fullName:'Ana',email:'a@b.c',imageUrl:null})`,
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
    const name = process.argv[2] ?? "chromium"
    const browser = await playwright[name].launch()
    try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 768 } })
        page.setDefaultTimeout(10000)
        page.on("pageerror", (e) => console.error(e.message))
        await page.route("**/*", (r) => r.fulfill({ contentType: "text/html", body: "<main></main>" }))

        const panel = page.locator("#header-category-panel")
        const win = (id = "Teste") => page.getByRole("group", { name: id })
        const category = (label) => page.getByRole("button", { name: label, exact: true })
        const visited = () => page.evaluate(() => window.visited)
        const center = async (locator) => {
            const box = await locator.boundingBox()
            return [box.x + box.width / 2, box.y + box.height / 2]
        }
        /** Espera a posição parar: os cliques daqui são por coordenadas. */
        const still = (locator) => locator.evaluate(async (node) => {
            for (let last = "", same = 0; same < 5; ) {
                await new Promise(requestAnimationFrame)
                const { x, y, width, height } = node.getBoundingClientRect()
                const now = [x, y, width, height].join()
                same = now === last ? same + 1 : 0
                last = now
            }
        })
        const covers = (locator, [x, y]) => locator.evaluate((node, [x, y]) => {
            const { left, right, top, bottom } = node.getBoundingClientRect()
            return left < x && x < right && top < y && y < bottom
        }, [x, y])
        const start = async () => {
            await page.goto("https://test.invalid/")
            await page.evaluate(() => { window.visited = [] })
            await page.addStyleTag({ content: css })
            await page.addScriptTag({ content: outputFiles.find((file) => file.path.endsWith(".js")).text })
            await category("Fichas").waitFor()
        }
        const openWindow = async (x, id = "Teste", width = 500) => {
            await page.evaluate(([id, x, width]) => window.openWindow(id, x, width), [id, x, width])
            await still(win(id))
        }
        /** Arrasta pela barra até o canto superior esquerdo ficar em (x, y). */
        const dragTo = async (x, y) => {
            const box = await win().boundingBox()
            await page.mouse.move(box.x + 40, box.y + 15)
            await page.mouse.down()
            await page.mouse.move(x + 40, y + 15, { steps: 5 })
            await page.mouse.up()
            await still(win())
            const moved = await win().boundingBox()
            assert.deepEqual([Math.round(moved.x), Math.round(moved.y)], [x, y])
        }
        const hover = async (label) => {
            await page.mouse.move(...(await center(category(label))))
            await still(panel)
        }

        // A janela cobre Catálogo e Administração; Fichas fica descoberta.
        await start()
        await openWindow(200)
        await dragTo(360, 0)
        const maximize = win().getByRole("button", { name: /^Maximizar/ })
        assert.ok(await covers(page.locator("header"), await center(maximize)))
        const covered = await center(category("Catálogo"))
        await page.mouse.click(...covered)
        assert.equal(await panel.count(), 0)
        await page.mouse.click(...(await center(maximize)))
        await win().getByRole("button", { name: /^Restaurar tamanho/ }).waitFor()
        await still(win())
        assert.deepEqual(await win().boundingBox(), { x: 0, y: 0, width: 1280, height: 768 })
        await page.mouse.click(...(await center(win().getByRole("button", { name: /^Restaurar tamanho/ }))))
        await still(win())
        assert.deepEqual(await win().boundingBox(), { x: 360, y: 0, width: 500, height: 300 })
        assert.deepEqual(await visited(), [])
        console.log(name, "OK: sobre o header, só a janela recebe o clique")

        await hover("Fichas")
        await page.mouse.click(...(await center(panel.getByRole("link").first())))
        assert.deepEqual(await visited(), ["/my-sheets"])
        await panel.waitFor({ state: "detached" })
        assert.equal(await win().count(), 1)
        console.log(name, "OK: link descoberto navega e não mexe na janela")

        // Cada botão da janela no meio da primeira opção de Campanhas, com a barra cruzando o fim do header.
        for (const [action, done] of [
            [/^Fechar/, () => win().waitFor({ state: "detached" })],
            [/^Maximizar/, () => win().getByRole("button", { name: /^Restaurar tamanho/ }).waitFor()],
            [/^Minimizar/, () => page.getByRole("button", { name: /^Restaurar janela/ }).waitFor()],
        ]) {
            await start()
            await hover("Campanhas")
            const [linkX] = await center(panel.getByRole("link").first())
            await page.mouse.move(640, 700)
            await panel.waitFor({ state: "detached" })
            await openWindow(500, "Teste", 320)
            const box = await win().boundingBox()
            const [actionX] = await center(win().getByRole("button", { name: action }))
            await dragTo(Math.round(linkX - (actionX - box.x)), 60)
            await hover("Campanhas")
            const target = await center(win().getByRole("button", { name: action }))
            assert.ok(await covers(panel.getByRole("link").first(), target), "sem interseção com o link")
            await page.mouse.move(...target, { steps: 8 })
            await page.mouse.click(...target)
            await done()
            assert.deepEqual(await visited(), [])
        }
        console.log(name, "OK: com o painel aberto por cima, os botões da janela recebem o clique")

        // Janelas em cascata: os recortes dos botões se sobrepõem.
        await start()
        await openWindow(0, "Uma", 440)
        await openWindow(30, "Duas", 440)
        await hover("Campanhas")
        const close = await center(win("Duas").getByRole("button", { name: /^Fechar/ }))
        assert.ok(await covers(panel, close), "sem interseção com o painel")
        await page.mouse.click(...close)
        await win("Duas").waitFor({ state: "detached" })
        assert.equal(await win("Uma").count(), 1)
        assert.deepEqual(await visited(), [])

        // Fora dos botões, o painel continua acima da janela, inclusive da barra dela.
        await openWindow(120, "Barra")
        await hover("Fichas")
        const first = await center(panel.getByRole("link").first())
        assert.ok(await covers(win("Barra").locator("[data-window-handle]"), first), "sem interseção com a barra")
        await page.mouse.click(...first)
        assert.deepEqual(await visited(), ["/my-sheets"])
        console.log(name, "OK: fora dos botões, o painel segue acima das janelas")

        // Cor dos rótulos e ícones: o navegador aplica `CanvasText` ao popover, mas cada link define a própria cor.
        await hover("Catálogo")
        const colors = await panel.evaluate((node) => {
            const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })
            const rgba = (color) => {
                canvas.clearRect(0, 0, 1, 1)
                canvas.fillStyle = color
                canvas.fillRect(0, 0, 1, 1)
                return [...canvas.getImageData(0, 0, 1, 1).data]
            }
            return {
                popover: rgba(getComputedStyle(node).color),
                links: [...node.querySelectorAll("a, a svg, a span")].map((item) => rgba(getComputedStyle(item).color)),
            }
        })
        console.log(name, "cor do popover:", colors.popover.join(), "| links, ícones e rótulos:", [...new Set(colors.links.map(String))].join(" / "))
        for (const [r, g, b, a] of colors.links) assert.ok(Math.min(r, g, b) >= 250 && a >= 170)
        console.log(name, "OK: rótulos e ícones claros")
    } finally {
        await browser.close()
    }
}
run().catch((e) => {
    console.error(e)
    process.exitCode = 1
})
