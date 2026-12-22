const assert = require("node:assert/strict")
const plan = {
    rooms: ["Salão", "Norte", "Centro", "Sul"].map((name, n) =>
        n ? { name, x: 20, y: (n - 1) * 10, w: 20, h: 10 } : { name, x: 0, y: 0, w: 20, h: 30 },
    ),
    openings: [
        { x: 0, y: 4, axis: "y", width: 2, kind: "entry" },
        { x: 0, y: 24, axis: "y", width: 2, kind: "entry" },
        ...["door", "secret", "locked"].map((kind, n) => ({ x: 20, y: 4 + n * 10, axis: "y", width: 2, kind })),
    ],
    lights: [{ x: 10, y: 15, range: 6, description: "Braseiro" }],
}
exports.fixtures = {
    "@/features/ai/server/settings": `export const availability=async()=>({available:true}), getImageGeneratorSettings=async()=>({settings:{provider:'openai',model:'gpt-image-1'},availability:{available:true}})`,
    "@/features/ai/server/battlemaps": `const model={enabled:true,provider:'openai',model:'simulado',instructions:'teste'};export const loadBattlemap=async()=>({settings:{plan:model,vision:model}})`,
    "@/lib/ai/stream": `export async function generateAiText({dispatch,messages}){
        await dispatch();if(!messages)return {text:JSON.stringify(${JSON.stringify(plan)})}
        const {width,height}=await global.labSharp(messages[0].content[1].image).metadata()
        const wall=width/height>1.5?{a:[75,100],b:[375,100],doors:[]}:
            {a:[500,4000/30],b:[500,200],doors:[[6000/68,63000/68]]}
        return {text:JSON.stringify({grid:false,walls:[{...wall,uncertain:true}]})}
    }`,
    "@/features/ai/server/image-generator": `export async function generateAndStoreDndImage({privateGeneration:j}){await j.dispatch();return {key:await j.save({buffer:require('node:fs').readFileSync('docs/campaigns/dnd-99/cripta-real.webp')})}}`,
}
exports.run = async ({ pages: [master, player], route, base, out, command, map, character, scene }) => {
    master.setDefaultTimeout(12000)
    master.on("response", async (r) => {
        if (r.status() >= 400) console.warn(r.status(), r.url(), await r.text())
    })
    // DND-115: o fluxo não usa caixas nativas. Qualquer alert/confirm/prompt reprova a validação.
    const native = []
    master.on("dialog", async (d) => {
        native.push(`${d.type()}: ${d.message()}`)
        await d.dismiss()
    })
    const click = (name) => master.getByText(name, { exact: true }).first().click(),
        // Clica no controle e trata a confirmação Glass (alertdialog) pelo próprio DOM:
        // `confirm` texto = diálogo obrigatório; `null` = nenhum diálogo; `{ optional }` = só quando a ação o exige.
        step = async (name, confirm = name) => {
            await master.getByRole("button", { name, exact: true }).last().click()
            const box = master.getByRole("alertdialog"),
                label = typeof confirm === "string" ? confirm : confirm?.optional
            const opened = await box.waitFor({ timeout: confirm === null ? 800 : typeof confirm === "string" ? 5000 : 1500 }).then(
                () => true,
                () => false,
            )
            if (typeof confirm === "string") assert.ok(opened, `confirmação Glass esperada em "${name}"`)
            if (confirm === null) assert.ok(!opened, `"${name}" não deveria abrir confirmação`)
            if (opened) {
                await box.getByRole("button", { name: label, exact: true }).click()
                await box.waitFor({ state: "hidden" })
            }
            assert.deepEqual(native, [], "caixa nativa aberta pelo fluxo de battlemaps")
        },
        shot = (name) => master.screenshot({ path: `${out}/${name}.jpg`, quality: 83, animations: "disabled" })
    await master.goto(route.split("?")[0])
    await click("Mapas")
    await click("Gerar mapa com IA")
    await master.getByLabel("Nome", { exact: true }).last().fill("Cripta")
    await master.getByPlaceholder(/Descreva as salas/).fill("Três câmaras, salão, duas entradas e passagem secreta")
    await step("Solicitar planta")
    await step("Aprovar planta")
    await step("Gerar arte")
    await step("Conferir com IA")
    await master.getByText("Localizar").waitFor()
    const fit = () => master.getByRole("button", { name: "Ajustar à tela" }).last().click()
    await master
        .locator('canvas[aria-label="Mapa"][aria-busy="false"]')
        .last()
        .waitFor()
    await fit()
    await click("Só imagem")
    await shot("original")
    await click("Ver sobreposição")
    await shot("revisao")
    await click("Localizar")
    await shot("desvio")
    await fit()
    const canvas = master.locator("canvas:visible").last(),
        box = await canvas.boundingBox(),
        cell = 0.91 * Math.min(box.width / 40, box.height / 30)
    const point = (x, y) => canvas.click({ position: { x: box.width / 2 + (x - 20) * cell, y: box.height / 2 + (y - 15) * cell } })
    await click("Testar passagem")
    await point(17, 5)
    await point(23, 5)
    await master.getByText(/Passagem bloqueada/).waitFor()
    await shot("bloqueio")
    await click("Abrir porta 1")
    await point(23, 5)
    await master.getByText(/Passagem bloqueada/).waitFor({ state: "hidden" })
    await shot("passagem")
    await click("Encerrar teste")
    await step("Aceitar sugestão", { optional: "Substituir parede" })
    await shot("correcao")
    while (await master.getByText("Manter e marcar revisada").count()) await click("Manter e marcar revisada")
    await step("Guardar ajustes", null)
    await step("Aprovar revisão")
    await step("Salvar mapa")
    await step("Aplicar à cena", null)
    await step("Aplicar como preparação privada", "Aplicar à cena")
    await master.getByText(/Preparação vinculada/).waitFor()
    await master
        .locator('canvas[aria-label="Mapa"][aria-busy="false"]')
        .last()
        .waitFor()
    await fit()
    await shot("aplicacao")
    const rows = (await (await master.request.get(base + "/battlemaps")).json()).data
    assert.equal(rows.length, 1)
    assert.equal((await player.request.get(base + "/battlemaps/" + rows[0]._id)).status(), 403)
    assert.equal((await (await player.request.get(base + "/table")).json()).data.activeScene.name, "Entrada")
    const draft = (await (await master.request.get(base + "/battlemaps/" + rows[0]._id)).json()).data
    assert.equal((await player.request.get(`${base}/battlemaps/${draft.id}/versions/${draft.revision}/image`)).status(), 403)
    const read = async (path, page = master) => (await (await page.request.get(base + path)).json()).data
    const path = `/scenes/${draft.scene}`
    const { graph, stamp } = await read(path + "/barriers")
    const north = graph.doors.find((o) => !o.secret && !o.locked)
    assert.ok(Math.abs((north.end - north.start) * 68 - 57) < 0.01)
    const enabled = await command(
        path + "/barriers/commands",
        { action: "replace", stamp, graph: { ...graph, enabled: true } },
        draft.sceneRevision,
    )
    const placed = await command(
        path + "/tokens/commands",
        { action: "create", origin: { kind: "character", name: "Lia", characterId: character }, position: { x: 1295, y: 350 }, free: true },
        enabled.sceneRevision,
    )
    await command(path + "/activate", {}, placed.sceneRevision, 1)
    assert.equal((await (await player.request.get(base + "/table")).json()).data.activeScene.name, "Cripta")
    const board = () => read("/table/tokens", player)
    const published = await board()
    assert.equal(published.barriers.doors.length, 2)
    assert.ok(!JSON.stringify(published).includes(graph.doors.find((o) => o.secret).id))
    assert.equal(published.items[0].canMove, true)
    await player.goto(route)
    await player.getByLabel("Selecionar", { exact: true }).waitFor()
    await player.getByText("Reconectando à mesa…", { exact: true }).waitFor({ state: "hidden" })
    await player.waitForTimeout(900)
    const b = await player.locator('canvas[aria-label="Mapa"]').boundingBox(),
        z = 0.91 * Math.min(b.width / 2800, b.height / 2100)
    const coords = (x) => [b.x + b.width / 2 + (x - 1400) * z, b.y + b.height / 2 - 700 * z]
    const drag = async (name, from) => {
        await player.keyboard.down("Shift")
        await player.mouse.move(...coords(from))
        await player.mouse.down()
        await player.mouse.move(...coords(1575), { steps: 18 })
        await player.waitForTimeout(400)
        await player.screenshot({ path: `${out}/${name}.jpg` })
        await player.mouse.up()
        await player.keyboard.up("Shift")
        await player.waitForTimeout(750)
        return (await board()).items[0].position
    }
    const blocked = await drag("jogador-fechada", 1295)
    assert.ok(blocked.x > 1295 && blocked.x <= 1365)
    await player.mouse.click(...coords(1400))
    await player.waitForTimeout(650)
    assert.ok((await board()).barriers.doors.some((o) => o.open))
    const crossed = await drag("jogador-aberta", blocked.x)
    console.log({ blocked, crossed })
    assert.ok(crossed.x > 1450)
    const manual = {
        vertices: [120, 900].map((y) => ({ id: crypto.randomUUID(), x: 1480, y, revision: 0 })),
        walls: [],
        doors: [],
        enabled: false,
    }
    manual.walls.push({ id: crypto.randomUUID(), revision: 0, a: manual.vertices[0].id, b: manual.vertices[1].id })
    manual.doors.push({
        id: crypto.randomUUID(),
        wall: manual.walls[0].id,
        revision: 0,
        start: 0.3,
        end: 0.5,
        secret: true,
        open: false,
        locked: true,
    })
    await command(`/scenes/${scene}/barriers/commands`, { action: "replace", stamp: "", graph: manual }, 1)
    const upload = await command("/battlemaps", { mapId: map.id, versionId: map.versionId, sceneId: scene }, 0)
    await command("/battlemaps/" + upload.id + "/detect", {}, upload.revision)
    await master.reload()
    await click("Mapas")
    await click("Gerar mapa com IA")
    // O card de retomada mostra o nome separado do estado e da data.
    await master.getByRole("button", { name: /^Fortaleza/ }).first().click()
    await master.getByText("Localizar").waitFor()
    await master
        .locator('canvas[aria-label="Mapa"][aria-busy="false"]')
        .last()
        .waitFor()
    await shot("upload")
    await step("Aceitar sugestão", { optional: "Substituir parede" })
    while (await master.getByText("Manter e marcar revisada").count()) await click("Manter e marcar revisada")
    await step("Guardar ajustes", null)
    await step("Aprovar revisão")
    await step("Salvar mapa")
    await step("Aplicar à cena", null)
    await click("Entrada")
    await step("Aplicar como preparação privada", "Aplicar à cena")
    await master.getByText(/Preparação vinculada à revisão 3/).waitFor()
    const applied = await read(`/scenes/${scene}/barriers`)
    assert.equal(applied.graph.walls.length, 2)
    assert.ok(applied.graph.walls.some((o) => o.id === manual.walls[0].id))
    assert.deepEqual(applied.graph.doors, upload.original.doors)
    assert.deepEqual((await read(`/battlemaps/${upload.id}`)).grid, upload.grid)
    await fit()
    await shot("upload-aplicado")
    assert.deepEqual(native, [], "caixa nativa aberta pelo fluxo de battlemaps")
}
