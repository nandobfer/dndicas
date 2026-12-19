export function luminance(color: string) {
    const [r, g, b] = [1, 3, 5].map((i) => {
        const v = parseInt(color.slice(i, i + 2), 16) / 255
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function resolveDiceAppearance(background: string) {
    const foreground = luminance(background) > 0.179 ? "#000000" : "#ffffff"
    return {
        background,
        foreground,
        edge: background,
        outline: foreground,
        name: `mesa-1-${background}-${foreground}`,
        texture: "none",
        material: "glass",
    }
}

export interface FaceMaterial {
    dispose(): void
    color?: { set(value: number): void }
    map?: { colorSpace: string; needsUpdate: boolean }
    bumpScale?: number
    roughness?: number
    needsUpdate?: boolean
    onBeforeCompile?: (shader: { fragmentShader: string }) => void
}

// Luz difusa neutra no espaço da câmera. A face superior conserva a cor da
// textura; o brilho suave nas arestas mantém o volume mesmo no preto puro.
export function matte(materials: FaceMaterial[] = []) {
    for (const m of materials) {
        m.color?.set(0xffffff)
        if (m.map && m.map.colorSpace !== "srgb") {
            m.map.colorSpace = "srgb"
            m.map.needsUpdate = true
        }
        m.roughness = 1
        // onSpawned pode chegar depois do primeiro render de ensureAnimating.
        m.needsUpdate = true
        m.bumpScale = 0.05
        m.onBeforeCompile = (shader) => {
            shader.fragmentShader = shader.fragmentShader.replace(
                "#include <opaque_fragment>",
                `
                float key = clamp(dot(normal, normalize(vec3(-0.42,0.48,0.82))),0.,1.);
                float light = mix(0.28 + key * 0.86, 1.0, smoothstep(0.88,0.99,normal.z));
                outgoingLight = diffuseColor.rgb * light + vec3(0.028 * pow(1.0-abs(normal.z),2.) + 0.008 * key);
                #include <opaque_fragment>`,
            )
        }
    }
}
