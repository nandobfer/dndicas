import type { Light } from "./schema"
export function presets(unit: "m" | "ft") {
    const beam = (bright: number, dim: number, angle = 360): Light => ({
        enabled: true,
        bright: bright * (unit === "m" ? 0.3 : 1),
        dim: dim * (unit === "m" ? 0.3 : 1),
        angle,
        direction: 0,
        intensity: 1,
        color: "#ffbb66",
    })
    return {
        Tocha: beam(20, 20),
        Vela: beam(5, 5),
        Lanterna: beam(30, 30),
        "Lanterna direcionada": beam(60, 60, 60),
        "Luz personalizada": { ...beam(10, 10), color: "#ffffff" },
    }
}
