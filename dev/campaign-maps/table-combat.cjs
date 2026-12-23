const assert = require("node:assert/strict"),
    fs = require("node:fs")
let creatures
exports.seed = async (app, campaignId) => {
    const filter = { campaignId },
        hero = await app.Characters.findOne(filter)
    Object.assign(hero.sheet, { slug: "lia", userId: "p", hpMax: 25, hpCurrent: 15, hpTemp: 3, wisdom: 16 })
    hero.attacks.push({ name: "Arco", attackBonus: "+5", damageType: "1d8+3", sheetId: hero._id })
    await hero.save()
    creatures = await app.Npcs.find(filter).sort({ instanceNumber: 1 })
    for (const npc of creatures) {
        if (npc.controllerMemberId) npc.permissions = { move: true, edit: true, read: true }
        npc.statBlock = {
            ...npc.statBlock,
            hitPointsFormula: "1d8+1",
            attributes: { strength: 10, constitution: 10, dexterity: 12, intelligence: 10, wisdom: 10, charisma: 10 },
            challengeRating: "1",
            armorClass: 12,
            skills: {},
            savingThrows: {},
            senses: {},
            actions: [
                { name: "Arco", description: "Disparo", attackRoll: 4, hitRoll: "5 perfurante" },
                { name: "Flecha", description: "Disparo", hitRoll: "1d6 + 2 de dano perfurante" },
            ],
            damageResistances: [],
            damageImmunities: [],
            damageVulnerabilities: [],
            conditionImmunities: [],
        }
        await npc.save()
    }
}
exports.run = async ({ pages: [gm, p], route, base, out, command, scene }) => {
    let rev = 2
    for (const npc of creatures) {
        await command(
            `/scenes/${scene}/tokens/commands`,
            {
                action: "create",
                origin: { kind: "npc", name: npc.statBlock.name, npcId: String(npc._id) },
                position: { x: 500 + 100 * npc.instanceNumber, y: 455 },
                free: false,
            },
            rev++,
        )
    }
    await command(`/scenes/${scene}/activate`, {}, rev, 1)
    const click = (root, name) => root.getByRole("button", { name, exact: true }).first().click({ timeout: 10000 })
    const state = async (page) => (await (await page.request.get(base + "/table/combat")).json()).data
    const shot = (page, name) => page.screenshot({ path: `${out}/${name}.jpg`, quality: 85 })
    const row = (page, name) => page.locator("article").filter({ hasText: name }).first()
    /** O nome do combatente abre a ficha; o menu guarda as demais ações. */
    const sheet = (root) => root.getByTitle(/^Abrir (ficha|NPC)$/).first().click({ timeout: 10000 })
    const menu = async (page, root) => {
        await root.getByRole("button", { name: /^Ações de/ }).first().press("Enter")
        return page.getByRole("menu")
    }
    const both = async (fn) => Promise.all([gm, p].map(fn))
    const hide = async (hidden) => {
        const board = (await (await gm.request.get(base + "/table/tokens")).json()).data
        const { id, revision } = board.items.find((t) => t.name === "Goblin 2")
        await command("/table/tokens/commands", { action: "edit", targets: [{ id, revision }], patch: { hidden } }, 2)
    }
    await hide(true)
    let leaked = false,
        watched = 0
    p.on("websocket", (ws) =>
        ws.on("framereceived", ({ payload }) => {
            const data = payload.toString()
            if (data.includes("combat-state")) {
                watched++
                if (data.includes("segredo-privado") || (!revealed && data.includes("Goblin 2"))) leaked = true
            }
        }),
    )
    let revealed = false
    await gm.addInitScript(() => {
        window.WebSocket = class extends WebSocket {
            constructor(...args) {
                super(...args)
                this.addEventListener("message", (e) => {
                    if (window.dropRoll && typeof e.data !== "string" && new TextDecoder().decode(e.data).includes("dice-ack")) {
                        e.stopImmediatePropagation()
                        window.dropRoll = false
                    }
                })
            }
        }
    })
    await p.addInitScript(() => {
        window.WebSocket = class extends WebSocket {
            constructor(...args) {
                super(...args)
                this.addEventListener("message", (e) => {
                    if (!window.dropAck || typeof e.data === "string" || !new TextDecoder().decode(e.data).includes("combat-ack")) return
                    e.stopImmediatePropagation()
                    window.dropAck = false
                    this.close()
                })
            }
        }
    })
    await both((page) => page.goto(route))
    await both((page) => click(page, "Combate"))
    await click(gm, "Montar encontro")
    for (let i = 0; i < 4; i++) {
        await click(gm, "Adicionar ao combate")
        await gm.locator('input[aria-label^="Iniciativa de"]').nth(i).waitFor()
    }
    const manual = async (name) => {
        const input = gm.getByLabel(`Iniciativa de ${name}`, { exact: true })
        await input.fill("40")
        await input.press("Enter")
        await gm.waitForFunction(
            (name) =>
                document
                    .querySelector(`input[aria-label="Iniciativa de ${name}"]`)
                    ?.closest("article")
                    ?.querySelector('button[aria-label^="Subir"]')?.disabled,
            name,
        )
    }
    await manual("Goblin 2")
    await click(gm, "Rolar pendentes")
    await gm.waitForFunction(() => [...document.querySelectorAll('input[aria-label^="Iniciativa de"]')].every((e) => e.value))
    await click(gm, "Iniciar combate")
    await both((page) => page.getByText("Rodada 1", { exact: true }).waitFor())
    const privateTurn = await state(p)
    assert.equal(privateTurn.actors.length, 3)
    assert(!privateTurn.actors.some((a) => a.active))
    assert(!JSON.stringify(privateTurn).includes("Goblin 2"))
    await shot(p, "turno-oculto")
    revealed = true
    await hide(false)
    await row(p, "Goblin 2").waitFor({ timeout: 15000 })
    assert(watched > 0 && !leaked)
    await both((page, i) => shot(page, `mesa-${i}`))
    const before = await state(p)
    assert.equal(before.actors.length, 4)
    assert(!JSON.stringify(before).includes("segredo-privado"))
    await sheet(row(p, "Lia"))
    await p.getByText("Ajustar PV · Condições e concentração", { exact: true }).click({ timeout: 7000 })
    const amount = p.getByLabel("Valor do ajuste de PV")
    await amount.fill("7")
    await amount.blur()
    await p.evaluate(() => (window.dropAck = true))
    const recovery = p.waitForResponse((r) => r.url().includes("/combat/operations/"), { timeout: 15000 })
    await click(p, "Tirar")
    assert(await p.getByRole("button", { name: "Curar", exact: true }).isDisabled())
    assert.equal(await amount.inputValue(), "7")
    await p.getByRole("button", { name: "Curar", exact: true }).evaluate((button) => button.click())
    const recovered = (await (await recovery).json()).data.revision
    assert.equal(recovered, 2)
    await p.getByText("11/25 PV", { exact: true }).first().waitFor()
    await p.getByLabel("Quantidade de PV").fill("5")
    await Promise.all([click(p, "Cura"), click(gm, "Próximo turno")])
    await p.getByText("16/25 PV", { exact: true }).first().waitFor()
    await shot(p, "ficha")
    for (const name of ["ataque", "dano", "salvaguarda de Sabedoria", "Percepção"]) {
        await click(p, `Rolar ${name}`)
        await p
            .locator("[data-launch]")
            .filter({ hasText: new RegExp(name, "i") })
            .first()
            .waitFor({ timeout: 7000 })
    }
    const after = await state(p)
    assert.notEqual(before.actors.find((a) => a.active).id, after.actors.find((a) => a.active).id)
    await click(gm, "Próxima rodada")
    await p.getByText("Rodada 2", { exact: true }).waitFor()
    await click(gm, "Rodada anterior")
    await p.getByText("Rodada 1", { exact: true }).waitFor()
    await sheet(row(gm, "Goblin 1"))
    await click(gm, "Rolar ataque")
    await gm.locator("[data-launch]").filter({ hasText: "Ataque · Goblin 1" }).first().waitFor({ timeout: 9000 })
    const damages = gm.getByRole("button", { name: "Rolar dano", exact: true })
    await damages.nth(0).click()
    await gm.locator("[data-launch]").filter({ hasText: "Dano · Goblin 1" }).first().waitFor()
    await gm.route("**/table/rolls/*", (route) => route.fulfill({ status: 503, json: {} }))
    await gm.evaluate(() => (window.dropRoll = true))
    await damages.nth(1).click()
    await gm.locator("[data-launch]").filter({ hasText: "Dano · Goblin 1" }).nth(1).waitFor()
    await gm.getByText("Ajustar PV · Condições e concentração", { exact: true }).click()
    await gm.getByLabel("Quantidade de PV").fill("2")
    await click(gm, "Temporários")
    await gm.getByText("+2 temporários", { exact: true }).first().waitFor()
    await gm.getByLabel("Quantidade de PV").fill("4")
    await click(gm, "Dano")
    await gm.getByText("3/5 PV", { exact: true }).first().waitFor()
    await click(gm, "Cego")
    await row(p, "Goblin 1").getByText("Cego").waitFor()
    await gm.getByLabel("Magia ou efeito").fill("efeito privado")
    await click(gm, "Iniciar concentração")
    await row(p, "Goblin 1")
        .getByText(/Concentração/)
        .waitFor()
    assert(!JSON.stringify(await state(p)).includes("efeito privado"))
    assert.equal((await state(gm)).actors.find((x) => x.name === "Goblin 2").hp.current, 5)
    await shot(gm, "npc")
    await gm.getByText("Não foi possível confirmar a rolagem.", { exact: true }).first().waitFor({ timeout: 15000 })
    const blocked = (await menu(gm, row(gm, "Goblin 1"))).getByRole("menuitem", { name: /Rolar iniciativa/ })
    assert.equal(await blocked.getAttribute("aria-disabled"), "true")
    await gm.keyboard.press("Escape")
    const turn = gm.locator('article[aria-current="step"]')
    const first = await turn.locator("input").first().getAttribute("aria-label")
    // Com a janela de NPC sobre o painel, navegue pelo teclado.
    await gm.getByRole("button", { name: "Próximo turno", exact: true }).press("Enter")
    await gm.waitForFunction((old) => document.querySelector('article[aria-current="step"] input')?.getAttribute("aria-label") !== old, first)
    await gm.getByRole("button", { name: "Turno anterior", exact: true }).press("Enter")
    await turn.locator(`input[aria-label="${first}"]`).waitFor()
    const rolls = (await (await p.request.get(base + "/table/rolls")).json()).data.items.map((r) => [r.label, r.result.total])
    assert.equal(rolls.length, 10)
    assert.deepEqual(rolls[1], ["Dano · Goblin 1", 5])
    assert(rolls[0][1] >= 3 && rolls[0][1] <= 8)
    const current = p.getByLabel("PV atuais da ficha")
    const checkHp = (hp) => p.waitForFunction((value) => document.querySelector('[aria-label="PV atuais da ficha"]')?.value === value, String(hp), {timeout: 10000})
    await current.fill("30")
    await current.blur()
    await checkHp(25)
    const hero = (await state(p)).actors.find((a) => a.kind === "character")
    global.combatOffline = true
    try {
        const edit = await gm.request.patch(`${base}/characters/${hero.key.split(":")[1]}`, {
            headers: { "If-Match": String(hero.revision) },
            data: { hpCurrent: 17 },
        })
        assert.equal(edit.status(), 200)
        await row(p, "Lia").getByText("17/25 PV", { exact: true }).first().waitFor({ timeout: 9000 })
        await checkHp(17)
    } finally {
        global.combatOffline = false
    }
    await both((page) => page.reload())
    await both((page) => click(page, "Combate · 1"))
    await sheet(row(p, "Lobo"))
    const editor = p.getByText("Ajustar PV · Condições e concentração", { exact: true })
    await editor.waitFor()
    await click(gm, "Descer Goblin 2")
    await gm.waitForFunction(() => document.querySelector('input[aria-label^="Iniciativa de"]')?.value !== "40")
    await (await menu(gm, gm.locator('article[aria-current="step"]'))).getByRole("menuitem", { name: "Remover do combate" }).click()
    await gm.waitForFunction(() => document.querySelectorAll('input[aria-label^="Iniciativa de"]').length === 3)
    await click(gm, "Encerrar combate")
    await click(gm, "Encerrar")
    await p.getByText("Sem combate ativo", { exact: true }).waitFor({ timeout: 9000 })
    const final = await state(gm)
    assert.equal(final.actors.find((a) => a.name === "Goblin 1").spell, "efeito privado")
    assert.equal(final.actors.find((a) => a.kind === "character").hp.current, 17)
    const pet = final.actors.find((a) => a.name === "Lobo")
    await p.route("**/realtime/access", (route) => route.fulfill({ status: 503, json: {} }))
    const revalidation = p.waitForResponse((r) => r.url().endsWith("/table/combat"), { timeout: 15000 })
    const revoke = await gm.request.put(`${base}/npcs/${pet.key.split(":")[1]}/control`, {
        headers: { "If-Match": String(pet.revision) },
        data: { memberId: null, permissions: { read: false, edit: false, move: false } },
    })
    assert.equal(revoke.status(), 200)
    assert(!(await (await revalidation).json()).data.actors.some((a) => a.key === pet.key))
    await editor.waitFor({ state: "detached", timeout: 15000 })
    assert(!(await state(p)).actors.some((a) => a.key === pet.key))
    assert(!leaked)
    fs.writeFileSync(
        `${out}/resultados.json`,
        JSON.stringify(
            {
                recovered,
                externalHp: 17,
                ended: final.status,
                revoked: true,
                blockedReadmission: true,
                pendingRollTurn: true,
                clampedHp: 25,
                watched,
                leaked,
                rolls,
                seq: [before.sequence, after.sequence],
                pv: after.actors.find((a) => a.kind === "character").hp,
                order: after.actors.map((a) => [a.name, a.initiative]),
            },
            null,
            2,
        ),
    )
}
