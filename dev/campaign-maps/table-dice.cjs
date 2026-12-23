const assert = require("node:assert/strict"),
    fs = require("node:fs")
exports.run = async ({ pages, route, base, out, command, mapId, mapVersionId }) => {
    const [m, p, q] = pages
    const press = (page, name) => page.getByRole("button", { name, exact: true }).click({ timeout: 12000 })
    const shot = async (page, name) => {
        await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }))
        return page.screenshot({ path: `${out}/${name}.png` })
    }
    const paint = (page) =>
        page.evaluate(
            () =>
                new Promise((resolve) => {
                    const start = performance.now()
                    function next() {
                        if (performance.now() - start > 380) resolve()
                        else requestAnimationFrame(next)
                    }
                    requestAnimationFrame(next)
                }),
        )
    const history = async (page) => (await (await page.request.get(base + "/table/rolls")).json()).data.items
    const stats = pages.map(() => ({ events: 0, assets: 0 }))
    pages.forEach((page, i) => {
        page.on("websocket", (ws) =>
            ws.on("framereceived", ({ payload }) => {
                if (payload.includes("dice-result")) stats[i].events++
            }),
        )
        page.on("request", (r) => {
            if (/\/(textures|sounds)\//.test(r.url())) stats[i].assets++
        })
    })
    await p.addInitScript(() => {
        let socket = 0
        window.WebSocket = class extends WebSocket {
            constructor(...args) {
                super(...args)
                this.number = ++socket
                this.addEventListener("message", (e) => {
                    if (new TextDecoder().decode(e.data).includes('"type":"roster"')) this.admitted = true
                    if (window.cut && new TextDecoder().decode(e.data).includes("dice-result")) {
                        window.cut = false
                        e.stopImmediatePropagation()
                        this.close()
                    } else if (window.cut === false && new TextDecoder().decode(e.data).includes("dice-ack")) e.stopImmediatePropagation()
                })
            }
            send(data) {
                if (window.attempts) {
                    const text = typeof data === "string" ? data : new TextDecoder().decode(data)
                    if (text.includes('"type":"dice-roll"')) {
                        const operation = text.match(/"operation":"([a-f0-9-]+)"/)?.[1]
                        window.attempts.push({ operation, socket: this.number, admitted: !!this.admitted })
                        if (window.attempts.length === 1) return this.close()
                    }
                }
                return super.send(data)
            }
        }
    })
    await Promise.all([m, p].map((page) => page.goto(route)))
    await press(p, "Aproximar")
    await p.mouse.move(900, 500)
    await p.mouse.wheel(0, -150)
    await m.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await shot(m, "barra")
    const start = Date.now()
    await press(m, "Adicionar d12")
    await m.locator('[data-preview="ready"] canvas').waitFor({ timeout: 10000 })
    stats[0].prepareMs = Date.now() - start
    stats[0].diceCanvases = await m.locator("[data-official] canvas,[data-preview] canvas").count()
    assert.equal(stats[0].diceCanvases, 2)
    for (const die of ["d20", "d10"]) await press(m, "Adicionar " + die)
    await paint(m)
    await shot(m, "composicao")
    await press(m, "Limpar")
    await press(m, "Adicionar d20")
    await press(m, "Desvantagem")
    await paint(m)
    await shot(m, "desvantagem")
    await press(m, "Vantagem")
    await press(m, "Adicionar d6")
    await press(m, "Remover d6")
    await press(m, "Vantagem")
    for (const [i, label] of ["Força", "Proficiência"].entries()) {
        await press(m, "Adicionar modificador")
        await m.getByLabel("Nome (opcional)").fill(label)
        await m.getByLabel("Valor", { exact: true }).fill(String(3 - i))
        if (!i) {
            await paint(m)
            await shot(m, "editor")
        }
        await m.getByLabel("Valor", { exact: true }).press("Enter")
    }
    await press(m, "Adicionar modificador")
    await m.getByLabel("Valor", { exact: true }).fill("-1")
    await press(m, "Adicionar")
    await m.getByRole("button", { name: /^Modificador 3/ }).click()
    await m.getByLabel("Valor", { exact: true }).fill("-2")
    await press(m, "Salvar")
    await press(m, "Remover Modificador 3")
    await paint(m)
    await shot(m, "preparo")
    await press(p, "Adicionar d100")
    await press(p, "Adicionar d10")
    await paint(p)
    await shot(p, "percentil")
    await Promise.all([press(m, "Jogar"), press(p, "Jogar dados · d100")])
    await Promise.all([m, p].map((page) => page.waitForFunction(() => document.querySelectorAll("[data-launch]").length === 2)))
    // Arraste ao lado dos dois cartões, dentro da faixa transparente dos resultados.
    const startDrag = await p.locator("[data-launch]").first().evaluate((card) => {
        const strip = card.parentElement.getBoundingClientRect()
        const canvas = document.querySelector('canvas[aria-label="Mapa"]')
        canvas.addEventListener("pointerdown", () => {
            window.dragWithResults = document.querySelectorAll("[data-launch]").length
        }, { once: true })
        return { x: strip.left + 100, y: strip.top + strip.height / 2 }
    })
    await p.mouse.move(startDrag.x, startDrag.y)
    await p.mouse.down({ button: "middle" })
    await p.mouse.move(startDrag.x + 40, startDrag.y + 20)
    await p.mouse.up({ button: "middle" })
    assert.equal(await p.evaluate(() => window.dragWithResults), 2)
    // Observar o resultado desde o lançamento: os rótulos saem 5 s após o repouso,
    // mesmo se o computador demorar mais que isso para processar os arrastes.
    const resting = m.waitForFunction(() => document.querySelectorAll("[data-launch] b").length === 2).then(() => shot(m, "repouso"))
    await Promise.all([shot(m, "mestre"), shot(p, "jogador")])
    await press(p, "Adicionar d8")
    await paint(p)
    await shot(p, "concorrente")
    await press(p, "Limpar")
    const drag = async (x, y) => {
        await m.mouse.move(x, y)
        await m.mouse.down()
        await m.mouse.move(x + 92, y + 34, { steps: 5 })
        await m.mouse.up()
    }
    const rect = await m.locator('canvas[aria-label="Mapa"]').boundingBox()
    const x = rect.x + rect.width / 2,
        y = rect.y + rect.height / 2
    const zoom = parseFloat(await m.getByLabel("Restaurar zoom").textContent()) / 100
    await drag(x - 415 * zoom, y - 45 * zoom)
    await press(m, "Medir")
    await drag(x, y)
    await press(m, "Desenhar")
    await drag(x, y - 50)
    await resting
    await shot(m, "desenho")
    const items = await history(m)
    assert.equal(items.length, 2)
    assert.deepEqual(items, await history(p))
    assert.equal(items.find((x) => x.result.mode === "advantage").result.modifier, 5)
    const gpu = await m.evaluate(() => {
        const gl = document.createElement("canvas").getContext("webgl2")
        return gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL)
    })
    for (const [i, page] of [m, p].entries()) {
        await page.waitForFunction(() => Object.keys(window.labFaces ?? {}).length >= 2)
        stats[i].faces = await page.evaluate(() => window.labFaces)
        for (const { result: r } of items) {
            const n = r.terms[0].results[0]
            assert.deepEqual(
                stats[i].faces[r.rollId],
                r.selectedD20 ? [n, r.selectedD20.discarded] : [Math.floor(n / 10) * 10 || 100, n % 10 || 10, r.terms[1].results[0]],
            )
        }
    }
    const id = await p.locator("[data-official] > div").getAttribute("id")
    await Promise.all(
        [m, p].map(async (page) => {
            await press(page, "Adicionar d8")
            await press(page, "Jogar")
        }),
    )
    await p.waitForFunction(() => Object.keys(window.labFaces).length === 4)
    assert.equal(await p.locator("[data-official] > div").getAttribute("id"), id)
    await p.getByLabel("Adicionar d6", { exact: true }).evaluate(async (button) => {
        for (let i = 0; i < 20; i++) {
            button.click()
            await Promise.resolve()
        }
    })
    await p.waitForFunction(() => document.querySelectorAll('[aria-label="Remover d6"]').length === 20, {}, { timeout: 3000 })
    await paint(p)
    await shot(p, "vinte-d6")
    await press(p, "Jogar")
    await p.waitForFunction(() => Object.keys(window.labFaces).length === 5)
    const batch = (await history(p))[0].result
    stats[1].batch = await p.evaluate((id) => window.labFaces[id], batch.rollId)
    assert.deepEqual(stats[1].batch, batch.terms[0].results)
    // Derrubar a conexão antes de enviar o frame. Nenhuma ação manual após Jogar.
    global.labDraws = 0
    await p.evaluate(() => {
        window.attempts = []
    })
    const missing = p.waitForResponse((r) => r.url().includes("/table/rolls/") && r.status() === 200)
    await press(p, "Adicionar d8")
    await press(p, "Jogar")
    const lookup = await missing
    assert.equal((await lookup.json()).data.entry, null)
    await p.waitForFunction(() => window.attempts.length >= 2 && !document.body.innerText.includes("Aguardando confirmação"))
    const attempts = await p.evaluate(() => {
        const a = window.attempts
        delete window.attempts
        return a
    })
    assert.equal(attempts.length, 2)
    assert.notEqual(attempts[0].socket, attempts[1].socket)
    assert.ok(attempts.every((a) => a.admitted && a.operation === lookup.url().split("/").at(-1)))
    const resent = (await (await p.request.get(lookup.url())).json()).data.entry.result.rollId
    const animations = await Promise.all(
        [m, p].map(async (page) => {
            await page.waitForFunction((id) => !!window.labFaces[id], resent)
            assert.equal((await history(page)).filter((e) => e.result.rollId === resent).length, 1)
            return page.evaluate((id) => window.labStarts.filter((start) => start === id).length, resent)
        }),
    )
    assert.deepEqual(animations, [1, 1])
    assert.equal(global.labDraws, 1)
    const retry = { attempts, resent, animations, draws: global.labDraws }
    await p.evaluate(() => (window.cut = true))
    const recovered = p.waitForResponse((r) => r.url().includes("/table/rolls/") && r.status() === 200)
    await press(p, "Adicionar d12")
    await press(p, "Jogar")
    const row = (await (await recovered).json()).data.entry
    assert.equal((await history(p)).filter((e) => e.result.rollId === row.result.rollId).length, 1)
    await p.waitForFunction(
        () => !document.body.innerText.includes("Reconectando") && !document.body.innerText.includes("Aguardando confirmação"),
    )
    assert.equal(await p.locator(`[data-launch="${row.result.rollId}"]`).count(), 0)
    await q.setViewportSize({ width: 460, height: 550 })
    await q.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (name, ...args) {
            return name.includes("webgl") ? null : original.call(this, name, ...args)
        }
    })
    await q.goto(route)
    // Em tela estreita quem abre os dados é a barra de navegação.
    await press(q, "Dados")
    await press(q, "Histórico de dados")
    await q.locator("[data-roll]").nth(1).waitFor()
    assert.equal(await q.locator("[data-launch]").count(), 0)
    await shot(q, "historico")
    await press(q, "Fechar histórico")
    await press(q, "Adicionar d4")
    for (const width of [360, 390, 460]) {
        await q.setViewportSize({ width, height: width === 460 ? 550 : 844 })
        await q.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        await paint(q)
        await shot(q, "tela-" + width)
    }
    await press(q, "Jogar")
    await q.locator("[data-launch] b").waitFor()
    await paint(q)
    const total = await q.locator("[data-launch] b").boundingBox()
    const panel = await q.locator("[data-launch]").locator("..").first().boundingBox()
    assert.ok(total.y + total.height <= panel.y + panel.height)
    await shot(q, "sem-webgl")
    const palette = ["60a5fa", "fbbf24", "34d399", "f472b6", "a78bfa", "fb7185", "22d3ee", "fb923c", "ffffff", "000000", "080838", "a82453"]
    const before = stats[0].assets
    const sharp = require("sharp"),
        tiles = []
    for (const [i, c] of palette.entries()) {
        await m.evaluate((c) => {
            window.labColor = "#" + c
            document.querySelector('canvas[aria-label="Mapa"]').style.filter = parseInt(c, 16) % 2 ? "brightness(3)" : "brightness(.45)"
        }, c)
        await press(m, "Adicionar d20")
        await paint(m)
        tiles.push({ input: await m.locator("[data-unit]").screenshot(), left: (i % 4) * 110, top: Math.floor(i / 4) * 110 })
        await press(m, "Limpar")
    }
    await sharp({ create: { width: 440, height: 330, channels: 3, background: "black" } })
        .composite(tiles)
        .png()
        .toFile(out + "/paleta.png")
    await m.evaluate(() => {
        delete window.labColor
        document.querySelector('canvas[aria-label="Mapa"]').style.filter = ""
    })
    const maxStart = Date.now()
    await m.getByLabel("Adicionar d100", { exact: true }).evaluate(async (b) => {
        for (let i = 0; i < 20; i++) {
            b.click()
            await Promise.resolve()
        }
    })
    await m.locator("[data-unit]").nth(19).waitFor()
    stats[0].maxMs = Date.now() - maxStart
    await paint(m)
    await shot(m, "maximo")
    await press(m, "Limpar")
    stats[0].assetsDuringPalette = stats[0].assets - before
    await m.reload()
    await press(m, "Histórico de dados")
    await m.locator("[data-roll]").nth(7).waitFor()
    assert.equal(await m.locator("[data-launch]").count(), 0)
    const next = await command("/scenes", { name: "Ponte", mapId, mapVersionId })
    await command(`/scenes/${next.id}/activate`, {}, 1, 2)
    await p.reload()
    await press(p, "Histórico de dados")
    await p.locator("[data-roll]").nth(7).waitFor()
    const results = (await history(p)).map((x) => x.result)
    assert.equal(results.length, 8)
    await press(p, "Fechar histórico")
    for (const die of ["d4", "d6", "d8", "d10", "d12", "d20", "d100"]) {
        await p.locator("[data-launch]").waitFor({ state: "detached" })
        await press(p, "Adicionar " + die)
        await paint(p)
        await p.locator("[data-unit]").screenshot({ path: `${out}/preparo-${die}.png` })
        await press(p, "Jogar")
        await p.locator("[data-launch] b").waitFor()
        const { result } = (await history(p))[0],
            value = result.terms[0].results[0]
        const faces = await p.evaluate((id) => window.labFaces?.[id], result.rollId)
        assert.deepEqual(faces, die === "d100" ? [Math.floor(value / 10) * 10 || 100, value % 10 || 10] : [value])
        results.push(result)
        await paint(p)
        await shot(p, "face-" + die)
        stats[1].faces[result.rollId] = faces
        const clip = await p.locator("[data-official]").boundingBox()
        // O mapa do laboratório não contém o verde-claro da resina de Rui.
        // Recorte pelo corpo de cada dado para evitar ampliar todo o mapa.
        const area = await p.screenshot({ clip })
        const { data, info } = await sharp(area).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        const points = []
        for (let i = 0; i < data.length; i += 3) {
            if (data[i + 1] > 140 && data[i + 2] > 116 && data[i + 1] - data[i] > 55)
                points.push([(i / 3) % info.width, Math.floor(i / 3 / info.width)])
        }
        assert.ok(points.length > 100)
        const bounds = points.reduce(
            ([l, t, r, b], [x, y]) => [Math.min(l, x), Math.min(t, y), Math.max(x, r), Math.max(y, b)],
            [info.width, info.height, 0, 0],
        )
        const left = Math.max(0, bounds[0] - 40),
            top = Math.max(0, bounds[1] - 40)
        const width = Math.min(info.width, bounds[2] + 40) - left,
            height = Math.min(info.height, bounds[3] + 40) - top
        await sharp(area)
            .extract({ left, top, width, height })
            .resize(width * 2)
            .png()
            .toFile(`${out}/zoom-${die}.png`)
    }
    await p.emulateMedia({ reducedMotion: "reduce" })
    await p.reload()
    await press(p, "Adicionar d6")
    await press(p, "Jogar")
    await p.locator("[data-launch] b").waitFor()
    assert.equal(await p.evaluate(() => window.labStarts?.length ?? 0), 0)
    await command(`/scenes/${next.id}`, {}, 1, 3, "DELETE")
    await p.reload()
    await p.getByText("Aguardando uma cena.").waitFor()
    await press(p, "Histórico de dados")
    await p.locator("[data-roll]").nth(7).waitFor()
    assert.equal(await p.getByLabel("Adicionar d6").count(), 0)
    await shot(p, "sem-cena")
    await m.request.post(base + "/remove")
    assert.equal((await q.request.get(base + "/table/rolls")).status(), 404)
    assert.equal(results.length, 15)
    fs.writeFileSync(
        out + "/resultados.json",
        JSON.stringify({ browser: m.context().browser().version(), gpu, stats, retry, recovered: row.result.rollId, results }, null, 2),
    )
    for (const [i, page] of [m, p].entries())
        if (page.video()) {
            const video = page.video()
            await page.context().close()
            await video.saveAs(`${out}/mesa-${i}.webm`)
        }
}
