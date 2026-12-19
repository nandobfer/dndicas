const out = "docs/campaigns/dnd-86"
async function main() {
    const { default: assert } = await import("node:assert/strict")
    const { chromium } = await import("playwright")
    const { default: sharp } = await import("sharp")
    const fs = await import("node:fs"),
        path = await import("node:path")
    const { build } = await import("esbuild")
    const { default: tailwind } = await import("@tailwindcss/postcss")
    const { default: postcss } = await import(require.resolve("postcss", { paths: [require.resolve("@tailwindcss/postcss")] }))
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
                    b.onResolve({ filter: /^@\/features\/campaigns\/components\/maps\/MapEditorWindow$/ }, () => ({
                        namespace: "probe",
                        path: "editor",
                    }))
                    b.onLoad({ filter: /.*/, namespace: "probe" }, () => ({
                        loader: "tsx",
                        resolveDir: process.cwd(),
                        contents: `import MapEditorWindow from './src/features/campaigns/components/maps/MapEditorWindow';const track=c=>{window.control=c;if(c)c.register('tools',(_,frame)=>{window.frame=structuredClone(frame)})};export default props=><MapEditorWindow {...props} onControl={track}/>`,
                    }))
                    const fixtures = {
                        "next/navigation": "export const useRouter=()=>({})",
                        "next/link": 'export default "a"',
                        "@/features/rules/components/entity-renderers": "export function renderEntity(){}",
                        "./preparation/CampaignCharacters": "export function CampaignCharacters(){}",
                        "./CampaignCharacters": "export function CampaignCharacters(){}",
                        "./CampaignNpcs": "export function CampaignNpcs(){}",
                        "../hooks/useCampaignRealtime": "export const useCampaignPresence=()=>null",
                        "../hooks/useCampaigns": `const me={userId:'u',id:'member',name:'Lia',role:'owner',primaryColor:'#b089ff'};export const useCampaign=()=>({data:{id:window.campaignId,me,name:'A torre de sal',ownerName:'Lia',members:[me],status:'active'}}),useCampaignAction=()=>({}),useSaveCampaign=()=>({}),useInviteLink=()=>({link:{data:{token:'local'}},rotate:{}})`,
                    }
                    b.onResolve({ filter: /.*/ }, (args) =>
                        Object.hasOwn(fixtures, args.path) ? { path: args.path, namespace: "fixture" } : undefined,
                    )
                    b.onLoad({ filter: /.*/, namespace: "fixture" }, (a) => ({ contents: fixtures[a.path] }))
                },
            },
        ],
    })
    const local = await (await import("./preview.cjs")).preview(css)
    let browser
    try {
        browser = await chromium.launch()
        const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
        page.setDefaultTimeout(10000)
        page.on("response", (r) => {
            if (r.url().includes("/maps")) console.log(r.request().method(), r.status(), new URL(r.url()).pathname)
        })
        page.on("pageerror", (e) => console.error(e.message))
        const img = await sharp(
            Buffer.from(
                `<svg width="4096" height="4096" xmlns="http://www.w3.org/2000/svg"><defs><pattern id="p" width="240" height="240" patternUnits="userSpaceOnUse"><rect width="240" height="240" fill="#243e48"/><path d="M0 240V0H240" fill="none" stroke="#639192" stroke-width="10"/></pattern></defs><rect width="4096" height="4096" fill="#14242d"/><path d="M48 48H2670V1430H4050V4040H48Z" fill="url(#p)" stroke="#a88f71" stroke-width="60"/><circle cx="1470" cy="1550" r="800" fill="#416469" stroke="#afa281" stroke-width="72"/><path d="M2470 2640h1200v910H2470z" fill="#2b5762" stroke="#afa281" stroke-width="58"/></svg>`,
            ),
        )
            .composite([
                {
                    input: Buffer.from(
                        `<svg width="4096" height="4096" xmlns="http://www.w3.org/2000/svg"><g transform="translate(92 45) rotate(1)" stroke="#ffac65" stroke-width="2">${Array.from({ length: 67 }, (_, i) => `<path d="M0 ${60 * i}h3960 M${60 * i} 0v3960"/>`).join("")}</g></svg>`,
                    ),
                },
            ])
            .png()
            .toBuffer()
        async function lobby() {
            await page.goto(local.origin)
            await page.evaluate((id) => (window.campaignId = id), local.id)
            await page.addScriptTag({ content: js.outputFiles[0].text })
            await click("Mapas")
        }
        const click = (label) => page.getByText(label, { exact: true }).first().click(),
            shot = (name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 85 })
        await lobby()
        await click("Enviar mapa")
        const file = { name: "Pátio da torre.png", mimeType: "image/png", buffer: img }
        await page.getByLabel("Arquivo do mapa").setInputFiles(file)
        await page.getByAltText("Nova imagem").evaluate((img) => img.decode())
        await shot("envio")
        const upload = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/maps"))
        await click("Enviar")
        const response = await upload
        assert.equal(response.status(), 201)
        const map = (await response.json()).data
        assert.deepEqual(await (await page.request.get(local.origin + map.image)).body(), img)
        const canvas = page.locator("canvas")
        await canvas.waitFor()
        await page.waitForFunction(() => document.activeElement.tagName === "CANVAS")
        await click("Alinhar grade")
        const settle = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const frame = async () => {
            await settle()
            return page.evaluate(() => window.frame)
        }
        const fit = async () => {
            await page.getByLabel("Ajustar à tela").click()
            await settle()
        }
        async function point(x, y) {
            const { camera: c, view } = await frame(),
                b = await canvas.boundingBox()
            return [b.x + ((c.x + x * c.zoom) * b.width) / view.width, b.y + ((c.y + y * c.zoom) * b.height) / view.height]
        }
        async function zoom(x, y, delta) {
            await page.mouse.move(...(await point(x, y)))
            await page.mouse.wheel(0, delta)
            await settle()
        }
        async function drag(x, y, u, v) {
            const from = await point(x, y),
                to = await point(u, v)
            await page.mouse.move(...from)
            await page.mouse.down()
            await page.mouse.move(...to, { steps: 6 })
            await page.mouse.up()
            await settle()
        }
        await fit()
        await zoom(0, 0, -1500)
        await drag(0, 0, 92, 45)
        const origin = (await frame()).grid
        assert.ok(Math.hypot(origin.x - 92, origin.y - 45) < 0.1, JSON.stringify(origin))
        await drag(372, 45, 336, 45)
        assert.ok(Math.abs((await frame()).grid.size - 61) < 0.1)
        await page.getByLabel("Rotação (°)").fill("1")
        await page.getByLabel("Rotação (°)").blur()
        await shot("origem")
        await fit()
        await shot("editor")
        const expected = { x: 92, y: 45, rotation: 1, size: 60 }
        function ref(g, i, j) {
            const t = (g.rotation * Math.PI) / 180
            return [g.x + g.size * (i * Math.cos(t) - j * Math.sin(t)), g.y + g.size * (i * Math.sin(t) + j * Math.cos(t))]
        }
        const far = ref((await frame()).grid, 66, 0)
        await zoom(...far, -1500)
        await drag(...far, ...ref(expected, 66, 0))
        await shot("trilho")
        const calibrated = (await frame()).grid
        const checks = []
        async function verify(stage) {
            const { grid, view, camera } = await frame()
            assert.deepEqual(grid, calibrated)
            const errors = [
                [0, 0],
                [66, 0],
                [0, 66],
                [66, 66],
            ].map(([i, j]) => {
                const [x, y] = ref(expected, i, j),
                    [u, v] = ref(grid, i, j)
                return Math.hypot(u - x, v - y)
            })
            checks.push({ stage, view, zoom: camera.zoom, errors })
            assert.ok(Math.max(...errors) < 1, JSON.stringify({ grid, errors }))
        }
        await verify("ajuste")
        await fit()
        await zoom(2048, 2048, -500)
        await click("Testar encaixe")
        await shot("encaixe")
        const edit = await page.request.patch(`${local.origin}${local.prefix}/${map.id}`, {
            headers: { "X-Operation": crypto.randomUUID(), "If-Match": "1" },
            data: { name: "Pátio da torre II" },
        })
        assert.equal(edit.status(), 200)
        await click("Salvar")
        await page.getByRole("alert").waitFor()
        await shot("conflito")
        await click("Recarregar sem perder rascunho")
        await click("Usar revisão atual e manter rascunho")
        await click("Salvar")
        await page.getByText("v3", { exact: true }).first().waitFor()
        await click("Cancelar")
        await canvas.waitFor({ state: "detached" })
        await page.setViewportSize({ width: 1280, height: 860 })
        await lobby()
        await page.getByText("Abrir editor").scrollIntoViewIfNeeded()
        await shot("biblioteca")
        await page.getByLabel("Ações de Pátio da torre II").click()
        await click("Substituir imagem")
        await page.getByLabel("Arquivo do mapa").setInputFiles(file)
        await page.getByText("Ajustar grade proporcionalmente").waitFor()
        await shot("substituir")
        await click("Cancelar")
        await click("Abrir editor")
        await page.waitForFunction(() => window.frame)
        await fit()
        await verify("reaberto")
        await zoom(...ref(expected, 66, 66), -1350)
        await verify("zoom")
        await shot("reaberto")
        await click("Testar encaixe")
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
            await verify(String(width))
        }
        fs.writeFileSync(`${out}/calibracao.json`, JSON.stringify({ bytes: img.length, expected, calibrated, checks }, null, 2))
        await page.evaluate(async () => {
            let calls = 0
            const wait = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const remove = window.control.register("objects", () => calls++)
            await wait()
            const start = calls
            window.control.invalidate()
            await wait()
            if (!start || calls <= start) throw Error("Camada sem atualização")
            remove()
            const end = calls
            window.control.invalidate()
            await wait()
            if (calls !== end) throw Error("Camada ativa após remoção")
        })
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
                    const target = document.querySelector("canvas")
                    let frames = 0,
                        ticks = 0
                    const start = performance.now()
                    const remove =
                        target &&
                        window.control.register("objects", (ctx) => {
                            if (variant === "combined") {
                                const k = Math.floor(performance.now() / 120) % 2
                                for (let i = 0; i < 100; i++) {
                                    const x = ((1 + (i % 10)) * 4096) / 12,
                                        y = ((1 + Math.floor(i / 10)) * 4096) / 12
                                    ctx.save()
                                    ctx.beginPath()
                                    ctx.arc(x + 56, y + 56, 56, 0, 7)
                                    ctx.clip()
                                    ctx.drawImage(window.framesGIF[i % 2 ? k : 0], x, y, 112, 112)
                                    ctx.restore()
                                }
                            }
                            frames++
                        })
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
                    remove?.()
                    return { variant, width: target?.width, height: target?.height, page: ticks / 2, draw: frames / 2 }
                }, variant),
            )
        }
        console.log(samples)
        fs.writeFileSync(`${out}/editor.json`, JSON.stringify(samples, null, 2))
    } finally {
        await browser?.close()
        await local.close()
    }
}
main()
