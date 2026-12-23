"use client"

import { MapPin, Maximize, Minus, Plus, Undo2, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"

export interface CameraControlsProps {
    /** Volta ao enquadramento anterior; só no Mapa. */
    back?: { enabled: boolean; onClick: () => void }
    atMin: boolean
    atMax: boolean
    onFit: () => void
    /** Nulo sem momento atual marcado. */
    onNow: (() => void) | null
    onZoomOut: () => void
    onZoomIn: () => void
}

/** Os botões de câmera do Mapa e da Linha. */
export function CameraControls({ back, atMin, atMax, onFit, onNow, onZoomOut, onZoomIn }: CameraControlsProps) {
    const button = (Icon: LucideIcon, label: string, title: string, onClick: () => void, disabled = false) => (
        <Button size="icon" variant="ghost" className="size-9 pointer-coarse:size-11" aria-label={label} title={title} disabled={disabled} onClick={onClick}>
            <Icon aria-hidden />
        </Button>
    )
    return (
        <div className="absolute bottom-3 left-3 z-10 flex gap-1 rounded-xl border border-white/10 bg-zinc-900/90 p-1" role="group" aria-label="Câmera">
            {back && button(Undo2, "Voltar ao foco anterior", "Voltar", back.onClick, !back.enabled)}
            {button(Maximize, "Ajustar à tela", "Ajustar à tela", onFit)}
            {onNow && button(MapPin, "Ir para o momento atual", "Momento atual", onNow)}
            {button(Minus, "Afastar", "Afastar", onZoomOut, atMin)}
            {button(Plus, "Aproximar", "Aproximar", onZoomIn, atMax)}
        </div>
    )
}
