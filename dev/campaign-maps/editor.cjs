// Executa o lobby real com sessão e respostas locais, sem conectar serviços da aplicação.
const { chromium } = require("playwright"),
    sharp = require("sharp"),
    fs = require("node:fs"),
    path = require("node:path")
const { build } = require("esbuild"),
    tailwind = require("@tailwindcss/postcss"),
    postcss = require(require.resolve("postcss", { paths: [require.resolve("@tailwindcss/postcss")] }))
const out = "docs/campaigns/dnd-86"
async function main() {
    const css = (
        await postcss([tailwind()]).process(fs.readFileSync("src/app/globals.css", "utf8"), { from: path.resolve("src/app/globals.css") })
    ).css
    const js = await build({
        stdin: {
            loader: "tsx",
            resolveDir: process.cwd(),
            contents: `import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {CampaignPage} from '@/features/campaigns/components/CampaignPage';import {initialGrid} from '@/features/campaigns/maps/schema';window.grid=initialGrid;createRoot(document.querySelector('main')).render(<QueryClientProvider client={new QueryClient()}><CampaignPage campaignId="lab"/></QueryClientProvider>)`,
        },
        bundle: true,
        jsx: "automatic",
        write: false,
        loader: { ".css": "empty" },
        define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_BASE_PATH": '""' },
        plugins: [
            {
                name: "fixture",
                setup(b) {
                    const fixtures = {
                        "next/navigation": "export const useRouter=()=>({})",
                        "next/link": 'export default "a"',
                        "@/features/rules/components/entity-renderers": "export function renderEntity(){}",
                        "./preparation/CampaignCharacters": "export function CampaignCharacters(){}",
                        "./CampaignCharacters": "export function CampaignCharacters(){}",
                        "./CampaignNpcs": "export function CampaignNpcs(){}",
                        "../hooks/useCampaignRealtime": "export const useCampaignPresence=()=>null",
                        "../hooks/useCampaigns": `const me={userId:'u',id:'member',name:'Lia',role:'owner',primaryColor:'#b089ff'};export const useCampaign=()=>({data:{id:'lab',me,name:'A torre de sal',ownerName:'Lia',members:[me],status:'active'}}),useCampaignAction=()=>({}),useSaveCampaign=()=>({}),useInviteLink=()=>({link:{data:{token:'local'}},rotate:{}})`,
                    }
                    b.onResolve({ filter: /.*/ }, (args) =>
                        Object.hasOwn(fixtures, args.path) ? { path: args.path, namespace: "fixture" } : undefined,
                    )
                    b.onLoad({ filter: /.*/, namespace: "fixture" }, (a) => ({ contents: fixtures[a.path] }))
                },
            },
        ],
    })
    const browser = await chromium.launch()
    try {
        const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
        page.setDefaultTimeout(5000)
        page.on("pageerror", (e) => console.error(e.message))
        const img = await sharp(
            Buffer.from(
                `<svg width="4096" height="4096" xmlns="http://www.w3.org/2000/svg"><defs><pattern id="p" width="240" height="240" patternUnits="userSpaceOnUse"><rect width="240" height="240" fill="#243e48"/><path d="M0 240V0H240" fill="none" stroke="#639192" stroke-width="10"/></pattern></defs><rect width="4096" height="4096" fill="#14242d"/><path d="M48 48H2670V1430H4050V4040H48Z" fill="url(#p)" stroke="#a88f71" stroke-width="60"/><circle cx="1470" cy="1550" r="800" fill="#416469" stroke="#afa281" stroke-width="72"/><path d="M2470 2640h1200v910H2470z" fill="#2b5762" stroke="#afa281" stroke-width="58"/></svg>`,
            ),
        )
            .png()
            .toBuffer()
        const map = {
            name: "Pátio da torre",
            width: 4096,
            height: 4096,
            id: "local",
            status: "active",
            revision: 1,
            version: 1,
            image: "/image",
            thumbnail: "/image",
            updatedAt: "2026-12-19T00:00:00Z",
        }
        let conflict = true
        await page.route("**/*", (r) => {
            const url = r.request().url()
            if (url.endsWith("/image")) return r.fulfill({ body: img, contentType: "image/png" })
            if (url.includes("/api/")) {
                if (r.request().method() === "PATCH") {
                    if (conflict) {
                        conflict = false
                        return r.fulfill({
                            status: 409,
                            json: { success: false, error: "O mapa mudou. Guarde as alterações e reabra o editor." },
                        })
                    }
                    Object.assign(map, r.request().postDataJSON(), { version: 2, revision: 2, calibrated: true })
                    return r.fulfill({ json: { success: true, data: map } })
                }
                return r.fulfill({ json: { success: true, data: { items: [map], total: 1 } } })
            }
            return r.fulfill({
                contentType: "text/html",
                body: `<style>${css}</style><body class="dark bg-slate-950 text-white"><header style="height:68px"></header><main class="mx-auto max-w-6xl p-5"></main></body>`,
            })
        })
        await page.goto("http://localhost/")
        await page.addScriptTag({ content: js.outputFiles[0].text })
        map.grid = await page.evaluate(() => window.grid)
        const click = (label) => page.getByText(label, { exact: true }).first().click(),
            shot = (name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 85 })
        await click("Mapas")
        await page.getByText("Abrir editor").scrollIntoViewIfNeeded()
        await shot("biblioteca")
        await page.getByLabel("Ações de Pátio da torre").click()
        await click("Substituir imagem")
        await page.getByLabel("Arquivo do mapa").setInputFiles({ name: "torre.png", mimeType: "image/png", buffer: img })
        await page.getByText("Ajustar grade proporcionalmente").waitFor()
        await shot("substituir")
        await click("Cancelar")
        await click("Abrir editor")
        const canvas = page.locator("canvas")
        await canvas.waitFor()
        await page.waitForFunction(() => document.activeElement.tagName === "CANVAS")
        await click("Alinhar grade")
        await page.getByLabel("Célula (px)").fill("60")
        await page.getByLabel("Ajustar à tela").click()
        await shot("editor")
        const b = await canvas.boundingBox()
        for (const [name, x] of [
            ["origem", 0],
            ["trilho", 4080],
        ]) {
            await page.mouse.move(b.x + b.width / 2 + ((x - 2048) * 0.91 * b.height) / 4096, b.y + b.height * 0.045)
            await page.mouse.wheel(0, -1250)
            await page.waitForFunction(() => parseFloat(document.querySelector('[title*="100%"]').innerText) > 40)
            await shot(name)
            await page.getByLabel("Ajustar à tela").click()
        }
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
        await page.mouse.wheel(0, -500)
        await click("Testar encaixe")
        await shot("encaixe")
        await click("Salvar")
        await page.getByRole("alert").waitFor()
        await shot("conflito")
        await click("Salvar")
        await page.waitForFunction(() => document.body.innerText.includes("v2"))
        for (const [width, height] of [
            [1920, 1080],
            [1024, 768],
            [768, 1024],
            [390, 844],
            [1366, 768],
        ]) {
            await page.setViewportSize({ width, height })
            if (width === 390 || width === 1366) await page.getByRole("button", { name: "Grade", exact: true }).click()
            await page.getByLabel("Ajustar à tela").click()
            await canvas.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
            await shot(`mapa-${width}`)
        }
        const samples = []
        const gif = await sharp(Buffer.concat([Buffer.alloc(3072, 240), Buffer.alloc(3072, 72)]), {
            raw: { width: 32, height: 64, pageHeight: 32, channels: 3 },
        })
            .gif({ delay: [120, 120] })
            .toBuffer()
        await page.evaluate(
            async (bytes) => {
                const decoder = new ImageDecoder({ type: "image/gif", data: new Uint8Array(bytes) })
                window.framesGIF = await Promise.all(
                    [0, 1].map(async (frameIndex) => {
                        const { image } = await decoder.decode({ frameIndex })
                        const surface = document.createElement("canvas")
                        surface.width = surface.height = 32
                        surface.getContext("2d").drawImage(image, 0, 0)
                        image.close()
                        return surface
                    }),
                )
                decoder.close()
            },
            [...gif],
        )
        for (const variant of ["normal", "reduced", "combined", "static", "off"]) {
            await page.emulateMedia({ reducedMotion: variant === "reduced" ? "reduce" : "no-preference" })
            if (variant === "off") await page.locator("[data-glass-window] button").first().click()
            if (variant === "static") await canvas.evaluate((el) => el.remove())
            samples.push(
                await page.evaluate(async (variant) => {
                    const target = document.querySelector("canvas"),
                        proto = CanvasRenderingContext2D.prototype,
                        orig = proto.drawImage
                    let frames = 0,
                        ticks = 0
                    const start = performance.now()
                    proto.drawImage = function (...args) {
                        const result = orig.apply(this, args)
                        if (this.canvas !== target) return result
                        if (variant === "combined") {
                            const k = Math.floor(performance.now() / 120) % 2
                            for (let i = 0; i < 100; i++) {
                                const x = ((1 + (i % 10)) * 4096) / 12,
                                    y = ((1 + Math.floor(i / 10)) * 4096) / 12
                                this.save()
                                this.beginPath()
                                this.arc(x + 56, y + 56, 56, 0, 7)
                                this.clip()
                                orig.call(this, window.framesGIF[i % 2 ? k : 0], x, y, 112, 112)
                                this.restore()
                            }
                        }
                        frames++
                        return result
                    }
                    await new Promise((resolve) => {
                        function next() {
                            const t = performance.now() - start
                            if (t > 2500) return resolve()
                            if (t < 500) {
                                ticks = 0
                                frames = 0
                            }
                            ticks++
                            target?.dispatchEvent(new WheelEvent("wheel", { clientX: 500, clientY: 360, deltaY: Math.cos(t / 200) * 8 }))
                            requestAnimationFrame(next)
                        }
                        requestAnimationFrame(next)
                    })
                    proto.drawImage = orig
                    return { variant, width: target?.width, height: target?.height, page: ticks / 2, draw: frames / 2 }
                }, variant),
            )
        }
        console.log(samples)
        fs.writeFileSync(`${out}/editor.json`, JSON.stringify(samples, null, 2))
    } finally {
        await browser.close()
    }
}
main()
