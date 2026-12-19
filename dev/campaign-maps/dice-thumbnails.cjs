// Gera máscaras diretamente dos modelos usados na mesa, sem servidor de assets.
const { chromium } = require("playwright"),
    fs = require("node:fs"),
    { build } = require("esbuild")
async function generate() {
    const bundle = await build({
        stdin: {
            resolveDir: process.cwd(),
            contents: `
 import Box from '@lambersond/3d-dice-engine'
 import {pose} from './src/features/dice-roller/visual/preview-animation'
 import {resolveDiceAppearance} from './src/features/dice-roller/visual/dice-appearance'
 window.engine={Box,pose,resolveDiceAppearance}`,
        },
        bundle: true,
        write: false,
    })
    const browser = await chromium.launch()
    try {
        const page = await browser.newPage()
        page.on("console", (m) => {
            if (m.type() === "error") console.error(m.text())
        })
        await page.setContent('<div id="stage" style="width:256px;height:256px"></div>')
        await page.addScriptTag({ content: bundle.outputFiles[0].text })
        const images = await page.evaluate(async () => {
            const { Box, pose, resolveDiceAppearance } = window.engine
            const box = new Box("#stage", { sounds: false, shadows: false, theme_customColorset: resolveDiceAppearance("#ffffff") })
            await box.initialize()
            box.setDimensions({ x: 256, y: 256 })
            const canvas = document.createElement("canvas")
            canvas.width = canvas.height = 256
            const ctx = canvas.getContext("2d", { willReadFrequently: true })
            const images = {}
            for (const type of ["d4", "d6", "d8", "d10", "d12", "d20", "d100"]) {
                function render(ink) {
                    const theme = resolveDiceAppearance("#ffffff")
                    box.DiceFactory.applyColorSet({ ...theme, foreground: ink, outline: ink, texture: { name: "none", material: "glass" } })
                    const mesh = box.DiceFactory.create(type)
                    pose(mesh, type)
                    mesh.scale.setScalar(248 / mesh.geometry.boundingSphere.radius)
                    box.scene.add(mesh)
                    box.renderer.render(box.scene, box.camera)
                    ctx.clearRect(0, 0, 256, 256)
                    ctx.drawImage(box.renderer.domElement, 0, 0)
                    box.scene.remove(mesh)
                    mesh.material.forEach((m) => m.dispose())
                    return ctx.getImageData(0, 0, 256, 256).data
                }
                const white = render("#ffffff"),
                    black = render("#000000")
                for (const layer of ["body", "shade", "ink"]) {
                    const data = ctx.createImageData(256, 256)
                    for (let i = 0; i < white.length; i += 4) {
                        const alpha = white[i + 3],
                            light = white[i] / 255
                        data.data[i + 3] =
                            layer === "body"
                                ? alpha
                                : layer === "shade"
                                  ? alpha * (1 - light)
                                  : alpha * (1 - black[i] / Math.max(1, white[i]))
                    }
                    ctx.putImageData(data, 0, 0)
                    images[type + "-" + layer] = canvas.toDataURL().split(",")[1]
                }
            }
            return images
        })
        fs.mkdirSync("public/dice/engine", { recursive: true })
        for (const [name, data] of Object.entries(images)) fs.writeFileSync(`public/dice/engine/${name}.png`, Buffer.from(data, "base64"))
    } finally {
        await browser.close()
    }
}
generate().catch((e) => {
    console.error(e)
    process.exitCode = 1
})
