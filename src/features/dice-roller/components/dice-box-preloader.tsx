"use client"

import * as React from "react"
import { usePathname } from "next/navigation"
import { preloadDiceBoxAssets } from "../dice-box-loader"

/** DND-61: agenda no boot, uma vez por documento, o aquecimento dos motores 3D dos dados (site e Owlbear). */
export function DiceBoxPreloader() {
    const path = usePathname()
    React.useEffect(() => {
        if (path !== "/dados/laboratorio") preloadDiceBoxAssets()
    }, [path])
    return null
}
