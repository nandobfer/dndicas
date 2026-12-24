"use client"

import { createContext, useContext } from "react"

/**
 * "Ver como jogador" (DND-142): o vínculo de quem o mestre está vendo; `null` = a própria leitura. As leituras do diário, das sessões e do
 * atlas dentro dele pedem `?as=` e guardam o que recebem em um cache só daquela pessoa.
 */
export const ViewAsContext = createContext<string | null>(null)
export const useViewAs = () => useContext(ViewAsContext)

/** Parte da chave de cache que separa cada pessoa vista. */
export const viewAsKey = (as: string | null) => (as ? (["as", as] as const) : ([] as const))
export const viewAsParams = (as: string | null): Record<string, string> => (as ? { as } : {})
