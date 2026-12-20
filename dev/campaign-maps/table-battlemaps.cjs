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
    "@/features/ai/server/battlemaps": `const model={provider:'openai',model:'simulado',instructions:'teste'};export const loadBattlemap=async()=>({settings:{plan:model,vision:model,campaign:10,user:10}})`,
    "@/lib/ai/stream": `export async function generateAiText({dispatch,messages}){await dispatch();return {text:JSON.stringify(messages?{grid:false,walls:[{a:[510,0],b:[510,133],doors:[],uncertain:true}]}:${JSON.stringify(plan)})}}`,
    "@/features/ai/server/image-generator": `export async function generateAndStoreDndImage({privateGeneration:j,referenceImages:r}){await j.dispatch();return {key:await j.save({buffer:r[0].data})}}`,
}
exports.run = async ({ pages: [master, player], route, base, out, command, map }) => {
    master.setDefaultTimeout(30000)
    master.on("dialog", (d) => d.accept())
    const click = (name) => master.getByText(name, { exact: true }).first().click(),
        shot = (name) => master.screenshot({ path: `${out}/${name}.jpg`, quality: 83, animations: "disabled" })
    await master.goto(route.split("?")[0])
    await click("Mapas")
    await click("Gerar mapa com IA")
    await master.getByLabel("Nome", { exact: true }).last().fill("Cripta")
    await master.getByPlaceholder(/Descreva as salas/).fill("Três câmaras, salão, duas entradas e passagem secreta")
    await click("Criar preparação")
    await click("Gerar planta")
    await click("Aprovar planta")
    await click("Gerar imagem")
    await click("Conferir arte")
    await master.getByText("Localizar").waitFor()
    const fit = () => master.getByRole("button", { name: "Ajustar à tela" }).last().click()
    await master
        .getByText(/Roda: zoom/)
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
    await click("Aceitar sugestão")
    await click("Desfazer")
    while (await master.getByText("Manter e marcar revisada").count()) await click("Manter e marcar revisada")
    await click("Guardar ajustes")
    await click("Aprovar revisão")
    await click("Salvar mapa")
    await click("Aplicar à cena")
    await click("Confirmar aplicação privada")
    await master.getByText(/Preparação vinculada/).waitFor()
    await master
        .getByText(/Roda: zoom/)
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
    await command("/scenes/" + draft.scene + "/activate", {}, draft.sceneRevision, 1)
    assert.equal((await (await player.request.get(base + "/table")).json()).data.activeScene.name, "Cripta")
    const upload = await command("/battlemaps", { mapId: map.id, versionId: map.versionId }, 0)
    await command("/battlemaps/" + upload.id + "/detect", {}, upload.revision)
    await master.reload()
    await click("Mapas")
    await click("Gerar mapa com IA")
    await master
        .getByText(/Fortaleza ·/)
        .first()
        .click()
    await master.getByText("Localizar").waitFor()
    await master
        .getByText(/Roda: zoom/)
        .last()
        .waitFor()
    await shot("upload")
}
