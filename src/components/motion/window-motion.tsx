"use client"

import type { ReactNode } from "react"
import { MotionConfig, useReducedMotion } from "framer-motion"

/** `reducedMotion="user"` corta só transformações; `skipAnimations` leva também a opacidade direto ao estado final. */
export function WindowMotion({ children }: { children: ReactNode }) {
    const reduced = useReducedMotion() ?? false
    return (
        <MotionConfig reducedMotion="user" skipAnimations={reduced || undefined}>
            {children}
        </MotionConfig>
    )
}
