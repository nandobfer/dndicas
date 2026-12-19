import { orientFace, type DiceBoxDie } from "../dice-box-static-standby"
import type { DiceType } from "../types"
import { matte, type FaceMaterial } from "./dice-appearance"

export interface Model extends DiceBoxDie {
    material: FaceMaterial[]
    rotateOnWorldAxis(axis: { x: number; y: number; z: number }, angle: number): void
    geometry: NonNullable<DiceBoxDie["geometry"]> & { computeBoundingSphere(): void; boundingSphere: { radius: number } }
}

export function pose(mesh: Model, type: DiceType) {
    matte(mesh.material)
    mesh.geometry.computeBoundingSphere()
    if (!orientFace(mesh, Number(type.slice(1)), type === "d100")) throw Error("Face indisponível")
    const yaw = { d4: 90, d6: 180, d8: 106, d10: 90, d12: 125, d20: 98, d100: 90 }
    mesh.rotateOnWorldAxis({ x: 0, y: 0, z: 1 }, (yaw[type] * Math.PI) / 180)
    mesh.rotateOnWorldAxis({ x: 1, y: 0, z: 0 }, type === "d6" ? 0.45 : 0.14)
    mesh.rotateOnWorldAxis({ x: 0, y: 1, z: 0 }, type === "d6" ? -0.44 : -0.1)
}

export type Transform = { x: number; y: number; size: number; angle: number }
export function interpolate(a: Transform, b: Transform, t: number) {
    const mix = (x: number, y: number) => y + (x - y) * (1 - t) ** 3
    return { x: mix(a.x, b.x), y: mix(a.y, b.y), size: mix(a.size, b.size), angle: mix(a.angle, b.angle) }
}
