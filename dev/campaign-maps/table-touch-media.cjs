// Chamada com mídia real no roteiro --touch: LiveKit próprio em loopback, sem tocar no serviço compartilhado.
// LAB_LIVEKIT aponta para o binário do livekit-server. O microfone e a câmera são os sintéticos do Chromium.
const assert = require("node:assert/strict"),
    fs = require("node:fs"),
    { spawn } = require("node:child_process"),
    { randomBytes } = require("node:crypto")
const port = 7980,
    key = "lab",
    secret = randomBytes(32).toString("hex")
let server
exports.args = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
exports.stop = () => server?.kill()
exports.start = async () => {
    process.env.LIVEKIT_SIGNAL_LOGS_SAFE = "1"
    const config = {
        port,
        bind_addresses: ["127.0.0.1"],
        rtc: { tcp_port: port + 1, udp_port: port + 2, node_ip: "127.0.0.1", use_external_ip: false, enable_loopback_candidate: true, interfaces: { includes: ["lo"] } },
        logging: { level: "warn" },
        keys: { [key]: secret },
    }
    server = spawn(process.env.LAB_LIVEKIT, [], { env: { LIVEKIT_CONFIG: JSON.stringify(config) }, stdio: ["ignore", "ignore", "inherit"] })
    const sdk = await import("livekit-server-sdk")
    const internal = `http://127.0.0.1:${port}`
    global.labCall = {
        instance: "lab", namespace: "lab", prefix: "lab:lab:", version: "1", internal, key, secret, sdk,
        serverUrl: `ws://127.0.0.1:${port}`,
        rooms: new sdk.RoomServiceClient(internal, key, secret),
    }
    for (let i = 0; i < 50; i++) {
        if (await fetch(internal).then((r) => r.ok, () => false)) return
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw Error("LiveKit do laboratório não respondeu")
}
/** Rota, vínculo com a campanha, admissão e emissão do ingresso são os da aplicação; muda só o destino e a sessão. */
exports.fixtures = {
    "@/features/livekit/server/config": `export const config=async()=>global.labCall,validateEndpoints=()=>global.labCall`,
    "@/features/livekit/server/rotation": `export const withGate=(_,action)=>action(async()=>{})`,
    "@/features/livekit/server/events": `export const scheduleRecordings=()=>{},scheduleReview=()=>{}`,
    "@/features/campaigns/server/call/authorization": `export const authorizeCall=async()=>({user:global.actorScope.getStore(),expires:Date.now()+3600000,sessionVersion:0})`,
}
/** Guarda as conexões WebRTC para ler o que de fato chegou, e permite abrir um teclado simulado. */
exports.init = () => {
    const Native = window.RTCPeerConnection
    window.labPeers = []
    window.RTCPeerConnection = class extends Native {
        constructor(...args) {
            super(...args)
            window.labPeers.push(this)
        }
    }
    window.labKeyboard = (height) => {
        const viewport = window.visualViewport
        // Como no Chrome do Android e no Safari: só a área visível encolhe; o layout da página não muda.
        if (height) Object.defineProperty(viewport, "height", { configurable: true, get: () => innerHeight - height })
        else delete viewport.height
        document.querySelector("#teclado")?.remove()
        if (height) {
            const cover = Object.assign(document.createElement("div"), { id: "teclado", textContent: "teclado simulado pelo laboratório" })
            cover.style.cssText = `position:fixed;inset:auto 0 0;height:${height}px;z-index:99999;background:#3f3f46;color:#fff;display:grid;place-items:center`
            document.body.append(cover)
        }
        viewport.dispatchEvent(new Event("resize"))
    }
}
/** Som e quadros recebidos dos outros, acumulados. */
const received = (page) =>
    page.evaluate(async () => {
        const sum = { energia: 0, quadros: 0 }
        for (const pc of window.labPeers)
            for (const s of (await pc.getStats()).values())
                if (s.type === "inbound-rtp") {
                    sum.energia += s.totalAudioEnergy ?? 0
                    sum.quadros += s.framesDecoded ?? 0
                }
        return sum
    })
/** Vídeos remotos que estão andando na tela, e não só recebidos. */
const playing = (page) =>
    page.evaluate(async () => {
        const list = [...document.querySelectorAll("video")].filter((v) => v.videoWidth && v.checkVisibility()),
            before = list.map((v) => v.currentTime)
        await new Promise((resolve) => setTimeout(resolve, 600))
        return list.filter((v, i) => v.currentTime > before[i]).length
    })
exports.run = async ({ gm, rui, finger, button, screen, token, until, rest, shot, fits, results, http, rolls, base }) => {
    const found = (results.midia = {})
    const closeWindow = () => rui.locator("[data-glass-window] button:has(svg.lucide-x)").first().tap()
    // Os dois entram, falam e ligam a câmera.
    await button(gm, "Entrar na chamada").click()
    await button(rui, "Chamada").tap()
    await button(rui, "Entrar na chamada").tap()
    await button(gm, "Ligar microfone").click()
    await button(gm, "Ligar câmera").click()
    await button(rui, "Ligar microfone").first().tap()
    await button(rui, "Desligar microfone").first().waitFor()
    await button(rui, "Ligar câmera").tap()
    // Em tela estreita os vídeos começam recolhidos, para não cobrir o mapa.
    for (const name of ["Lia", "Rui"]) await button(rui, `Expandir vídeo de ${name}`).tap()
    for (const page of [gm, rui]) await until(async () => (await playing(page)) === 2, "dois vídeos em movimento")
    const heard = await Promise.all([gm, rui].map(received))
    await rest(3000)
    const later = await Promise.all([gm, rui].map(received))
    for (const i of [0, 1]) {
        assert(later[i].energia > heard[i].energia, "som do outro participante")
        assert(later[i].quadros > heard[i].quadros + 10, "vídeo do outro participante")
    }
    found.recebido = { mestre: later[0], celular: later[1] }
    await shot(rui, "celular-chamada-ativa")
    await fits(rui, "celular · chamada com vídeo")

    // Segure para falar, no dock: o mestre só ouve enquanto o dedo está no botão.
    await button(rui, "Configurar chamada").tap()
    await rui.getByText(/^Push-to-talk/).tap()
    await closeWindow()
    const talk = button(rui, "Segure para falar")
    await talk.waitFor()
    const mute = () => gm.getByLabel("Microfone desligado").count()
    await until(async () => (await mute()) === 1, "microfone fechado antes de segurar")
    const box = await talk.boundingBox(),
        spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const quiet = (await received(gm)).energia
    await rest(1500)
    const silence = (await received(gm)).energia - quiet
    await finger.down(spot)
    await until(async () => (await mute()) === 0, "microfone aberto enquanto segura")
    const opened = (await received(gm)).energia
    await rest(2500)
    const speech = (await received(gm)).energia - opened
    await shot(rui, "celular-segure-para-falar")
    await finger.up()
    await until(async () => (await mute()) === 1, "microfone fechado ao soltar")
    found.segureParaFalar = { solto: silence, segurando: speech }
    assert(speech > silence * 5 && speech > 0, "a fala chega só enquanto segura")

    // Com a chamada e os vídeos ativos: mover a peça, sem HTTP por quadro.
    const from = await token(),
        grip = await screen(rui, from.position)
    await finger.tap(grip)
    await rest(300)
    http.forEach((list) => list.splice(0))
    const next = { x: grip.x + 14, y: grip.y + 12 }
    await finger.down(grip)
    await finger.move(next)
    await finger.slide([next], [{ x: grip.x - 50, y: grip.y - 45 }], 40)
    found.httpNoArraste = http.map((list) => [...list])
    await finger.up()
    await until(async () => (await token()).revision > from.revision, "peça movida durante a chamada")
    assert.deepEqual(found.httpNoArraste, [[], [], []])

    // Rolar pela própria ficha, sem fechá-la: o total fica por cima da janela.
    await button(rui, /^Ações/).tap()
    await rui.getByRole("menuitem", { name: "Abrir ficha" }).tap()
    const roll = rui.getByRole("button", { name: "Rolar Percepção", exact: true })
    await roll.waitFor()
    await roll.scrollIntoViewIfNeeded()
    const before = await rolls()
    await roll.tap()
    await until(async () => (await rolls()).length === before.length + 1, "rolagem pela ficha")
    const done = (await rolls()).find((r) => !before.some((b) => b.result.rollId === r.result.rollId))
    const card = rui.locator(`[data-launch="${done.result.rollId}"]`)
    await card.locator("b").filter({ hasText: String(done.result.total) }).first().waitFor({ timeout: 7000 })
    await shot(rui, "celular-rolagem-ficha")
    found.ficha = await card.evaluate((el) => {
        const total = el.querySelector("b"),
            r = total.getBoundingClientRect(),
            layer = el.closest("[data-table-results]")
        // O cartão não recebe toque; por um instante ele entra no teste de acerto só para medir quem está na frente.
        const nodes = [layer, ...layer.querySelectorAll("*")]
        nodes.forEach((n) => (n.style.pointerEvents = "auto"))
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        nodes.forEach((n) => (n.style.pointerEvents = ""))
        const sheet = [...document.querySelectorAll("[data-glass-window]")].map((w) => w.getBoundingClientRect())
        return {
            total: total.textContent,
            naFrente: el.contains(top),
            sobreAFicha: sheet.some((w) => r.x >= w.x && r.right <= w.right && r.y >= w.y && r.bottom <= w.bottom),
        }
    })
    assert.deepEqual(found.ficha, { total: String(done.result.total), naFrente: true, sobreAFicha: true })
    assert(await roll.isVisible(), "a ficha continua aberta")
    assert.equal(await playing(gm), 2, "os vídeos seguem no mestre")

    // Teclado aberto sobre um campo da ficha.
    const covered = 336
    const above = (locator) => locator.evaluate((el, h) => el.getBoundingClientRect().bottom <= innerHeight - h && el.getBoundingClientRect().top >= 0, covered)
    const hp = rui.getByLabel("PV atuais da ficha")
    await hp.scrollIntoViewIfNeeded()
    await hp.tap()
    await rui.evaluate((h) => window.labKeyboard(h), covered)
    await rest(500)
    await shot(rui, "celular-teclado-ficha")
    found.teclado = { campoDaFicha: await above(hp) }
    await rui.evaluate(() => window.labKeyboard(0))
    // A ficha não fecha enquanto grava o campo que perdeu o foco: espera a gravação e fecha.
    await hp.blur()
    await rest(2500)
    await closeWindow()
    await rui.locator("[data-glass-window]").first().waitFor({ state: "hidden" })

    // Texto no mapa: editor e botão de salvar acima do teclado, e a câmera parada.
    const drawn = async () => (await (await rui.request.get(base + "/table/drawings")).json()).data.items.length
    const kept = await drawn()
    await button(rui, "Ferramentas").tap()
    await button(rui, "Texto").tap()
    await rest(200)
    const still = await screen(rui, from.position)
    await finger.tap({ x: 120, y: 420 })
    const editor = rui.getByRole("dialog", { name: "Inserir texto no mapa" })
    await editor.waitFor()
    await rui.evaluate((h) => window.labKeyboard(h), covered)
    await rest(500)
    await rui.keyboard.type("Cuidado com a porta")
    await shot(rui, "celular-teclado-texto")
    found.teclado.editorDeTexto = await above(editor)
    found.teclado.salvarTexto = await above(button(rui, "Salvar texto"))
    found.teclado.cameraParada = Object.entries(await screen(rui, from.position)).every(([k, v]) => Math.abs(v - still[k]) < 0.01)
    await button(rui, "Salvar texto").tap()
    await editor.waitFor({ state: "hidden" })
    await rui.evaluate(() => window.labKeyboard(0))
    await until(async () => (await drawn()) === kept + 1, "texto gravado com o teclado aberto")
    assert.deepEqual(found.teclado, { campoDaFicha: true, editorDeTexto: true, salvarTexto: true, cameraParada: true })

    // A chamada segue viva até aqui; recolhe os vídeos e devolve a mesa ao roteiro.
    assert.equal(await playing(rui), 2, "os vídeos seguem no celular")
    for (const name of ["Lia", "Rui"]) await button(rui, `Recolher vídeo de ${name}`).tap()
    await button(rui, "Ferramentas").tap()
    await button(rui, "Selecionar").tap()
    await rest(200)
}
