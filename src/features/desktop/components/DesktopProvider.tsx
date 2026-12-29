"use client"

import { useEffect } from "react"
import { toast } from "sonner"
import { watchExternalLinks } from "../links"
import { connectDesktop, isDesktop } from "../runtime"
import { installObservers } from "../windows/bridge"
import { countConnections } from "../windows/connections"

/** Liga a página ao Dndicas Desktop. Na web e na PWA não faz nada. */
export function DesktopProvider() {
    useEffect(() => {
        if (!isDesktop()) return
        installObservers()
        countConnections(window)
        void connectDesktop()
        const stopLinks = watchExternalLinks(() => toast.error("O Dndicas Desktop não abriu este link", { description: "Ele não é um endereço seguro ou houve muitas aberturas seguidas." }))
        // Voltar no histórico não pode trazer de volta uma página guardada em memória, de antes da saída.
        const restored = (event: PageTransitionEvent) => {
            if (event.persisted) window.location.reload()
        }
        window.addEventListener("pageshow", restored)
        return () => {
            stopLinks()
            window.removeEventListener("pageshow", restored)
        }
    }, [])
    return null
}
