import type DiceBox from "@3d-dice/dice-box-threejs"
import type { DiceBoxConstructor } from "../dice-box-loader"
import { DICE_BOX_CONFIG } from "./config"
import { expandVisualResult, physicalDice, physicalNotation } from "../dice-box-notation"
import { orientFace, type DiceBoxDie } from "../dice-box-static-standby"
import { placeSettled } from "./placement"
import { matte, resolveDiceAppearance } from "./dice-appearance"
import type { DiceRollResponse } from "../types"

export const engines = { original: "Dice Box", lambersond: "Lambersond", iagows: "Iagows" }
export type Engine = keyof typeof engines

interface Mesh extends DiceBoxDie {
    getFaceValue(): { value: number | string }
    geometry?: DiceBoxDie["geometry"] & { dispose(): void }
    material?: { dispose(): void }[]
}

// API comum aos forks. Apenas aqui dependemos das estruturas internas das versões fixadas.
export interface Runtime extends DiceBox {
    diceList?: Mesh[]
    resizeWorld?: () => void
    renderer?: { render(scene: unknown, camera: unknown): void; dispose(): void; forceContextLoss(): void }
    scene?: unknown
    camera?: unknown
    sounds?: boolean
    container?: HTMLElement
    ensureSoundsLoaded?(): void
    sceneManager?: { render(): void }
    desk?: { geometry: { dispose(): void }; material: { dispose(): void } }
    light?: { shadow?: { dispose(): void } }
    world?: { contactmaterials: object[]; removeContactMaterial(material: object): void }
    DiceFactory?: { geometries?: Record<string, object>; colordata?: object; applyColorSet?(colors: object): void }
    setDimensions?(size: { x: number; y: number }): void
    updateConfig?(options: object): Promise<void>
    add?(notation: string, options?: object): Promise<unknown>
    roll(notation: string, options?: object): Promise<unknown>
    detachFromGroups?(dice: Mesh[]): void
    removeDie?(die: Mesh): void
    remove?(ids: number[]): Promise<unknown>
    destroy?(): void
    dispose?(): void
    enableShadows?(): void
    disableShadows?(): void
}

export async function createBox(engine: Engine, container: HTMLElement, sounds: boolean): Promise<Runtime> {
    const module = engine === "original" ? await import("@3d-dice/dice-box-threejs")
        : engine === "iagows" ? await import("@iagows/3d-dice-ts") : await import("@lambersond/3d-dice-engine")
    const Constructor = module.default as unknown as DiceBoxConstructor
    // Iagows valida uma lista fechada e rejeita opções de interação do Lambersond.
    const { assetPath, volume, shadows, sound_dieMaterial, gravity_multiplier, light_intensity, baseScale, strength,
        theme_surface, theme_material, theme_customColorset, theme_texture } = DICE_BOX_CONFIG
    const config = engine === "iagows" ? {
        assetPath, sounds, volume, shadows, sound_dieMaterial, gravity_multiplier, light_intensity, baseScale, strength,
        theme: { surface: theme_surface, material: theme_material, texture: theme_texture, customColorset: theme_customColorset },
    } : { ...DICE_BOX_CONFIG, sounds, light_intensity: engine === "original" ? 0.85 : light_intensity }
    const box: Runtime = new Constructor(`#${container.id}`, config)
    // O original registra um listener anônimo sem cleanup. Usamos ResizeObserver para os três.
    box.resizeWorld = () => {}
    try {
        await box.initialize()
        box.ensureSoundsLoaded?.()
        return box
    } catch (error) {
        disposeBox(box)
        throw error
    }
}

export function disposeBox(box: Runtime) {
    try {
        if (box.destroy) box.destroy()
        else if (box.dispose && box.renderer) box.dispose()
        else box.renderer?.dispose?.()
    } finally {
        box.renderer?.forceContextLoss?.()
    }
}

// A fábrica compartilha texturas e geometrias base. Os materiais são novos por
// dado e a geometria de uma face forçada é um clone, sem dono após a retirada.
function releaseMeshes(box: Runtime, dice: Mesh[]) {
    const shared = new Set(Object.values(box.DiceFactory?.geometries ?? {}))
    for (const die of dice) {
        if (die.geometry && !shared.has(die.geometry)) die.geometry.dispose()
        die.material?.forEach(material => material.dispose())
    }
}

export function adapter(engine: Engine, box: Runtime, table = false) {
    const groups = new Map<string, Mesh[]>()
    const settled = new Set<Mesh>()
    const baseColors = box.DiceFactory?.colordata
    let spawning = Promise.resolve()
    let preparing = 0
    let world: { x: number; y: number } | undefined
    let bounds = ""
    let scale = 1
    let shaded = true
    function draw() {
        box.renderer?.render(box.scene, box.camera)
        box.sceneManager?.render()
    }
    function resize(width: number, height: number) {
        if (!width || !height || !box.setDimensions) return
        width /= scale
        height /= scale
        // Uma mudança de proporção durante a física não pode mover as paredes
        // para dentro da trajetória pré-calculada. Reencaixe os corpos no repouso.
        if (!world || !groups.size || !box.diceList?.length) world = { x: width, y: height }
        else if (settled.size === box.diceList.length && (world.x !== width || world.y !== height)) {
            const previous = world
            world = { x: width, y: height }
            const resting = [...settled]
            settled.clear()
            for (const die of resting) {
                const position = die.body?.position
                if (position?.x !== undefined && position.y !== undefined) {
                    position.x *= width / previous.x
                    position.y *= height / previous.y
                    die.position?.copy?.(position)
                    placeSettled(die, settled, world, table ? 0.24 : 0)
                }
                settled.add(die)
            }
        }
        const next = `${width}:${height}:${world.x}:${world.y}`
        if (next === bounds) return
        bounds = next
        if (engine === "lambersond") {
            box.desk?.geometry.dispose()
            box.desk?.material.dispose()
            box.light?.shadow?.dispose()
            const physics = box.world
            if (physics) for (const material of [...physics.contactmaterials]) physics.removeContactMaterial(material)
        }
        box.setDimensions(world)
        // O motor monta uma câmera nova a cada resize. Preserve a área projetada
        // no chão, reduzindo a paralaxe que ocultava a face no extremo da tela.
        if (table && engine === "lambersond") {
            const camera = box.camera as { position: { z: number }; far: number; fov: number; updateProjectionMatrix(): void } | undefined
            if (camera?.fov) {
                const factor = Math.tan(camera.fov * Math.PI / 360) / Math.tan(2 * Math.PI / 180)
                camera.fov = 4
                camera.position.z *= factor
                camera.far *= factor
                camera.updateProjectionMatrix()
            }
        }
        draw()
    }
    function fitResting() {
        if (box.container && settled.size === box.diceList?.length) resize(box.container.clientWidth, box.container.clientHeight)
    }
    function remove(id: string) {
        const dice = groups.get(id)
        if (!dice) return
        groups.delete(id)
        for (const die of dice) settled.delete(die)
        if (box.removeDie) {
            box.detachFromGroups?.(dice)
            for (const die of dice) box.removeDie(die)
            releaseMeshes(box, dice)
            draw()
            fitResting()
        } else if (dice.length) {
            const ids = dice.map(die => box.diceList?.indexOf(die) ?? -1).filter(i => i >= 0)
            if (ids.length) void box.remove?.(ids).catch(() => {})
        }
    }
    function clear() {
        groups.clear()
        settled.clear()
        if (engine === "lambersond") releaseMeshes(box, box.diceList ?? [])
        box.clearDice?.()
        if (baseColors) box.DiceFactory?.applyColorSet?.(baseColors)
        fitResting()
    }
    /** `appeared`: os dados deste resultado entraram no palco. */
    function roll(result: DiceRollResponse, color?: string, appeared?: () => void) {
        const expanded = expandVisualResult(result)
        const notation = physicalNotation(expanded, true)
        if (!notation) return Promise.reject(new Error("Rolagem sem faces oficiais."))
        const id = result.rollId
        const dice: Mesh[] = []
        groups.set(id, dice)
        const custom = { background: color, edge: color, outline: "#101018", foreground: "#ffffff" }
        const theme = color ? {
            theme_customColorset: table ? resolveDiceAppearance(color) : { ...custom, name: `cor-${color}`, texture: "none", material: "glass" },
        } : undefined
        const count = expanded.length
        // Ajustar o mundo inteiro antes da simulação mantém as colisões na escala visual.
        if (table && groups.size === 1 && box.container) {
            const { clientWidth: w, clientHeight: h } = box.container
            const perDie = Math.sqrt(w * h / physicalDice(expanded).length)
            scale = Math.max(0.44, Math.min(1.55, Math.min(w, h) / 170, perDie / 110))
            resize(w, h)
        }
        // Serializa apenas a aplicação de material e criação dos meshes. A física segue concorrente.
        const start = spawning.then(async () => {
            if (groups.get(id) !== dice) return
            if (engine === "original" && theme) await box.updateConfig?.(theme)
            if (engine === "lambersond" && !theme && baseColors) box.DiceFactory?.applyColorSet?.(baseColors)
            if (groups.get(id) !== dice) return
            let spawned!: () => void
            const ready = new Promise<void>(resolve => { spawned = resolve })
            const concurrent = engine === "lambersond" && !!box.detachFromGroups
            // A criação é serial, mas grupos anteriores podem sair enquanto o tema carrega.
            // Compare por identidade: um lote parcial não ocupa as últimas `count` posições.
            const existing = concurrent ? new Set(box.diceList) : null
            const capture = () => {
                if (!dice.length && box.diceList) {
                    const created = existing ? box.diceList.filter(die => !existing.has(die)) : box.diceList.slice(-count)
                    dice.push(...created)
                    if (table) for (const mesh of created) matte(mesh.material)
                }
                if (groups.get(id) !== dice && box.removeDie) {
                    box.detachFromGroups?.(dice)
                    for (const die of dice) box.removeDie(die)
                    releaseMeshes(box, dice)
                    draw()
                } else if (groups.get(id) === dice) appeared?.()
                spawned()
            }
            const options = concurrent ? { theme, removal: { style: "none" }, onSpawned: capture }
                : engine === "iagows" && color ? { colors: Array(count).fill(custom) } : undefined
            const method = engine !== "lambersond" && box.diceList?.length && box.add ? box.add : box.roll
            let done: Promise<unknown>
            try {
                done = options ? method.call(box, notation, options) : method.call(box, notation)
                if (concurrent) await Promise.race([ready, done])
            } catch (error) {
                // Registre os corpos criados antes de onSpawned para a retirada por failLaunch.
                if (concurrent && !dice.length) capture()
                throw error
            }
            if (engine !== "lambersond") {
                await Promise.race([new Promise<void>(resolve => requestAnimationFrame(() => resolve())), done])
                capture()
            }
            return { done }
        })
        preparing++
        const prepared = () => { preparing-- }
        spawning = start.then(prepared, prepared)
        return start.then(async entry => {
            await entry?.done
            if (groups.get(id) !== dice) return []
            if (engine === "lambersond" && box.detachFromGroups) {
                // Levar outros corpos ao repouso ou redimensionar o mundo pode mudar
                // a trajetória após a pré-simulação. Corrija só o mesh divergente.
                const expected = physicalDice(expanded)
                if (dice.length !== expected.length) throw new Error("Quantidade de dados divergente.")
                let changed = false
                for (const [i, die] of dice.entries()) {
                    const { value, type } = expected[i]
                    if (Number(die.getFaceValue().value) !== value) {
                        if (!orientFace(die, value, type === "d100") || Number(die.getFaceValue().value) !== value) {
                            throw new Error("Face visual divergente.")
                        }
                        changed = true
                    }
                    if (world && placeSettled(die, settled, world, table ? 0.24 : 0)) changed = true
                    settled.add(die)
                }
                fitResting()
                if (changed) draw()
            }
            return dice.map(die => Number(die.getFaceValue().value))
        })
    }
    /** As sombras custam uma passada a mais por quadro. O motor volta ao pool sempre com elas. */
    function shadows(on: boolean) {
        if (on === shaded) return
        if (on) box.enableShadows?.()
        else box.disableShadows?.()
        shaded = on
    }
    return { roll, clear, remove, resize, shadows, isPreparing: () => preparing > 0 }
}
