// node dev/campaign-maps/table.cjs --player-light [--rtt150] [--phone] [--dense] [--map-video] --no-video
// Luz e visão no navegador do jogador (DND-152): mestre, Rui (Lia) e Ada em navegadores separados.
// --phone: Rui no celular, com toque e CPU 4× mais lenta. --map-video: LAB_VIDEO_FILE aponta para um WebM de 1600×1000,
// com ffmpeg e ffprobe no PATH. As medidas saem do próprio Canvas: rótulo do token e pixels do mapa iluminado.
const assert = require("node:assert/strict"),
    fs = require("node:fs")
const flag = (name) => process.argv.includes("--" + name)
const phone = flag("phone"),
    dense = flag("dense"),
    animated = flag("map-video")
// O S3rver não entende o corpo em blocos com soma no fim, que o MinIO aceita.
if (animated) process.env.AWS_REQUEST_CHECKSUM_CALCULATION = "WHEN_REQUIRED"
exports.contexts = phone ? [{}, { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 }, {}] : []
const rest = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const uuid = () => crypto.randomUUID()
let db, second, npcs
exports.seed = async (app, campaignId) => {
    db = app
    const ada = await app.MemberModel.findOne({ campaignId, userId: "q" }),
        hero = await app.Characters.findOne({ campaignId }).select("-_id").lean()
    second = String((await app.Characters.collection.insertOne({ ...hero, memberId: String(ada._id), operation: uuid() })).insertedId)
    npcs = await app.Npcs.find({ campaignId }).lean()
}
/** Guarda, por quadro do Canvas, os rótulos desenhados e a extensão iluminada na linha de cada sonda. */
function probe() {
    const lab = (window.lab = { labels: {}, paints: [], frames: [], probes: [], on: false })
    const proto = CanvasRenderingContext2D.prototype,
        { drawImage, clearRect, fillText } = proto
    const ground = () => document.querySelector("canvas[data-map-ground]")
    proto.drawImage = function (...args) {
        if (this.canvas === ground() && args.length === 5 && args[3] === 1600) {
            const { a, e, f } = this.getTransform()
            lab.camera = { a, e, f, density: this.canvas.width / this.canvas.clientWidth }
        }
        return drawImage.apply(this, args)
    }
    proto.clearRect = function (...args) {
        if (this.canvas.ariaLabel === "Mapa") {
            lab.labels = {}
            lab.paints.push(performance.now())
        }
        return clearRect.apply(this, args)
    }
    proto.fillText = function (...args) {
        // O cursor de quem age pelo token leva o mesmo nome, em letra própria (`bold 13px`): conte só o rótulo do token.
        if (this.canvas.ariaLabel === "Mapa" && lab.camera && !this.font.startsWith("bold 13px")) {
            const { e, f } = this.getTransform(),
                c = lab.camera
            lab.labels[args[0]] = [(e - c.e) / c.a, (f - c.f) / c.a]
        }
        return fillText.apply(this, args)
    }
    addEventListener("pointermove", (e) => (lab.pointer = [e.clientX, e.clientY]), true)
    /** Trecho iluminado contínuo em volta de `x`, na linha `y`: o centro dele é a posição da luz. */
    lab.span = (x, y) => {
        const c = lab.camera,
            canvas = ground(),
            row = Math.round(c.f + y * c.a),
            left = Math.max(0, Math.round(c.e)),
            width = Math.min(canvas.width, Math.round(c.e + 1600 * c.a)) - left
        if (row < 0 || row >= canvas.height || width <= 0) return null
        const { data } = canvas.getContext("2d").getImageData(left, row, width, 1)
        const lit = (i) => Math.max(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) > 12
        const at = Math.round(c.e + x * c.a) - left
        if (at < 0 || at >= width || !lit(at)) return null
        let a = at,
            b = at
        while (a > 0 && lit(a - 1)) a--
        while (b < width - 1 && lit(b + 1)) b++
        return [(left + a - c.e) / c.a, (left + b - c.e) / c.a]
    }
    requestAnimationFrame(function tick() {
        if (lab.on && lab.camera) {
            const frame = { t: performance.now(), labels: { ...lab.labels }, spans: [], covered: !!document.querySelector(".absolute.inset-0.z-20.bg-black") }
            if (lab.pointer) {
                const box = ground().getBoundingClientRect(),
                    c = lab.camera
                frame.pointer = ((lab.pointer[0] - box.x) * c.density - c.e) / c.a
            }
            for (const { follow, dx = 0, x, y } of lab.probes) {
                const at = follow ? lab.labels[follow]?.[0] + dx : x
                frame.spans.push(Number.isFinite(at) ? [at, lab.span(at, y)] : null)
            }
            lab.frames.push(frame)
        }
        requestAnimationFrame(tick)
    })
}
const quantile = (list, q) => list.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(list.length * q) - 1)]
const summary = (list) => ({ n: list.length, p50: +quantile(list, 0.5)?.toFixed(1), p95: +quantile(list, 0.95)?.toFixed(1), max: +quantile(list, 1)?.toFixed(1) })
const gaps = (times) => summary(times.slice(1).map((t, i) => t - times[i]))

exports.run = async ({ pages, route, base, out, command, scene }) => {
    const [gm, p, q] = pages,
        report = { modo: { celular: phone, densa: dense, video: animated, atraso150: flag("rtt150") }, erros: [] }
    fs.mkdirSync(out, { recursive: true })
    const light = { enabled: true, bright: 3, dim: 1, intensity: 1, angle: 360, direction: 0, color: "#ffad63" },
        sight = { enabled: true, suspended: false, range: 30, dark: 0, shared: true, direction: 0, angle: 360 }
    const vertices = [],
        walls = []
    const wall = (ax, ay, bx, by) => {
        const a = uuid(),
            b = uuid()
        vertices.push({ x: ax, y: ay, id: a, revision: 0 }, { x: bx, y: by, id: b, revision: 0 })
        walls.push({ a, b, id: uuid(), revision: 0 })
    }
    // Parede com porta e ponta livre embaixo: dá para contornar.
    wall(800, 10, 800, 700)
    if (dense) for (let i = 0; i < 199; i++) wall(1010 + (i % 20) * 29, 20 + Math.floor(i / 20) * 95, 1010 + (i % 20) * 29, 60 + Math.floor(i / 20) * 95)
    const graph = { enabled: true, walls, vertices, doors: [{ id: uuid(), wall: walls[0].id, start: 0.44, end: 0.56, open: false, locked: false, secret: false, revision: 0 }] }
    if (animated) {
        const file = fs.readFileSync(process.env.LAB_VIDEO_FILE)
        const post = async (url, data, headers = {}) => {
            const r = await gm.request.post(base + url, { data, headers: { "X-Operation": uuid(), "X-Map-Name": "Animado", ...headers } })
            assert.ok(r.ok(), await r.text())
            return (await r.json()).data
        }
        const slot = await post("/maps/videos", { size: file.length, type: "video/webm" })
        assert.ok((await fetch(slot.url, { method: "PUT", headers: slot.headers, body: file })).ok)
        let map = await post("/maps", {}, { "X-Map-Video": slot.id, "X-Map-Poster": "0" })
        const still = (await (await gm.request.get(base + "/maps?status=active")).json()).data.items.find((m) => m.id !== map.id)
        map = await command(`/maps/${map.id}`, { grid: still.grid }, map.revision, 0, "PATCH")
        const row = (await (await gm.request.get(base + "/scenes")).json()).data.items.find((s) => s.id === scene)
        await command(`/scenes/${scene}`, { name: "Entrada", mapId: map.id, mapVersionId: map.versionId }, row.revision, 1, "PATCH")
    }
    const revision = async () => (await (await gm.request.get(base + "/scenes")).json()).data.items.find((s) => s.id === scene).revision
    await command(`/scenes/${scene}/barriers/commands`, { action: "replace", graph, stamp: "" }, await revision())
    const row = await db.Tokens.findOne({ sceneId: scene }).lean()
    await db.Tokens.updateOne({ _id: row._id }, { $set: { "draft.light": light, "draft.sight": { ...sight, ...(row.draft.sight ?? {}), ...sight } } })
    const { characterId: _, ...plain } = row.draft
    const add = (name, position, patch) => {
        const id = String(new row._id.constructor())
        return { campaignId: row.campaignId, sceneId: scene, id, live: null, draft: { ...plain, id, kind: "npc", npcId: String(npcs[0]._id), name, position, light: undefined, sight: undefined, ...patch } }
    }
    // A tocha alcança (3 + 1) × 70 / 1,5 ≈ 187 px.
    await db.Tokens.insertMany([
        add("Ada", { x: 455, y: 735 }, { kind: "character", characterId: second, npcId: undefined, sight }),
        add("Sentinela", { x: 945, y: 735 }),
        add("Guarda", { x: 875, y: 385 }),
        add("Lobo", { x: 665, y: 245 }),
        add("SEGREDO", { x: 385, y: 805 }, { kind: "pseudo", npcId: undefined, layer: "master", hidden: true, light: { ...light, bright: 1, dim: 1, color: "#78bdff" } }),
        ...(dense
            ? Array.from({ length: 7 }, (_, i) => add("Tocha " + i, { x: 1050 + (i % 4) * 130, y: 210 + Math.floor(i / 4) * 420 }, { light: { ...light, bright: 2, dim: 1 } }))
            : []),
    ])
    await command(`/scenes/${scene}/activate`, {}, await revision(), 1)

    const wire = pages.map(() => ({ text: [], ms: [] }))
    await Promise.all(
        pages.map(async (page, i) => {
            page.setDefaultTimeout(20000)
            page.on("pageerror", (e) => report.erros.push(`${i}: ${e.message}`))
            page.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => wire[i].text.push(payload.toString())))
            await page.addInitScript(probe)
            await page.goto(route)
            await page.locator('canvas[aria-label="Mapa"][aria-busy="false"]').waitFor()
            await page.getByText(/^Reconectando/).first().waitFor({ state: "hidden" })
        }),
    )
    if (phone) await (await p.context().newCDPSession(p)).send("Emulation.setCPUThrottlingRate", { rate: 4 })
    const read = async (page = gm) => (await (await page.request.get(base + "/table/tokens")).json()).data
    const token = async (name) => (await read()).items.find((t) => t.name === name)
    const screen = async (page, x, y) => {
        const [c, box] = await Promise.all([page.evaluate(() => window.lab.camera), page.locator('canvas[aria-label="Mapa"]').boundingBox()])
        return [box.x + (c.e + x * c.a) / c.density, box.y + (c.f + y * c.a) / c.density]
    }
    const touch = phone && (await p.context().newCDPSession(p))
    /** Ponteiro na posição do mapa: mouse, ou dedo quando Rui está no celular. */
    const hand = (page) => {
        let last, still
        const finger = page === p && touch
        const send = (type, at) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at[0], y: at[1], id: 0 }] : [] })
        const to = async (x, y) => {
            const at = await screen(page, x, y)
            if (finger) await send("touchMove", at)
            else await page.mouse.move(...at)
            last = [x, y]
        }
        return {
            async down(x, y) {
                if (finger) await send("touchStart", await screen(page, x, y))
                else {
                    await to(x, y)
                    await page.mouse.down()
                }
                last = [x, y]
                still = finger
            },
            async slide(x, y, ms = 700) {
                if (still) {
                    // O dedo sai do lugar de uma vez: devagar, o toque viraria o de segurar, que abre o menu.
                    const far = Math.hypot(x - last[0], y - last[1]),
                        k = Math.min(1, 45 / far)
                    await to(last[0] + (x - last[0]) * k, last[1] + (y - last[1]) * k)
                    still = false
                }
                const from = last,
                    start = performance.now()
                for (let k = 0; k < 1; ) {
                    k = Math.min(1, (performance.now() - start) / ms)
                    await to(from[0] + (x - from[0]) * k, from[1] + (y - from[1]) * k)
                    await rest(8)
                }
            },
            to,
            up: () => (finger ? send("touchEnd") : page.mouse.up()),
            async cancel() {
                if (finger) return send("touchCancel")
                await page.keyboard.press("Escape")
                await page.mouse.up()
            },
        }
    }
    /** `probes` vazio mede só a fluidez, sem ler pixels. */
    const watch = (page, probes) =>
        page.evaluate((list) => {
            Object.assign(window.lab, { probes: list, frames: [], paints: [], on: true })
        }, probes)
    const stop = (page) =>
        page.evaluate(() => {
            window.lab.on = false
            return { frames: window.lab.frames, paints: window.lab.paints }
        })
    const settled = async (check, what, limit = 8000) => {
        const start = performance.now()
        for (;;) {
            const value = await check()
            if (value) return Math.round(performance.now() - start)
            if (performance.now() - start > limit) throw Error("Tempo esgotado: " + what)
            await rest(30)
        }
    }
    const label = (page, name) => page.evaluate((n) => window.lab.labels[n], name)
    const mode = [phone && "celular", dense && "densa", animated && "video"].filter(Boolean).map((m) => "-" + m).join("")
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}${mode}.jpg`, quality: 80 })
    const failures = []
    const check = (ok, what) => {
        console.log(ok ? "ok  " : "FALHA", what)
        if (!ok) console.log(JSON.stringify(report, null, 1))
        if (!ok) failures.push(what)
    }
    const near = (a, b, t) => Math.abs(a - b) <= t
    /** Distância entre o token desenhado e o centro da luz dele, quadro a quadro. */
    const offsets = (frames, i = 0) => frames.map((f) => f.spans[i]).filter((s) => s?.[1]).map(([x, [a, b]]) => Math.abs((a + b) / 2 - x))
    const track = (frames, name) => frames.map((f) => f.labels[name]?.[0]).filter(Number.isFinite)
    /** Sem deslocamento, "a luz acompanha" passaria com o token parado. */
    const walked = (frames) => Math.max(...track(frames, "Lia")) - Math.min(...track(frames, "Lia")) > 150
    const jumps = (list) => summary(list.slice(1).map((x, i) => Math.abs(x - list[i])))

    // Escuridão, para só a tocha iluminar.
    const panel = () => gm.getByLabel("Iluminação e visão", { exact: true }).first().click()
    const apply = async () => {
        await gm.getByRole("button", { name: "Aplicar", exact: true }).click()
        await gm.getByRole("button", { name: "Fechar iluminação e visão", exact: true }).click()
    }
    await panel()
    await gm.getByText("Escuridão", { exact: true }).click()
    await apply()
    await settled(async () => (await read()).vision.ambient.level === "dark", "escuridão")
    await settled(async () => (await label(p, "Lia")) && (await label(q, "Lia")), "Lia nas duas telas")
    await rest(800)
    await shot(p, "inicio")
    const me = hand(p),
        master = hand(gm)

    // 1 e 5. Rui arrasta a tocha; Ada acompanha. A primeira passagem mede só a fluidez.
    if (phone) {
        // No toque, só o token selecionado é arrastado: o resto move a câmera.
        await me.down(385, 455)
        await me.up()
        await rest(600)
    }
    await Promise.all([watch(p, []), watch(q, [])])
    await me.down(385, 455)
    await me.slide(315, 455, 900)
    await me.slide(505, 455, 1600)
    await me.slide(385, 455, 1200)
    const smooth = await Promise.all([stop(p), stop(q)])
    report.fluidez = { "quem arrasta (ms)": gaps(smooth[0].paints), "quem observa (ms)": gaps(smooth[1].paints) }
    const row1 = [{ follow: "Lia", y: 455 }]
    await Promise.all([watch(p, row1), watch(q, row1)])
    await me.slide(315, 455, 900)
    await me.slide(505, 455, 1600)
    await shot(p, "arraste")
    await me.up()
    await rest(700)
    const [own, seen] = await Promise.all([stop(p), stop(q)])
    report.arraste = {
        "luz longe do token, quem arrasta (px)": summary(offsets(own.frames)),
        "luz longe do token, quem observa (px)": summary(offsets(seen.frames)),
        "token longe do ponteiro (px)": summary(own.frames.filter((f) => Number.isFinite(f.labels.Lia?.[0]) && Number.isFinite(f.pointer)).map((f) => Math.abs(f.labels.Lia[0] - f.pointer))),
        "salto por quadro, quem observa (px)": jumps(track(seen.frames, "Lia")),
    }
    check(walked(own.frames) && offsets(own.frames).length > 20 && report.arraste["luz longe do token, quem arrasta (px)"].max < 25, "1. a luz acompanha o token de quem arrasta em todos os quadros")
    check(walked(seen.frames) && offsets(seen.frames).length > 20 && report.arraste["luz longe do token, quem observa (px)"].max < 25, "5. a luz acompanha o token na tela de quem observa em todos os quadros")
    check(![...own.frames, ...seen.frames].some((f) => f.covered || !f.labels.Lia), "1. a mesa não é coberta e o token não some")
    await settled(async () => (await token("Lia")).position.x === 525, "soltura gravada")

    // 3. O cursor atravessa a parede, o token não. Depois ele a contorna pela ponta de baixo.
    await rest(400)
    await Promise.all([watch(p, [{ x: 860, y: 455 }]), watch(q, [{ x: 860, y: 455 }])])
    await me.down(525, 455)
    // O token para no último ponto do ponteiro antes da parede: encoste primeiro, para não depender da velocidade.
    await me.slide(750, 455, 700)
    await me.slide(1100, 455, 500)
    await rest(500)
    await shot(p, "parede")
    const stopped = await Promise.all([stop(p), stop(q)])
    const reach = stopped.map(({ frames }) => Math.max(...track(frames, "Lia")))
    report.parede = { "x máximo do token, com a parede em 800": reach.map(Math.round) }
    check(reach.every((x) => x > 740 && x < 800), "3. o token para na parede nas duas telas")
    check(stopped.every(({ frames }) => frames.every((f) => !f.spans[0]?.[1])), "3. nada atrás da parede é iluminado")
    await Promise.all([watch(p, []), watch(q, [])])
    await me.slide(735, 560, 400)
    await me.slide(735, 850, 700)
    await me.slide(945, 850, 700)
    await rest(500)
    await shot(p, "contorno")
    const around = await Promise.all([stop(p), stop(q)])
    const ends = around.map(({ frames }) => track(frames, "Lia").at(-1))
    report.parede["x ao contornar"] = ends.map(Math.round)
    check(ends.every((x) => near(x, 945, 30)), "3. o token segue ao contornar a parede nas duas telas")
    await me.cancel()
    await settled(async () => near((await label(p, "Lia"))[0], 525, 2) && near((await label(q, "Lia"))[0], 525, 2), "cancelamento")
    check((await token("Lia")).position.x === 525, "3. cancelar devolve o token à posição gravada")
    const finish = () => {
        check(!report.erros.length, "sem erro de página")
        report.falhas = failures
        fs.writeFileSync(`${out}/medidas${mode}.json`, JSON.stringify(report, null, 2) + "\n")
        console.log(JSON.stringify(report, null, 2))
        assert.deepEqual(failures, [])
    }
    if (phone) return finish()

    // 8. Solta e arrasta de novo em seguida: o token nunca volta.
    await watch(p, [])
    await watch(q, [])
    await me.down(525, 455)
    await me.slide(455, 455, 250)
    await me.up()
    await me.down(455, 455)
    await me.slide(385, 455, 250)
    await me.up()
    await rest(1200)
    const again = await Promise.all([stop(p), stop(q)])
    const back = again.map(({ frames }) => Math.max(0, ...track(frames, "Lia").map((x, i, l) => (i ? x - l[i - 1] : 0))))
    report["volta à posição antiga (px)"] = back.map((x) => +x.toFixed(1))
    check(back.every((x) => x < 6), "8. nada volta à posição antiga ao soltar e arrastar de novo")
    await settled(async () => (await token("Lia")).position.x === 385, "segunda soltura")

    // 7. Grupo com tocha oculta: a luz acompanha, sem o token aparecer.
    // Pelo menu da mesa: o comando HTTP reconectaria a sala no meio do teste.
    const menu = async (item, ...spots) => {
        await gm.keyboard.press("Escape")
        await gm.keyboard.down("Control")
        for (const at of spots) await gm.mouse.click(...(await screen(gm, ...at)))
        await gm.keyboard.up("Control")
        await gm.mouse.click(...(await screen(gm, ...spots.at(-1))), { button: "right" })
        await gm.getByRole("menuitem", { name: item, exact: true }).click()
    }
    const grouped = async () => !!(await token("Lia")).groupId
    const secret = (await token("SEGREDO")).id
    await menu("Agrupar", [385, 455], [385, 805])
    await settled(grouped, "grupo")
    await rest(600)
    const both = [{ follow: "Lia", y: 455 }, { follow: "Lia", y: 805 }]
    for (const [who, pen] of [["mestre", master], ["jogador", me]]) {
        await watch(p, both)
        await pen.down(385, 455)
        await pen.slide(315, 455, 600)
        await pen.slide(490, 455, 1200)
        await rest(200)
        if (who === "mestre") await shot(p, "grupo-oculto")
        await pen.slide(385, 455, 700)
        await pen.up()
        await rest(700)
        const { frames } = await stop(p)
        const shift = summary(offsets(frames, 1))
        report[`luz oculta do grupo, arraste do ${who} (px)`] = shift
        check(walked(frames) && shift.n > 20 && shift.max < 25, `7. a luz oculta acompanha o grupo no arraste do ${who}`)
    }
    check(!wire.slice(1).some((w) => w.text.some((t) => t.includes("SEGREDO") || t.includes(secret))), "7. nem nome nem id do token oculto chegam aos jogadores")
    await menu("Desagrupar", [385, 455], [385, 805])
    await settled(async () => !(await grouped()), "grupo desfeito")
    await gm.keyboard.press("Escape")
    await rest(500)

    // F1. O mestre solta só a tocha oculta fora do centro da casa: ela fica onde a grade a encaixou, sem esperar a prévia vencer.
    await watch(p, [{ x: 450, y: 805 }])
    await master.down(385, 805)
    await master.slide(478, 822, 700)
    await rest(300)
    const free = await p.evaluate(() => window.lab.span(450, 805))
    await master.up()
    const confirmed = await settled(async () => (await token("SEGREDO")).position.x === 455, "encaixe da tocha")
    await rest(350)
    const snapped = await p.evaluate(() => window.lab.span(450, 805))
    await stop(p)
    const middle = ([a, b]) => Math.round((a + b) / 2)
    report["tocha oculta solta (x)"] = { livre: middle(free), encaixada: middle(snapped), "gravação (ms)": confirmed }
    check(near(middle(free), 478, 12) && near(middle(snapped), 455, 6), "F1. a tocha oculta assume a posição gravada logo após a soltura")

    // 4. Área com um NPC: aparece, some ao voltar, e o arraste cancelado não fica explorado.
    await panel()
    await gm.getByText("Exploração persistente", { exact: true }).click()
    await apply()
    await rest(1500)
    const version = async () => (await (await gm.request.get(base + "/table")).json()).data.version
    const exploration = async () => (await (await p.request.get(`${base}/table/exploration?version=${await version()}`)).json()).data
    const before = await exploration()
    assert(Object.keys(before.parts).length)
    assert.equal(await label(p, "Sentinela"), undefined)
    await watch(p, [])
    await me.down(385, 455)
    await me.slide(735, 560, 500)
    await me.slide(735, 850, 500)
    await me.slide(860, 850, 300)
    report["NPC aparece após chegar (ms)"] = await settled(() => label(p, "Sentinela"), "NPC revelado")
    await shot(p, "revelado")
    await me.slide(735, 850, 300)
    await me.slide(735, 560, 500)
    await me.slide(385, 455, 500)
    await rest(100)
    check(!(await label(p, "Sentinela")), "4. o NPC some quando o jogador volta, ainda sem soltar")
    await me.cancel()
    await rest(1500)
    await stop(p)
    assert.deepEqual(await exploration(), before)
    check((await token("Lia")).position.x === 385, "4. o arraste cancelado não grava posição nem exploração")
    await me.down(385, 455)
    await me.slide(525, 455, 500)
    await me.up()
    // A rota recusa a leitura quando a mesa muda no meio dela, como nesta gravação: tenta de novo.
    await settled(async () => (await exploration())?.revision > before.revision, "exploração da soltura")
    check(true, "4. a exploração só cresce ao soltar")

    // 6 e F4. Mudar a parede encerra o arraste em curso, como antes desta tarefa: o token volta à posição gravada.
    await me.down(525, 455)
    await me.slide(735, 385, 600)
    await me.up()
    await settled(async () => (await token("Lia")).position.x === 735, "Lia junto à porta")
    await settled(() => label(p, "Lobo"), "Lobo à vista")
    await gm.getByLabel("Paredes e portas", { exact: true }).click()
    const door = async (open) => {
        await gm.mouse.click(...(await screen(gm, 800, 355)))
        await settled(async () => (await read()).barriers.graph.doors[0].open === open, "porta")
    }
    await Promise.all([watch(p, []), watch(q, [])])
    await me.down(735, 385)
    await me.slide(715, 355, 300)
    await door(true)
    report["porta aberta no arraste: NPC aparece em (ms)"] = await settled(() => label(p, "Guarda"), "Guarda pela porta aberta")
    await rest(400)
    await me.cancel()
    await rest(400)
    await shot(p, "porta-aberta")
    const opened = await Promise.all([stop(p), stop(q)])
    check(!opened.some(({ frames }) => frames.some((f) => f.covered)), "6. abrir a porta no arraste não cobre a mesa")
    check(opened[0].frames.every((f) => f.labels.Lia && f.labels.Lobo), "6. o que já aparecia continua visível ao abrir a porta")
    await me.down(735, 385)
    await me.slide(735, 355, 300)
    await me.slide(905, 355, 600)
    // De onde está, Ada não vê o outro lado da porta: o token some para ela até voltar.
    await settled(async () => near((await label(p, "Lia"))?.[0], 905, 5) && !(await label(q, "Lia")), "Lia do outro lado")
    await door(false)
    report["porta fechada no arraste: NPC some em (ms)"] = await settled(async () => !(await label(p, "Guarda")), "Guarda escondido pela porta fechada")
    await rest(600)
    const [mine, theirs] = [await label(p, "Lia"), await label(q, "Lia")]
    await shot(p, "porta-fechada")
    check(near(mine?.[0], 735, 2) && near(theirs?.[0], 735, 2) && !(await label(p, "Guarda")), "F4. fechar a porta no arraste devolve o token nas duas telas e esconde o que estava atrás dela")
    await me.cancel()
    check((await token("Lia")).position.x === 735, "F4. a posição gravada não mudou")
    finish()
}
