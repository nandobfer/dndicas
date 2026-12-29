"use client"

import { createContext, useContext } from "react"

/** Onde menus, diálogos e dicas são abertos. Sem valor, no `body` da página; numa janela destacada, no documento dela. */
export const PortalHostContext = createContext<HTMLElement | null>(null)

/** Para o `container` dos portais do Radix. */
export const usePortalHost = () => useContext(PortalHostContext) ?? undefined

/** Janela em que o elemento está, para medir a tela. */
export const viewOf = (node: Node | null | undefined): Window => node?.ownerDocument?.defaultView ?? window
