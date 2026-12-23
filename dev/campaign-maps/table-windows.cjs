// Todas as janelas e painéis da mesa, como mestre e jogador, em cada tamanho de tela (DND-148).
// Uso: node dev/campaign-maps/table.cjs --windows [--fase=antes|depois] [--telas=desktop,celular] [--so=Som,Testes]
// Guarda uma captura por janela e mede: rolagem horizontal, controle fora da tela, alvo pequeno e botão sem nome.
const fs = require("node:fs"),
    assert = require("node:assert/strict")
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
/** Só com LAB_LIVEKIT: sem ele, o roteiro segue sem a janela da chamada. */
const media = (exports.media = process.env.LAB_LIVEKIT && require("./table-touch-media.cjs"))
const phone = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const screens = {
    desktop: { viewport: { width: 1366, height: 768 } },
    largo: { viewport: { width: 1920, height: 1080 } },
    celular: { viewport: { width: 390, height: 844 }, ...phone },
    deitado: { viewport: { width: 844, height: 390 }, ...phone },
    pequeno: { viewport: { width: 360, height: 640 }, ...phone },
}
const rest = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let db, creatures, second

exports.seed = async (app, campaignId) => {
    db = app
    await require("./table-combat.cjs").seed(app, campaignId)
    const ada = await app.MemberModel.findOne({ campaignId, userId: "q" }),
        hero = await app.Characters.findOne({ campaignId }).select("-_id").lean()
    await app.Characters.collection.updateOne({ campaignId }, { $set: { "sheet.level": 1 } })
    second = String(
        (
            await app.Characters.collection.insertOne({
                ...hero,
                memberId: String(ada._id),
                operation: crypto.randomUUID(),
                sheet: { ...hero.sheet, name: "Bruma de Alto Vento", userId: "q", slug: "bruma", level: 1 },
            })
        ).insertedId,
    )
    creatures = await app.Npcs.find({ campaignId }).sort({ instanceNumber: 1 }).lean()
}

/** Gravação de mentira, só com os estados que a janela mostra: a captura real exige o serviço de egress. */
const recording = { now: 0, days: 30, revision: 1, elapsed: 0 }
exports.recordings = ({ req, res, url, user }) => {
    const path = url.pathname.split("/recordings")[1],
        now = Date.now()
    const send = (data) => {
        res.setHeader("Content-Type", "application/json")
        res.end(JSON.stringify({ success: true, data }))
    }
    if (req.method === "GET") {
        const items = [
            { id: "a".repeat(24), startedAt: now - 9e7, endedAt: now - 8e7, status: "completed", revision: 1, visibility: "owner", audioStatus: "available", expiresAt: now + 2e9, count: 3, duration: 7384000 },
            { id: "b".repeat(24), startedAt: now - 7e8, endedAt: now - 6e8, status: "partial", revision: 1, visibility: "campaign", audioStatus: "expired", expiresAt: now - 1e6, count: 4, duration: 5400000, uncertainGap: true },
        ]
        if (path === "/current") return send({ ...recording, now, owner: user === "u" })
        return send({ items: user === "u" ? items : items.slice(1), next: null })
    }
    if (!path) Object.assign(recording, { id: "c".repeat(24), status: "recording", since: now })
    if (path.endsWith("/pause")) Object.assign(recording, { status: "paused", since: undefined, elapsed: 65000 })
    if (path.endsWith("/resume")) Object.assign(recording, { status: "recording", since: now })
    if (path.endsWith("/end")) Object.assign(recording, { id: undefined, status: undefined, since: undefined, elapsed: 0 })
    recording.revision++
    send({})
}

const audit = (page) =>
    page.evaluate(() => {
        const found = { semNome: [], fora: [], pequenos: [], larguras: [], cortados: [], rodapes: [] }
        const large = document.documentElement.hasAttribute("data-table-large")
        const roots = [...document.querySelectorAll("[data-glass-window], [data-table-tool-panel], [data-radix-popper-content-wrapper], section[data-table-panel-of], aside[aria-label], [data-table-annotation], [data-destination]")].filter((el) =>
            el.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
        )
        for (const root of roots) {
            for (const el of [root, ...root.querySelectorAll("*")]) {
                const style = getComputedStyle(el)
                if (el.closest("[role=tab]") && el.scrollWidth > el.clientWidth + 1 && el.clientWidth) found.cortados.push(el.textContent)
                // Rodapé com `sticky` que não acompanha a rolagem: a ação principal fica fora da vista.
                if (style.position === "sticky" && style.bottom !== "auto" && el.clientWidth && el.getBoundingClientRect().bottom > root.getBoundingClientRect().bottom + 1)
                    found.rodapes.push(el.textContent)
                if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 40 && ["auto", "scroll"].includes(style.overflowX) && !el.matches("[role=tablist], [role=tablist] *"))
                    found.larguras.push(`${el.tagName.toLowerCase()} ${el.scrollWidth} > ${el.clientWidth}`)
            }
            for (const el of root.querySelectorAll("button, a, input, [role=slider], [role=combobox]")) {
                const box = el.getBoundingClientRect()
                if (!box.width || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
                const name =
                    el.ariaLabel || el.textContent.trim() || el.title || el.placeholder || (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent) || el.closest("label")?.textContent
                if (!name && el.type !== "file" && !el.getAttribute("aria-labelledby")) found.semNome.push(el.outerHTML.slice(0, 110))
                if (box.right > innerWidth + 1 || box.left < -1) found.fora.push(name)
                const center = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
                if (large && center && el.contains(center) && el.matches("button, a") && !el.matches("[role=checkbox],[role=switch],[role=slider],[data-small-target]") && (box.width < 43.5 || box.height < 43.5))
                    found.pequenos.push(`${name} ${Math.round(box.width)}×${Math.round(box.height)}`)
            }
        }
        found.pagina = document.documentElement.scrollWidth - innerWidth
        return found
    })

exports.run = async ({ pages, route, base, out, command, scene }) => {
    const phase = option("fase") ?? "depois",
        only = option("so")?.split(","),
        sizes = (option("telas") ?? "desktop,celular").split(",")
    const folder = `${out}/${phase}`,
        report = {}
    fs.mkdirSync(folder, { recursive: true })
    await media?.start()
    const json = async (path) => (await (await pages[0].request.get(base + path)).json()).data
    // Cena: dois personagens, três criaturas (uma oculta), portas, luz e desenhos.
    const id = () => crypto.randomUUID(),
        vertex = (x, y) => ({ id: id(), x, y, revision: 0 })
    let revision = 2
    const place = (origin, x, y) => command(`/scenes/${scene}/tokens/commands`, { action: "create", origin, position: { x, y }, free: false }, revision++)
    await place({ kind: "character", name: "Bruma de Alto Vento", characterId: second }, 385, 665)
    for (const npc of creatures) await place({ kind: "npc", name: npc.statBlock.name, npcId: String(npc._id) }, 500 + 100 * npc.instanceNumber, 455)
    const points = [vertex(490, 210), vertex(490, 770)],
        wall = { id: id(), a: points[0].id, b: points[1].id, revision: 0 }
    const door = (start, secret) => ({ id: id(), wall: wall.id, start: start / 8, end: (start + 1) / 8, open: false, locked: false, revision: 0, secret })
    const draft = await command(
        `/scenes/${scene}/barriers/commands`,
        { action: "replace", stamp: "", graph: { walls: [wall], vertices: points, doors: [door(3, false), door(5, true)], enabled: true } },
        revision,
    )
    await command(`/scenes/${scene}/activate`, {}, draft.sceneRevision, 1)
    const board = await json("/table/tokens"),
        goblin = board.items.find((t) => t.name === "Goblin 2")
    if (goblin) await command("/table/tokens/commands", { action: "edit", targets: [{ id: goblin.id, revision: goblin.revision }], patch: { hidden: true } }, 2)
    // Combate em andamento, com a iniciativa de Bruma pendente.
    const campaignId = base.split("/").at(-1),
        version = (await json("/table")).version,
        hero = String((await db.Characters.findOne({ campaignId, _id: { $ne: second } }))._id)
    const fight = async (cmd) =>
        db.commitCombat({ id: campaignId, sceneId: scene, version, accessVersion: 1 }, { id: "u", realUserId: "u" }, { operation: id(), revision: (await json("/table/combat")).revision, cmd })
    const keys = [`character:${hero}`, `character:${second}`, ...creatures.map((npc) => `npc:${npc._id}`)]
    await fight({ action: "create" })
    for (const key of keys.slice(0, 4)) await fight({ action: "add", key })
    for (const [i, total] of [[0, 17], [2, 12], [3, 9]]) await fight({ action: "initiative", key: keys[i], total })
    await fight({ action: "sort" })
    await fight({ action: "start" })

    const browser = pages[0].context().browser(),
        origin = new URL(route).origin
    await Promise.all(pages.map((page) => page.close()))
    for (const size of sizes)
        for (const [role, account] of [
            ["mestre", "u"],
            ["jogador", "p"],
        ]) {
            const context = await browser.newContext(screens[size]),
                where = `${role}-${size}`
            await context.addCookies([{ name: "account", value: account, url: origin }])
            const page = await context.newPage()
            page.setDefaultTimeout(9000)
            page.on("pageerror", (e) => console.error(where, e.message))
            if (media) await page.addInitScript(media.init)
            const button = (name, root = page) => root.getByRole("button", { name, exact: typeof name === "string" }).first()
            const compact = !["desktop", "largo"].includes(size)
            const touch = !!screens[size].hasTouch
            const press = (target) => (touch ? target.tap() : target.click())
            const enter = async () => {
                await page.goto(route)
                await page.locator('canvas[aria-label="Mapa"][aria-busy="false"]').last().waitFor({ timeout: 25000 })
                await page.getByText(/^Reconectando/).first().waitFor({ state: "hidden", timeout: 25000 })
            }
            await enter()
            if (page.url().includes("?")) await rest(500)
            const header = async (name) => {
                if (compact) await press(button("Mais opções da mesa"))
                await press(button(name))
            }
            const dock = (name) => press(button(name))
            const tool = async (name, open = "Opções") => {
                if (compact) await press(button("Ferramentas"))
                await press(button(name))
                if (compact && open) await press(button(open))
            }
            const joined = async () => {
                if (compact) await press(button("Chamada"))
                await press(button("Entrar na chamada"))
                await button("Configurar chamada").waitFor()
                await press(button("Configurar chamada"))
            }
            const owner = role === "mestre"
            // A edição da névoa só existe com a Névoa manual ligada na cena.
            const fog = async (on) => {
                await tool("Iluminação e visão", false)
                const manual = page.getByRole("switch", { name: "Névoa manual" })
                if ((await manual.isChecked()) !== on) {
                    // O campo do `Switch` é invisível: quem recebe o clique é o trilho em volta dele.
                    await press(manual.locator(".."))
                    await press(button("Aplicar"))
                    await page.getByText("Alterações não aplicadas.").waitFor({ state: "hidden" })
                    await rest(800)
                }
                await press(button(/^Fechar iluminação/i))
            }
            const steps = [
                ["Som", () => header(/^Som/)],
                ["Som efeitos", async () => (await header(/^Som/), press(page.getByText("Efeitos", { exact: true }).last())), owner],
                ["Testes", () => header(/^Testes/), owner],
                ["Testes em andamento", async () => (await header(/^Testes/), press(page.getByRole("tab", { name: /^Em andamento/ }))), owner && phase === "depois"],
                ["Combate", () => dock(/^Combate/)],
                ["Fichas", () => dock("Fichas")],
                ["Fichas NPCs", async () => (await dock("Fichas"), press(page.getByText("NPCs", { exact: true }).first())), owner],
                ["Ficha aberta", async () => (await dock("Fichas"), press(page.getByTitle("Abrir ficha").first()))],
                ["Biblioteca", () => header("Biblioteca")],
                ["Biblioteca IA", async () => (await header("Biblioteca"), press(page.getByText("Gerar com IA", { exact: true }).first())), owner],
                ["Gravação", () => header(/^Gravação da sessão|^Gravando|^Gravação pausada/)],
                ["Sessões gravadas", async () => (await header(/^Gravação da sessão|^Gravando|^Gravação pausada/), press(button("Sessões gravadas")))],
                ["Histórico", () => header(/^Histórico/)],
                ["Preparação", () => header("Preparação"), owner],
                ["Qualidade", () => header(/^Qualidade gráfica/)],
                ["Participantes", () => press(button(/^Participantes/)), compact],
                ["Medir", () => tool("Medir")],
                ["Desenhar", () => tool("Desenhar")],
                ["Texto", () => tool("Texto")],
                [
                    "Editor de texto",
                    async () => {
                        await tool("Texto", false)
                        const at = compact ? { x: 195, y: 420 } : { x: 760, y: 470 }
                        await (touch ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y))
                        await page.getByRole("dialog", { name: "Inserir texto no mapa" }).waitFor()
                    },
                ],
                ["Edição de desenhos", () => tool("Selecionar desenhos", "Lista")],
                ["Iluminação", () => tool("Iluminação e visão", false), owner],
                ["Névoa", async () => (await fog(true), tool("Névoa de guerra", false)), owner, () => fog(false)],
                ["Paredes", () => tool("Paredes e portas"), owner],
                ["Camadas", () => tool("Camadas", false)],
                ["Biblioteca de tokens", () => tool("Adicionar token", false), owner],
                ["Dados", async () => (compact && (await dock("Dados")), !compact && (await press(button("Abrir dados da mesa"))), press(button("Adicionar d20")))],
                ["Chamada", joined, !!media],
            ]
            for (const [name, open, applies = true, restore] of steps) {
                if (!applies || (only && !only.includes(name))) continue
                const file = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll(" ", "-")
                try {
                    await open()
                    await rest(900)
                    ;(report[name] ??= {})[where] = await audit(page)
                } catch (error) {
                    ;(report[name] ??= {})[where] = { falha: error.message.split("\n")[0] }
                }
                await page.screenshot({ path: `${folder}/${where}-${file}.jpg`, quality: 78 })
                await enter()
                if (restore) await restore().then(enter)
            }
            await context.close()
        }
    fs.writeFileSync(`${folder}/medidas${only ? "-parcial" : ""}.json`, JSON.stringify(report, null, 1))
    const failures = Object.entries(report).flatMap(([name, sizes]) => Object.entries(sizes).filter(([, r]) => r.falha).map(([where, r]) => `${name} · ${where}: ${r.falha}`))
    console.log(failures.length ? "Não abriram:\n" + failures.join("\n") : "Todas as janelas abriram.")
    // O bloco da ficha é o componente compartilhado com as outras telas: aqui só se exige que ele não piore.
    const known = JSON.parse(fs.readFileSync(`${out}/antes/medidas.json`, "utf8"))["Ficha aberta"]
    if (phase === "depois") {
        assert.equal(failures.length, 0, "há janelas sem captura")
        for (const [name, sizes] of Object.entries(report))
            for (const [where, r] of Object.entries(sizes))
                if (name === "Ficha aberta") {
                    const old = known[where] ?? known[where.replace(/-.*/, where.endsWith("largo") ? "-desktop" : "-celular")]
                    for (const kind of ["semNome", "fora", "larguras", "pequenos"]) assert(r[kind].length <= old[kind].length, `${name} · ${where}: ${kind}`)
                } else assert.deepEqual([r.semNome, r.fora, r.larguras, r.pequenos, r.cortados, r.rodapes], [[], [], [], [], [], []], `${name} · ${where}`)
    }
}
