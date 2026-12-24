"use client"

import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../preparation/PreparationSkeletons"

const SPOTS = ["left-[48%] top-[42%] size-16", "left-1/4 top-1/4 size-12", "left-3/4 top-1/4 size-12", "left-1/4 top-3/4 size-12", "left-3/4 top-2/3 size-12"]

/** As mesmas medidas da tela pronta: barra e mapa. */
export function NetworkSkeleton() {
    return (
        <PreparationLoading label="Carregando a rede" className="space-y-3 motion-reduce:[&_*]:animate-none">
            <div className="flex flex-wrap items-center gap-2">
                <Skeleton className="h-9 w-56 max-w-full rounded-lg bg-white/[0.07]" />
                <Skeleton className="ml-auto h-9 w-40 rounded-lg bg-white/[0.07]" />
            </div>
            <div className="relative h-[min(72dvh,760px)] min-h-96 overflow-hidden rounded-2xl border border-white/10 bg-black/30">
                {SPOTS.map((spot) => (
                    <Skeleton key={spot} className={`absolute rounded-full bg-white/10 ${spot}`} />
                ))}
            </div>
        </PreparationLoading>
    )
}
