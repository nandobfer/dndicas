import type DiceBox from "@3d-dice/dice-box-threejs"

interface DiceBoxNotationVectors {
    vectors: unknown[]
    result?: (number | string)[]
}

interface VectorLike {
    x?: number
    y?: number
    z?: number
    set?: (x: number, y: number, z: number) => void
    copy?: (value: VectorLike) => void
}

interface Quaternion {
    set(x: number, y: number, z: number, w: number): void
}

export interface DiceBoxDie {
    geometry?: {
        groups: { start: number; materialIndex: number }[]
        getAttribute(name: string): { array: ArrayLike<number> }
    }
    shape?: string
    scale?: { setScalar(value: number): void }
    quaternion?: Quaternion
    body?: {
        boundingRadius?: number
        quaternion?: Quaternion
        type?: number
        position?: VectorLike
        velocity?: VectorLike
        angularVelocity?: VectorLike
        sleepState?: number
    }
    getLastValue?: () => { value?: number | string }
    position?: VectorLike
}

interface StaticDiceBox extends DiceBox {
    display?: {
        containerWidth?: number
        containerHeight?: number
        scale?: number
    }
    diceList?: DiceBoxDie[]
    iteration?: number
    rolling?: boolean
    running?: boolean | number
    steps?: number
    animstate?: string
    notationVectors?: DiceBoxNotationVectors | null
    startClickThrow?: (notation: string) => DiceBoxNotationVectors | null
    spawnDice?: (vector: unknown, die?: DiceBoxDie) => void
    swapDiceFace?: (die: DiceBoxDie, value: number) => void
    renderer?: {
        render?: (scene: unknown, camera: unknown) => void
    }
    scene?: unknown
    camera?: unknown
}

function hasStaticDiceBoxInternals(box: StaticDiceBox) {
    return (
        typeof box.startClickThrow === "function"
        && typeof box.spawnDice === "function"
        && typeof box.swapDiceFace === "function"
        && typeof box.renderer?.render === "function"
    )
}

function setVector(vector: VectorLike | undefined, x: number, y: number, z: number) {
    if (!vector) return

    if (typeof vector.set === "function") {
        vector.set(x, y, z)
        return
    }

    vector.x = x
    vector.y = y
    vector.z = z
}

function copyVector(target: VectorLike | undefined, source: VectorLike | undefined) {
    if (!target || !source) return

    if (typeof target.copy === "function") {
        target.copy(source)
        return
    }

    target.x = source.x
    target.y = source.y
    target.z = source.z
}

// Alinha a normal da face ao eixo da mesa usando o quaternion entre dois vetores
// unitários. O d4 é lido pela base, e d10/d100 têm um material de borda a menos.
export function orientFace(die: DiceBoxDie, expected: number, percentile = false) {
    const geometry = die.geometry
    if (!geometry || !die.quaternion) return false
    const faceIndex = die.shape === "d10" ? (percentile ? expected / 10 : expected) : expected + 1
    const face = geometry.groups.find(group => group.materialIndex === faceIndex)
    if (!face) return false
    const normals = geometry.getAttribute("normal").array
    const i = face.start * 3
    const sign = die.shape === "d4" ? -1 : 1
    const x = sign * normals[i + 1]
    const y = -sign * normals[i]
    const w = 1 + sign * normals[i + 2]
    const length = Math.hypot(x, y, w)
    for (const q of [die.quaternion, die.body?.quaternion]) {
        if (length < 1e-6) q?.set(1, 0, 0, 0)
        else q?.set(x / length, y / length, 0, w / length)
    }
    return true
}

function arrangeStaticDice(staticBox: StaticDiceBox) {
    const diceList = staticBox.diceList ?? []
    if (diceList.length === 0) return

    const display = staticBox.display ?? {}
    const scale = Number(display.scale) || 24
    const containerWidth = Number(display.containerWidth) || scale * 12
    const height = Number(display.containerHeight) || scale * 7
    const columnCount = Math.min(diceList.length, Math.ceil(Math.sqrt(diceList.length * containerWidth / height)))
    const rowCount = Math.ceil(diceList.length / columnCount)
    // A câmera enxerga de -largura a +largura. Reserve as bordas e a faixa dos chips.
    const gap = Math.min(164, 1.8 * containerWidth / columnCount, 1.55 * height / rowCount)
    const z = scale * 0.55

    diceList.forEach((die, index) => {
        const row = Math.floor(index / columnCount)
        const column = index % columnCount
        const itemsInRow = row === rowCount - 1 ? diceList.length - (row * columnCount) : columnCount
        const xStart = -((itemsInRow - 1) * gap) / 2
        const yStart = ((rowCount - 1) * gap) / 2
        const x = xStart + (column * gap)
        const y = yStart - (row * gap)

        die.scale?.setScalar(Math.min(1, gap / 150))
        setVector(die.position, x, y, z)
        copyVector(die.body?.position, die.position)
        setVector(die.body?.velocity, 0, 0, 0)
        setVector(die.body?.angularVelocity, 0, 0, 0)

        if (die.body) {
            die.body.type = 4
            die.body.sleepState = 2
        }
    })
}

export function renderStaticDiceBoxStandby(box: DiceBox, notation: string) {
    const staticBox = box as StaticDiceBox
    if (!notation || !hasStaticDiceBoxInternals(staticBox)) {
        return false
    }

    const notationVectors = staticBox.startClickThrow?.(notation)
    if (!notationVectors || !Array.isArray(notationVectors.vectors)) {
        return false
    }

    staticBox.notationVectors = notationVectors
    staticBox.clearDice?.()

    for (const vector of notationVectors.vectors) {
        staticBox.spawnDice?.(vector)
    }

    if (Array.isArray(notationVectors.result)) {
        for (let index = 0; index < notationVectors.result.length; index += 1) {
            const die = staticBox.diceList?.[index]
            const expectedValue = Number(notationVectors.result[index])
            const currentValue = Number(die?.getLastValue?.().value)

            if (die && Number.isFinite(expectedValue) && !orientFace(die, expectedValue, expectedValue === 100) && currentValue !== expectedValue) {
                staticBox.swapDiceFace?.(die, expectedValue)
            }
        }
    }

    staticBox.rolling = false
    staticBox.running = false
    staticBox.animstate = "afterthrow"
    staticBox.steps = 0
    staticBox.iteration = 0
    arrangeStaticDice(staticBox)
    staticBox.renderer?.render?.(staticBox.scene, staticBox.camera)

    return true
}
