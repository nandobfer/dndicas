"use client"
import { useEffect, useRef, useState } from "react"
import { motion } from "framer-motion"
import { ImageOff } from "lucide-react"
import { Skeleton } from "@/core/ui/skeleton"
import { cn } from "@/core/utils"

/** Miniatura com proporção fixa: skeleton até carregar, entrada suave e ícone de reserva se a imagem falhar. */
export function PreparationThumbnail({
    src,
    alt,
    aspect = "video",
    fit = "contain",
    className,
    imageClassName,
    children,
}: {
    src: string
    alt: string
    aspect?: "video" | "square"
    fit?: "contain" | "cover"
    className?: string
    imageClassName?: string
    children?: React.ReactNode
}) {
    const [state, set] = useState<{ src: string; status: "loading" | "loaded" | "failed" }>({ src, status: "loading" })
    const status = state.src === src ? state.status : "loading"
    const image = useRef<HTMLImageElement>(null)
    useEffect(() => {
        const element = image.current
        if (element?.complete && element.naturalWidth > 0) set({ src, status: "loaded" })
    }, [src])
    return (
        <div className={cn("relative overflow-hidden bg-black/40", aspect === "video" ? "aspect-video" : "aspect-square", className)}>
            {status === "loading" && <Skeleton data-testid="thumbnail-skeleton" className="absolute inset-0 rounded-none bg-white/5" />}
            {status === "failed" ? (
                <div className="absolute inset-0 grid place-items-center text-white/30" role="img" aria-label={alt || "Miniatura indisponível"}>
                    <ImageOff className="size-8" aria-hidden />
                </div>
            ) : (
                // eslint-disable-next-line @next/next/no-img-element -- miniaturas privadas exigem a sessão do participante.
                <motion.img
                    ref={image}
                    src={src}
                    alt={alt}
                    loading="lazy"
                    initial={false}
                    animate={{ opacity: status === "loaded" ? 1 : 0 }}
                    transition={{ duration: 0.25, ease: "easeOut" }}
                    onLoad={() => set({ src, status: "loaded" })}
                    onError={() => set({ src, status: "failed" })}
                    className={cn("absolute inset-0 size-full", fit === "contain" ? "object-contain" : "object-cover", imageClassName)}
                />
            )}
            {children}
        </div>
    )
}
