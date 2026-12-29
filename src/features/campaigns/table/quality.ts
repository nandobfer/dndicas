import { useSyncExternalStore } from "react"

export const qualities = ["auto", "high", "medium", "low"] as const
export type Quality = (typeof qualities)[number]
export const qualityLabels: Record<Quality, string> = { auto: "Automática", high: "Alta", medium: "Média", low: "Baixa" }

/**
 * O que cada nível muda: só o desenho na tela. Câmera, acerto, encaixe e comandos usam pixels de CSS e ignoram o nível;
 * a máscara de visão também não é tocada.
 */
export type Effects = {
    /** Teto de pixels internos por pixel de CSS. Sem valor, usa a densidade da tela. */
    density?: number
    blur: boolean
    /** Rolagem com animação 3D. Sem ela, o resultado aparece na hora, como em "reduzir movimento". */
    dice: boolean
    /** Mapa em vídeo. Sem ele, vale a imagem estática. */
    video: boolean
}
export type QualityLevel = Exclude<Quality, "auto">
const levels: Record<QualityLevel, Effects> = {
    high: { blur: true, dice: true, video: true },
    medium: { density: 1.5, blur: false, dice: true, video: true },
    low: { density: 1, blur: false, dice: false, video: false },
}
/** Nível a que os efeitos correspondem, já com a falta de memória. */
export const levelOf = ({ density }: Effects): QualityLevel => (density === undefined ? "high" : density > levels.low.density! ? "medium" : "low")
type Device = { coarse: boolean; memory?: number; cores?: number }
/** Automática: aparelho de toque modesto fica na Média; os demais, na Alta. A Baixa só vale quando escolhida. */
export const effectsOf = (quality: Quality, { coarse, memory = 8, cores = 8 }: Device): Effects =>
    levels[quality === "auto" ? (coarse && (memory <= 4 || cores <= 4) ? "medium" : "high") : quality]

/** Teto de cada nível de falta de memória (DND-200). A preferência salva não muda, e a volta é automática. */
const relief: Effects[] = [levels.high, levels.medium, levels.low]
export const limitEffects = (effects: Effects, level: number): Effects => {
    const cap = relief[level] ?? levels.low,
        density = Math.min(effects.density ?? Infinity, cap.density ?? Infinity)
    return {
        ...(density < Infinity ? { density } : {}),
        blur: effects.blur && cap.blur,
        dice: effects.dice && cap.dice,
        video: effects.video && cap.video,
    }
}

const KEY = "dndicas:campaign-table-quality"
const listeners = new Set<() => void>()
let chosen: Quality | undefined
const read = (): Quality => {
    try {
        const saved = localStorage.getItem(KEY)
        return qualities.find((q) => q === saved) ?? "auto"
    } catch {
        return "auto"
    }
}
const current = () => (chosen ??= read())
export function setQuality(next: Quality) {
    chosen = next
    try {
        localStorage.setItem(KEY, next)
    } catch {
        // Sem armazenamento, a escolha vale até fechar a página.
    }
    listeners.forEach((notify) => notify())
}
const subscribe = (notify: () => void) => {
    const other = (e: StorageEvent) => {
        if (e.key !== KEY && e.key !== null) return
        chosen = undefined
        notify()
    }
    listeners.add(notify)
    window.addEventListener("storage", other)
    return () => {
        listeners.delete(notify)
        window.removeEventListener("storage", other)
    }
}
let shortage = 0
/** Chamado pela mesa aberta. 0 devolve a qualidade escolhida. */
export function limitQuality(level: number) {
    if (level === shortage) return
    shortage = level
    listeners.forEach((notify) => notify())
}
function device(): Device {
    if (typeof window === "undefined") return { coarse: false }
    return {
        coarse: !!window.matchMedia?.("(pointer: coarse)")?.matches,
        memory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
        cores: navigator.hardwareConcurrency,
    }
}
/** Preferência salva neste aparelho e o efeito dela aqui. */
export function useQuality() {
    const quality = useSyncExternalStore(subscribe, current, () => "auto" as const)
    const level = useSyncExternalStore(subscribe, () => shortage, () => 0)
    return { quality, effects: limitEffects(effectsOf(quality, device()), level), /** Reduzida agora para poupar memória. */ limited: level > 0 }
}
