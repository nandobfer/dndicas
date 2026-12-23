// node dev/campaign-maps/table.cjs --floors
// Mapa em vídeo enviado pela tela, dois andares e a travessia de um personagem com o companheiro.
// Precisa de ffmpeg/ffprobe no PATH, de um Hocuspocus só para o laboratório e de LAB_VIDEO_DIR com `torre.webm` e
// `torre.mp4` (os dois com áudio). Sem H.264 no navegador, o MP4 comprova a queda para a imagem estática.
const fs = require("node:fs"),
    path = require("node:path"),
    assert = require("node:assert/strict"),
    { execFileSync } = require("node:child_process")
// O S3rver não entende o corpo em blocos com soma no fim, que o MinIO aceita.
process.env.AWS_REQUEST_CHECKSUM_CALCULATION = "WHEN_REQUIRED"
let db, campaignId
exports.seed = (app, id) => {
    db = app
    campaignId = id
}
/** Os elementos de vídeo não entram no DOM: a página guarda os que criou. */
function probe() {
    window.labVideos = []
    window.labSockets = []
    const create = document.createElement
    document.createElement = function (...args) {
        const el = create.apply(this, args)
        if (String(args[0]).toLowerCase() === "video") window.labVideos.push(el)
        return el
    }
    window.WebSocket = class extends WebSocket {
        constructor(...args) {
            super(...args)
            window.labSockets.push(this)
        }
    }
}
exports.run = async ({ pages, route, base, out, command, scene, mapId, mapVersionId }) => {
    const [m, p, q] = pages,
        report = {},
        errors = [],
        wire = pages.map(() => []),
        dir = process.env.LAB_VIDEO_DIR
    fs.mkdirSync(out, { recursive: true })
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 80, animations: "disabled" })
    const button = (page, name, exact = true) => page.getByRole("button", { name, exact })
    const read = async (page, url) => {
        const r = await page.request.get(base + url)
        assert.ok(r.ok(), `${url}: ${r.status()}`)
        return (await r.json()).data
    }
    const ready = async (page) => {
        await page.locator('canvas[aria-label="Mapa"][aria-busy="false"]').first().waitFor()
        await page.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
        await page.getByTestId("floor-curtain").waitFor({ state: "hidden" })
    }
    /** Reprodução do aparelho; o último elemento criado é o que está na tela. */
    const playing = (page) =>
        page.evaluate(() => {
            const v = window.labVideos.filter((el) => el.src.startsWith("blob:")).at(-1)
            return v ? { time: v.currentTime, paused: v.paused, loop: v.loop, muted: v.muted, now: Date.now(), duration: v.duration } : null
        })
    const until = async (get, test, label) => {
        let last
        for (let i = 0; i < 60; i++) {
            last = await get()
            if (test(last)) return last
            await new Promise((resolve) => setTimeout(resolve, 150))
        }
        throw Error(`${label}: ${JSON.stringify(last)}`)
    }
    const pixels = (page) => page.locator("canvas[data-map-ground]").first().evaluate((el) => el.toDataURL("image/jpeg", 0.6))
    const floorOf = async (page) => (await read(page, "/table/floor")).current
    for (const [i, page] of pages.entries()) {
        page.setDefaultTimeout(15000)
        await page.addInitScript(probe)
        page.on("pageerror", (error) => errors.push(`${i}: ${error.message}`))
        page.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => wire[i].push(payload.toString())))
        page.on("response", async (r) => {
            if (r.headers()["content-type"]?.includes("json")) wire[i].push(await r.text().catch(() => ""))
        })
    }
    await Promise.all(pages.map((page) => page.goto(route)))
    await Promise.all(pages.map(ready))

    // 1. Envio do vídeo pela tela: progresso, instante da imagem estática e áudio removido pelo servidor.
    await button(m, "Preparação").click()
    const preparation = m.locator("[data-glass-window]").filter({ hasText: /^Preparação ·/ })
    await preparation.getByText("Mapas", { exact: true }).first().click()
    await preparation.getByRole("button", { name: "Enviar mapa" }).click()
    const dialog = m.getByRole("dialog").filter({ hasText: "Enviar mapa" })
    await dialog.getByLabel("Arquivo do mapa").setInputFiles(path.join(dir, "torre.webm"))
    await dialog.getByRole("slider", { name: "Instante da imagem estática" }).press("PageUp")
    await dialog.getByLabel("Nome do mapa").fill("Torre animada")
    await shot(m, "envio")
    const sending = Date.now()
    await dialog.getByRole("button", { name: "Enviar", exact: true }).click()
    await dialog.waitFor({ state: "hidden", timeout: 60000 })
    report["envio e preparo do vídeo (ms)"] = Date.now() - sending
    let animated = (await read(m, "/maps?status=active")).items.find((i) => i.name === "Torre animada")
    const { MapAssets } = db
    const asset = await MapAssets.findOne({ "video.durationMs": { $gt: 0 } }).lean()
    assert.equal(asset.state === "pending", false)
    // O mesmo caminho com MP4, pela API: o arquivo guardado só tem a faixa de vídeo.
    const post = async (url, data, headers = {}) => {
        const r = await m.request.post(base + url, { data, headers: { "X-Operation": crypto.randomUUID(), "X-Map-Name": "Torre%20MP4", ...headers } })
        assert.ok(r.ok(), await r.text())
        return (await r.json()).data
    }
    const mp4 = fs.readFileSync(path.join(dir, "torre.mp4")),
        slot = await post("/maps/videos", { size: mp4.length, type: "video/mp4" })
    assert.ok((await fetch(slot.url, { method: "PUT", headers: slot.headers, body: mp4 })).ok)
    let h264 = await post("/maps", {}, { "X-Map-Video": slot.id, "X-Map-Poster": "1000" })
    const streams = async (id, scope) => {
        const r = await m.request.get(base + scope),
            file = path.join(dir, "conferir-" + id)
        assert.ok(r.ok(), `${scope}: ${r.status()}`)
        fs.writeFileSync(file, await r.body())
        return execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", file]).toString().trim()
    }
    for (const map of [animated, h264]) assert.ok(map.video?.url, "o mapa informa o vídeo")
    for (const [name, map] of [["webm", animated], ["mp4", h264]]) {
        report[`faixas guardadas (${name})`] = await streams(name, new URL(map.video.url, route).pathname.split(`/campaigns/${campaignId}`)[1] + new URL(map.video.url, route).search)
        assert.equal(report[`faixas guardadas (${name})`], "video")
    }

    // Depois do envio, a calibração abre sozinha. Ela acontece sobre o vídeo em movimento, com a prévia só desta janela.
    const calibration = m.locator("[data-glass-window]").filter({ hasText: /^Mapa ·/ })
    await calibration.locator('canvas[aria-label="Mapa"][aria-busy="false"]').waitFor()
    await until(() => playing(m), (v) => v && !v.paused && v.time > 0, "prévia na calibração")
    await shot(m, "calibracao")
    await calibration.locator("button:has(svg.lucide-x)").first().click()
    await calibration.waitFor({ state: "hidden" })
    animated = await command(`/maps/${animated.id}`, { grid: animated.grid }, animated.revision, 0, "PATCH")
    h264 = await command(`/maps/${h264.id}`, { grid: h264.grid }, h264.revision, 0, "PATCH")

    // 2. Segunda cena, com parede e visão, e o lugar montado pela tela.
    const upper = await command("/scenes", { name: "Alto da torre", mapId: animated.id, mapVersionId: animated.versionId })
    const uuid = () => crypto.randomUUID(),
        a = uuid(),
        b = uuid()
    const graph = {
        enabled: true,
        vertices: [
            { x: 900, y: 5, id: a, revision: 0 },
            { x: 900, y: 795, id: b, revision: 0 },
        ],
        walls: [{ a, b, id: uuid(), revision: 0 }],
        doors: [],
    }
    await command(`/scenes/${upper.id}/barriers/commands`, { action: "replace", graph, stamp: "" }, upper.revision)
    const { Tokens, Characters } = db
    const light = { enabled: true, bright: 6, dim: 6, intensity: 1, angle: 360, direction: 0, color: "#ffad63" }
    const heroRow = await Tokens.findOne({ sceneId: scene })
    await Tokens.updateOne({ _id: heroRow._id }, { $set: { "draft.light": light } })
    const wolf = await db.Npcs.findOne({ campaignId, "statBlock.name": "Lobo" })
    let entrance = (await read(m, "/scenes")).items.find((s) => s.id === scene)
    await command(
        `/scenes/${scene}/tokens/commands`,
        { action: "create", origin: { kind: "npc", name: "Lobo", npcId: String(wolf._id) }, position: { x: 385, y: 525 }, free: false },
        entrance.revision,
    )
    await preparation.getByText("Cenas", { exact: true }).first().click()
    await button(m, "Novo lugar").click()
    const place = m.locator("[data-glass-window]").filter({ has: m.getByLabel("Nome do lugar") })
    await place.getByLabel("Nome do lugar").fill("Torre de sal")
    for (const name of ["Entrada", "Alto da torre"]) {
        await m.getByLabel("Incluir andar").click()
        await m.getByRole("option", { name, exact: true }).click()
    }
    const names = place.getByRole("textbox", { name: /^Nome do andar/ })
    await names.nth(0).fill("Térreo")
    await names.nth(1).fill("Mirante")
    await shot(m, "lugar-andares")
    await button(m, "Criar lugar").click()
    await m.getByRole("radio", { name: /^Passagens/ }).click()
    await button(m, "Nova passagem").click()
    const form = m.locator("form").filter({ hasText: "Salvar passagem" })
    await form.getByLabel("Nome", { exact: true }).fill("Escada de sal")
    const mark = async (index, x, y, width, height) => {
        const target = form.locator('canvas[aria-label="Mapa"]').nth(index)
        await form.locator('canvas[aria-label="Mapa"][aria-busy="false"]').nth(index).waitFor()
        await target.scrollIntoViewIfNeeded()
        const box = await target.boundingBox(),
            z = 0.91 * Math.min(box.width / width, box.height / height)
        await m.mouse.click(box.x + box.width / 2 + (x - width / 2) * z, box.y + box.height / 2 + (y - height / 2) * z)
    }
    await mark(0, 490, 490, 1600, 1000)
    await mark(1, 640, 400, 1280, 800)
    await shot(m, "passagem")
    await button(m, "Salvar passagem").click()
    await m.getByRole("list", { name: "Passagens" }).getByText("Escada de sal").waitFor()
    const [saved] = (await read(m, "/places")).items ?? (await read(m, "/places"))
    const passage = saved.passages[0]
    assert.ok(Math.abs(passage.a.x - 490) < 25 && Math.abs(passage.b.x - 640) < 25, JSON.stringify(passage))
    await m.locator("[data-glass-window]").filter({ hasText: /^Lugar: / }).locator("button:has(svg.lucide-x)").first().click()
    await shot(m, "preparacao-cenas")

    // 3. Publicar leva os dois andares. Cada um abre o seu.
    entrance = (await read(m, "/scenes")).items.find((s) => s.id === scene)
    const table = await read(m, "/table")
    await command(`/scenes/${scene}/activate`, {}, entrance.revision, table.version)
    await preparation.locator("button:has(svg.lucide-x)").first().click()
    await Promise.all(pages.map(ready))
    await button(p, "Subir por Escada de sal").waitFor()
    await m.waitForTimeout(800)
    for (const [i, page] of pages.entries()) await shot(page, `terreo-${i}`)
    assert.equal(await playing(p), null)

    // 4. Rui sobe com o lobo. Mesmo token, mesma ficha; Ada continua no térreo sem saber para onde ele foi.
    const before = {
        tokens: await Tokens.find({ sceneId: scene }).sort({ _id: 1 }).lean(),
        sheet: await Characters.findOne({ campaignId }).lean(),
        wolf: await db.Npcs.findById(wolf._id).lean(),
    }
    wire[2].length = 0
    await button(p, "Subir por Escada de sal").click()
    const who = p.getByRole("alertdialog").or(p.getByRole("dialog")).filter({ hasText: "quem vai?" })
    await who.getByText("Lobo", { exact: true }).click()
    await shot(p, "quem-vai")
    const crossing = Date.now()
    await who.getByRole("button", { name: "Atravessar" }).click()
    await p.getByText(/^Mirante · /).first().waitFor()
    report["travessia até o nome do andar (ms)"] = Date.now() - crossing
    await ready(p)
    report["travessia até o mapa pronto (ms)"] = Date.now() - crossing
    const after = await Tokens.find({ campaignId, sceneId: upper.id }).sort({ _id: 1 }).lean()
    assert.deepEqual(after.map((t) => t.id), before.tokens.map((t) => t.id))
    assert.deepEqual(after.map((t) => String(t._id)), before.tokens.map((t) => String(t._id)))
    assert.equal(await Tokens.countDocuments({ campaignId, sceneId: scene, live: { $ne: null } }), 0)
    const same = (x, y) => assert.deepEqual(JSON.parse(JSON.stringify(x)), JSON.parse(JSON.stringify(y)))
    same(await Characters.findOne({ campaignId }).lean(), before.sheet)
    same(await db.Npcs.findById(wolf._id).lean(), before.wolf)
    for (const [i, t] of after.entries()) {
        const { position: _a, ...now } = t.live,
            { position: _b, ...then } = before.tokens[i].live
        same({ ...now, revision: 0, groupId: undefined }, { ...then, revision: 0, groupId: undefined })
    }
    await p.waitForTimeout(1200)
    assert.equal(await floorOf(q), scene)
    assert.ok(!wire[2].some((text) => /Mirante|Torre animada/.test(text) || text.includes(upper.id)), "Ada não recebe nada do andar de cima")
    for (const url of [`/table/tokens?scene=${upper.id}`, `/table/image/${table.version + 1}?scene=${upper.id}`, `/table/video/${table.version + 1}?scene=${upper.id}`]) {
        const r = await q.request.get(base + url, { headers: { "X-Scene": upper.id } })
        assert.ok([403, 404, 409].includes(r.status()), `${url}: ${r.status()}`)
    }

    // 5. O vídeo toca no andar de cima, com a luz por cima dele. O mestre visita e comanda.
    await until(() => playing(p), (v) => v && !v.paused && v.time > 0, "vídeo em Rui")
    const first = await pixels(p)
    await p.waitForTimeout(500)
    assert.ok((await pixels(p)) !== first, "o vídeo se mexe na tela")
    await shot(p, "mirante-jogador")
    await m.getByRole("button", { name: /^Andar: / }).click()
    await shot(m, "andares-do-mestre")
    await m.getByRole("menuitem", { name: /^Mirante/ }).click()
    await m.getByText(/^Mirante · /).first().waitFor()
    await ready(m)
    await until(() => playing(m), (v) => v && !v.paused && v.time > 0, "vídeo no mestre")
    await m.waitForTimeout(6000)
    const apart = async () => {
        const [x, y] = await Promise.all([playing(m), playing(p)]),
            gap = Math.abs(x.time - y.time - (x.now - y.now) / 1000) % x.duration
        return Math.round(Math.min(gap, x.duration - gap) * 1000)
    }
    report["diferença entre mestre e jogador tocando (ms)"] = await apart()
    assert.ok(report["diferença entre mestre e jogador tocando (ms)"] < 150, JSON.stringify(report))
    await m.waitForTimeout(8000)
    report["diferença depois de repetir (ms)"] = await apart()
    assert.ok(report["diferença depois de repetir (ms)"] < 150, JSON.stringify(report))
    const menu = async (page) => {
        if (!(await page.getByRole("menu").count())) await button(page, "Mapa em vídeo").click()
        await page.getByRole("menu").waitFor()
    }
    await menu(m)
    await shot(m, "controles")
    await m.getByRole("menuitem", { name: "Pausar" }).click()
    const stopped = await until(() => playing(p), (v) => v.paused, "pausa em Rui")
    await p.waitForTimeout(600)
    const [pm, pp] = [await playing(m), await playing(p)]
    report["diferença em pausa (ms)"] = Math.round(Math.abs(pm.time - pp.time) * 1000)
    assert.ok(report["diferença em pausa (ms)"] < 50 && Math.abs(pp.time - stopped.time) < 0.3)
    // Recarregar em pausa volta ao mesmo quadro e ao mesmo andar.
    await p.reload()
    await ready(p)
    assert.equal(await floorOf(p), upper.id)
    const back = await until(() => playing(p), (v) => v && v.paused && Math.abs(v.time - pp.time) < 0.05, "pausa depois de recarregar")
    report["variação da pausa ao recarregar (ms)"] = Math.round(Math.abs(back.time - pp.time) * 1000)
    // Sem repetição, o vídeo para no fim; "Repetir" volta a andar.
    await menu(m)
    await m.getByRole("menuitemcheckbox", { name: "Repetir" }).click()
    await m.getByRole("menuitem", { name: "Voltar ao início" }).click()
    if (await m.getByRole("menuitem", { name: "Reproduzir" }).count()) await m.getByRole("menuitem", { name: "Reproduzir" }).click()
    await until(() => playing(p), (v) => !v.paused && !v.loop, "reprodução sem repetir")
    await m.waitForTimeout(8600)
    const ended = await playing(p)
    assert.ok(ended.paused && ended.time > 7.5, JSON.stringify(ended))
    await menu(m)
    await m.getByRole("menuitemcheckbox", { name: "Repetir" }).click()
    await m.getByRole("menuitem", { name: "Voltar ao início" }).click()
    if (await m.getByRole("menuitem", { name: "Reproduzir" }).count()) await m.getByRole("menuitem", { name: "Reproduzir" }).click()
    await m.keyboard.press("Escape")
    await until(() => playing(p), (v) => !v.paused && v.loop, "repetição retomada")
    // A imagem estática é escolha do aparelho e não mexe no do mestre.
    await menu(p)
    assert.equal(await p.getByRole("menuitem", { name: /Pausar|Reproduzir/ }).count(), 0)
    await p.getByRole("menuitemcheckbox", { name: "Imagem estática neste aparelho" }).click()
    await p.keyboard.press("Escape")
    await p.waitForTimeout(500)
    const still = await pixels(p)
    await p.waitForTimeout(700)
    assert.equal(await pixels(p), still)
    assert.equal((await playing(m)).paused, false)
    await shot(p, "mirante-estatico")
    await menu(p)
    await p.getByRole("menuitemcheckbox", { name: "Imagem estática neste aparelho" }).click()
    await p.keyboard.press("Escape")
    await until(() => playing(p), (v) => v && !v.paused, "vídeo de volta em Rui")

    // 6. Voltar pede aprovação, e o mestre libera estando em outro andar.
    await command(`/places/${saved.id}/passages/${passage.id}`, (({ id, revision, ...input }) => ({ ...input, mode: "request" }))(passage), passage.revision, 0, "PATCH")
    await m.getByRole("button", { name: /^Andar: / }).click()
    await m.getByRole("menuitem", { name: /^Térreo/ }).click()
    await m.getByText(/^Térreo · /).first().waitFor()
    await ready(m)
    await button(p, "Pedir para descer por Escada de sal").click()
    await who.getByRole("button", { name: "Pedir ao mestre" }).click()
    await p.getByText("Esperando o mestre · Escada de sal").waitFor()
    await shot(p, "pedido-jogador")
    const card = m.getByRole("region", { name: "Pedido de Rui" })
    await card.waitFor()
    await shot(m, "pedido-mestre")
    await card.getByRole("button", { name: "Liberar" }).click()
    await p.getByText(/^Térreo · /).first().waitFor()
    await ready(p)
    // O lobo ficou em cima: Rui pode alternar entre os dois andares.
    await p.getByRole("button", { name: /^Andar: / }).click()
    assert.equal(await p.getByRole("menuitem", { name: /^(Mirante|Térreo)/ }).count(), 2)
    await shot(p, "alternar-jogador")
    await p.keyboard.press("Escape")

    // 7. "Trazer de volta" desfaz a última troca, e a queda da sala no meio volta no andar certo.
    await m.getByRole("button", { name: /^Andar: / }).click()
    await m.getByRole("menuitem", { name: /Mirante → Térreo|Térreo → Mirante/ }).first().waitFor()
    await shot(m, "trazer-de-volta")
    await p.context().setOffline(true)
    await p.evaluate(() => window.labSockets.forEach((s) => s.close()))
    await m.getByRole("menuitem", { name: /Lia de Ferro|Lia/ }).first().click()
    await until(() => floorOf(m).then(() => Tokens.countDocuments({ campaignId, sceneId: upper.id, live: { $ne: null } })), (n) => n === 2, "os dois em cima")
    await p.context().setOffline(false)
    await p.getByText(/^Mirante · /).first().waitFor({ timeout: 25000 })
    await ready(p)
    assert.equal(await floorOf(p), upper.id)
    assert.equal(await Tokens.countDocuments({ campaignId, live: { $ne: null } }), 2)
    await until(() => playing(p), (v) => v && !v.paused, "vídeo depois da queda")
    await shot(p, "depois-da-queda")

    // 8. Celular com movimento reduzido: sem vídeo. A escolha feita antes neste aparelho valeria mais que a do sistema.
    await p.evaluate(() => localStorage.removeItem("dndicas:campaign-map-still"))
    await p.emulateMedia({ reducedMotion: "reduce" })
    await p.setViewportSize({ width: 390, height: 844 })
    await p.reload()
    await ready(p)
    await p.waitForTimeout(800)
    assert.equal(await playing(p), null)
    await shot(p, "celular")

    // 9. MP4 numa cena sem lugar. Num navegador sem H.264, a mesa segue na imagem estática e avisa.
    const other = await command("/scenes", { name: "Sala MP4", mapId: h264.id, mapVersionId: h264.versionId })
    await command(`/scenes/${other.id}/activate`, {}, other.revision, (await read(m, "/table")).version)
    await m.getByText("Na mesa: Sala MP4").waitFor()
    await ready(m)
    await ready(q)
    const supported = await m.evaluate(() => document.createElement("video").canPlayType('video/mp4; codecs="avc1.640028"'))
    report["H.264 neste Chromium"] = supported || "sem suporte"
    await menu(m)
    if (!supported) await m.getByText("O vídeo não abriu neste aparelho. Você está vendo a imagem estática.").waitFor()
    await shot(m, "cena-mp4")
    assert.equal(await m.getByRole("button", { name: /^Andar: / }).count(), 0)
    assert.deepEqual(errors, [])
    fs.writeFileSync(`${out}/medidas.json`, JSON.stringify(report, null, 2) + "\n")
    console.log(report)
}
