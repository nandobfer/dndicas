"use client"
import * as React from "react"
import { MoreHorizontal } from "lucide-react"
import { cn } from "@/core/utils"

/**
 * Botão de três pontos dos cards da Preparação, em posição absoluta no canto superior direito da miniatura. O fundo
 * escuro translúcido mantém o contraste em imagens claras e escuras; o clique não chega ao card.
 */
export const CardMenuTrigger = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }>(
    ({ label, className, onClick, onPointerDown, onKeyDown, ...props }, ref) => (
        <button
            ref={ref}
            type="button"
            aria-label={label}
            title={label}
            data-card-menu-trigger=""
            className={cn(
                "absolute right-2 top-2 z-10 inline-flex size-10 items-center justify-center rounded-full pointer-coarse:size-11",
                "border border-white/25 bg-black/60 text-white shadow-md shadow-black/40 backdrop-blur-md transition-colors",
                "hover:bg-black/80 data-[state=open]:bg-black/85",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-black",
                "disabled:cursor-not-allowed disabled:opacity-60",
                className,
            )}
            onClick={(event) => {
                event.stopPropagation()
                onClick?.(event)
            }}
            onPointerDown={(event) => {
                event.stopPropagation()
                onPointerDown?.(event)
            }}
            onKeyDown={(event) => {
                event.stopPropagation()
                onKeyDown?.(event)
            }}
            {...props}
        >
            <MoreHorizontal className="size-5" aria-hidden />
        </button>
    ),
)
CardMenuTrigger.displayName = "CardMenuTrigger"
