import { normal, type Light, type Sight } from "./schema"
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
/** Alcances comuns de D&D. Só definem até onde a criatura vê; compartilhamento e autorização não mudam. */
export function sightPresets(unit: "m" | "ft"): Record<string, Pick<Sight, "range" | "dark">> {
    const near = unit === "m" ? 18 : 60,
        far = near * 2
    return {
        Normal: { range: normal.range, dark: 0 },
        "Visão no escuro": { range: normal.range, dark: near },
        "Visão no escuro ampliada": { range: Math.max(normal.range, far), dark: far },
    }
}
