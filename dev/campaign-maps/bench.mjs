import { chromium } from "playwright"
import sharp from "sharp"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
const memory = process.argv.includes("--memory")
async function footprint(cdp) {
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo")
    const processes = processInfo
        .filter((p) => ["renderer", "GPU", "browser"].includes(p.type))
        .map(({ type, id }) => {
            const info = readFileSync(`/proc/${id}/smaps_rollup`, "utf8")
            return { type, id, rssKiB: Number(info.match(/^Rss:\s+(\d+)/m)[1]), pssKiB: Number(info.match(/^Pss:\s+(\d+)/m)[1]) }
        })
    if (!processes.some((p) => p.type === "renderer")) throw Error("Processo de renderização ausente")
    return { processes, totalPssKiB: processes.reduce((sum, p) => sum + p.pssKiB, 0) }
}
const out = "docs/campaigns"
mkdirSync(`${out}/dnd-86`, { recursive: true })
const gif = await sharp(Buffer.concat([Buffer.alloc(3072, 240), Buffer.alloc(3072, 72)]), {
    raw: { width: 32, height: 64, pageHeight: 32, channels: 3 },
})
    .gif({ delay: [120, 120] })
    .toBuffer()
const results = []
for (const engine of ["canvas", "pixi"]) {
    const browser = await chromium.launch({ args: ["--enable-precise-memory-info"] })
    console.log(browser.version())
    const cdp = await browser.newBrowserCDPSession()
    for (const scenario of memory ? "F" : "ABCDEFGHI") {
        const page = await browser.newPage({ viewport: { width: 960, height: 640 }, deviceScaleFactor: scenario === "G" ? 2 : 1 })
        await page.setContent("<style>*{margin:0}</style>")
        await page.route("http://localhost/", (route) => route.fulfill({ contentType: "text/html", body: "<style>*{margin:0}</style>" }))
        await page.goto("http://localhost/")
        if (engine === "pixi") await page.addScriptTag({ path: "node_modules/pixi.js/dist/pixi.min.js" })
        if (memory) await page.exposeFunction("sampleMemory", () => footprint(cdp))
        for (let run = 1; run <= 3; run++) {
            const baseline = memory ? await footprint(cdp) : undefined
            const row = await page.evaluate(
                async ({ engine, scenario, run, data }) => {
                    if (document.hidden) throw Error("hidden")
                    const start = performance.now(),
                        before = performance.memory.usedJSHeapSize,
                        n = scenario === "A" ? 2048 : scenario === "I" ? 5120 : 4096,
                        animated = "DF".includes(scenario),
                        masked = "EF".includes(scenario),
                        count = "CDEF".includes(scenario) ? 100 : 0
                    const make = (size) => {
                        const el = document.createElement("canvas")
                        el.width = el.height = size
                        return el
                    }
                    const image = make(n),
                        ctx = image.getContext("2d")
                    ctx.fillStyle = "#163846"
                    ctx.fillRect(0, 0, n, n)
                    ctx.fillStyle = "#255656"
                    for (let i = 0; i < 400; i++) ctx.fillRect((i * 1193) % n, (i * 587) % n, 130, 180)
                    const decoder = new ImageDecoder({ type: "image/gif", data: new Uint8Array(data) })
                    await decoder.tracks.ready
                    const frames = await Promise.all(
                        [0, 1].map(async (frameIndex) => {
                            const f = (await decoder.decode({ frameIndex })).image
                            const canvas = make(32)
                            canvas.getContext("2d").drawImage(f, 0, 0)
                            f.close()
                            return canvas
                        }),
                    )
                    decoder.close()
                    const sprites = Array.from({ length: count }, (_, i) => ({
                        x: (((i % 10) + 1) * n) / 12,
                        y: ((Math.floor(i / 10) + 1) * n) / 12,
                    }))
                    const lines = (stroke) => {
                        for (let i = 0; i < n; i += 70) {
                            stroke(i, 0, i, n)
                            stroke(0, i, n, i)
                        }
                    }
                    let draw,
                        dispose,
                        device = "2d"
                    const d = devicePixelRatio
                    if (engine === "canvas") {
                        const canvas = make(960 * d)
                        canvas.height = 640 * d
                        document.body.append(canvas)
                        const c = canvas.getContext("2d")
                        dispose = () => canvas.remove()
                        draw = (x, y, z, k, w) => {
                            if (canvas.width !== w * d) canvas.width = w * d
                            c.resetTransform()
                            c.clearRect(0, 0, canvas.width, canvas.height)
                            c.setTransform(d * z, 0, 0, d * z, x * d, y * d)
                            c.drawImage(image, 0, 0)
                            c.beginPath()
                            lines((a, b, u, v) => {
                                c.moveTo(a, b)
                                c.lineTo(u, v)
                            })
                            c.lineWidth = 3
                            c.strokeStyle = "#62878e"
                            c.stroke()
                            sprites.forEach(({ x, y }, i) => {
                                c.save()
                                if (masked) {
                                    c.beginPath()
                                    c.arc(x + 56, y + 56, 56, 0, 7)
                                    c.clip()
                                }
                                c.drawImage(frames[i % 2 ? k : 0], x, y, 112, 112)
                                c.restore()
                            })
                        }
                    } else {
                        const app = new PIXI.Application()
                        await app.init({ width: 960, height: 640, resolution: d, autoStart: false, preference: "webgl", backgroundAlpha: 0 })
                        document.body.append(app.canvas)
                        const gl = app.renderer.gl
                        device = gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL)
                        const root = app.stage
                        root.addChild(PIXI.Sprite.from(image))
                        const grid = new PIXI.Graphics()
                        lines((a, b, u, v) => grid.moveTo(a, b).lineTo(u, v))
                        root.addChild(grid.stroke({ width: 3, color: 0x62878e }))
                        const textures = frames.map((f) => PIXI.Texture.from(f))
                        const elements = sprites.map(({ x, y }) => {
                            const s = root.addChild(new PIXI.Sprite(textures[0]))
                            s.position.set(x, y)
                            s.width = s.height = 112
                            if (masked) s.mask = root.addChild(new PIXI.Graphics().circle(x + 56, y + 56, 56).fill(0xffffff))
                            return s
                        })
                        draw = (x, y, z, k, w) => {
                            if (app.screen.width !== w) app.renderer.resize(w, 640)
                            root.position.set(x, y)
                            root.scale.set(z)
                            elements.forEach((s, i) => (s.texture = textures[i % 2 ? k : 0]))
                            app.render()
                        }
                        dispose = () => {
                            app.destroy(true, { children: true, texture: true, textureSource: true })
                            for (const t of textures) if (!t.destroyed) t.destroy(true)
                        }
                    }
                    draw(0, 0, 640 / n, 0, 960)
                    const first = performance.now() - start
                    let ticks = 0,
                        alive = true
                    function pageFrame() {
                        if (alive) {
                            ticks++
                            requestAnimationFrame(pageFrame)
                        }
                    }
                    requestAnimationFrame(pageFrame)
                    let during
                    const times = [],
                        costs = []
                    await new Promise((done) => {
                        const begin = performance.now()
                        function frame() {
                            const now = performance.now(),
                                t = now - begin
                            if (t > 2500) {
                                alive = false
                                done()
                                return
                            }
                            if (t < 500) ticks = 0
                            draw(
                                80 + 60 * Math.sin(t * 0.004),
                                -40,
                                (640 / n) * (1.1 + 0.2 * Math.sin(0.005 * t)),
                                animated ? Math.floor(t / 120) % 2 : 0,
                                scenario === "G" && Math.floor(t / 250) % 2 ? 800 : 960,
                            )
                            if (t >= 500) {
                                if (window.sampleMemory && !during) during = window.sampleMemory()
                                times.push(performance.now())
                                costs.push(performance.now() - now)
                            }
                            requestAnimationFrame(frame)
                        }
                        requestAnimationFrame(frame)
                    })
                    const gaps = times
                        .slice(1)
                        .map((v, i) => v - times[i])
                        .sort((a, b) => a - b)
                    costs.sort((a, b) => a - b)
                    window.dispose = dispose
                    return {
                        engine,
                        scenario,
                        run,
                        first,
                        fps: (1000 * (times.length - 1)) / (times.at(-1) - times[0]),
                        pageHz: ticks / 2,
                        median: gaps[Math.floor(gaps.length * 0.5)],
                        p95: gaps[Math.floor(gaps.length * 0.95)],
                        max: gaps.at(-1),
                        draw95: costs[Math.floor(costs.length * 0.95)],
                        before,
                        heap: performance.memory.usedJSHeapSize,
                        device,
                        during: await during,
                    }
                },
                { engine, scenario, run, data: [...gif] },
            )
            if (!memory && run === 1 && scenario === "F") await page.screenshot({ path: `${out}/dnd-86/${engine}.png` })
            await page.evaluate(() => {
                window.dispose()
                delete window.dispose
            })
            const session = await page.context().newCDPSession(page)
            await session.send("HeapProfiler.collectGarbage")
            row.after = await page.evaluate(() => performance.memory.usedJSHeapSize)
            if (memory) {
                if (!row.during) throw Error("Amostra sem desenho")
                row.baseline = baseline
                await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
                row.disposed = await footprint(cdp)
                console.log([baseline, row.during, row.disposed].map((p) => [p.totalPssKiB, ...p.processes.map((v) => `${v.type}:${v.pssKiB}`)]))
            }
            await session.detach()
            results.push(row)
            writeFileSync(`${out}/${memory ? "memoria" : "amostras"}-dnd-86.json`, JSON.stringify(results, null, 2))
            console.log(engine, scenario, run, row.fps)
        }
        await page.close()
    }
    await browser.close()
}
