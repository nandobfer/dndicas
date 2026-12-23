const assert = require("node:assert/strict")
const fs = require("node:fs")
module.exports = async ({ gm, p, base, out, a, other, manifest, packet, wire }) => {
    const ctx = p.context(),
        report = { http: [], batches: [] }
    let phase = "troca",
        parts = []
    const old = new Set(wire[1].vision.scene.sources.filter((s) => s.sight).map((s) => s.key))
    assert(old.size)
    p.on("response", (r) => {
        const path = new URL(r.url()).pathname.split("/").at(-1)
        if (r.url().includes("/table")) report.http.push({ phase, path, status: r.status() })
    })
    p.on("websocket", (ws) =>
        ws.on("framereceived", ({ payload }) => {
            const m = packet(payload)
            if (m?.type !== "perspective") return
            parts.push(m.chunk)
            if (parts.length !== m.total) return
            const { board } = JSON.parse(parts.join(""))
            parts = []
            const eyes = board.vision.scene?.sources.filter((s) => s.sight) ?? []
            report.batches.push({
                phase,
                eyes: eyes.length,
                reused: eyes.filter((s) => old.has(s.key)).length,
                lia: board.items.some((t) => t.name === "Lia"),
                ada: board.items.some((t) => t.name === "Ada"),
            })
        }),
    )
    await p.addInitScript(() => {
        window.sockets = []
        window.WebSocket = class extends WebSocket {
            constructor(...args) {
                super(...args)
                window.sockets.push(this)
            }
        }
        const decode = Image.prototype.decode
        Image.prototype.decode = async function () {
            await new Promise((r) => setTimeout(r, 150))
            return decode.call(this)
        }
        window.framesSeen = []
        window.ticks = 0
        const sample = () => {
            window.ticks++
            const c = document.querySelector('canvas[aria-label="Mapa"]')
            if (c?.width && c.height && !document.querySelector(".absolute.inset-0.z-20.bg-black")) {
                const color = (x) => Array.from(c.getContext("2d").getImageData(x * c.width, c.height * 0.48, 1, 1).data)
                const left = color(0.28),
                    right = color(0.72)
                if (left.every((v) => v === 255) && right.every((v) => v === 255)) return requestAnimationFrame(sample)
                window.framesSeen.push({ ms: Math.round(performance.now()), left, right })
                if (!window.first && right[1] > 30) {
                    window.first = c.toDataURL("image/jpeg", 0.9)
                    window.at = window.framesSeen.at(-1).ms
                }
            }
            requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
    })
    await ctx.addCookies([{ name: "account", value: "q", url: new URL(p.url()).origin }])
    await p.reload()
    await p.waitForFunction(() => window.first)
    const first = await p.evaluate(() => ({ image: window.first, ms: Math.round(window.at), samples: window.framesSeen }))
    fs.writeFileSync(`${out}/primeiro.jpg`, Buffer.from(first.image.split(",")[1], "base64"))
    report.firstMs = first.ms
    report.samples = first.samples
    assert.deepEqual(await manifest(p), other)
    const request = async (m) =>
        (await p.request.get(`${base}/table/exploration?version=2&scope=${m.scope}&keys=${Object.keys(m.parts)[0]}`)).status()
    report.oldScope = await request(a)
    assert.equal(report.oldScope, 404)
    assert(report.batches.some((b) => b.ada))
    assert(report.batches.every((b) => !b.lia && !b.reused))
    assert(
        report.samples.every((s) => s.left[1] < 30),
        JSON.stringify(report.samples.at(-1)),
    )
    await ctx.setOffline(true)
    await p.evaluate(() => window.sockets.forEach((s) => s.close()))
    await p.waitForFunction(
        () => !document.querySelector('canvas[aria-label="Mapa"]') || document.querySelector(".absolute.inset-0.z-20.bg-black"),
    )
    assert((await gm.request.post(base + "/remove")).ok())
    phase = "retorno"
    await p.evaluate(() => {
        window.framesSeen = []
        window.ticks = 0
    })
    await ctx.setOffline(false)
    report.revokedScope = await request(other)
    await p.waitForTimeout(4200)
    await p.waitForTimeout(1200)
    await p.screenshot({ path: `${out}/revogado.jpg` })
    report.after = await p.evaluate(() => window.framesSeen)
    report.ticksAfter = await p.evaluate(() => window.ticks)
    assert(report.ticksAfter > 0)
    fs.writeFileSync(`${out}/transition.json`, JSON.stringify(report, null, 2))
    assert([403, 404].includes(report.revokedScope))
    assert(report.http.some((r) => r.phase === "retorno" && [403,404].includes(r.status)))
    assert(!report.batches.some((b) => b.phase === "retorno"))
    assert(report.after.every((s) => s.left[1] < 30 && s.right[1] < 30))
}
