"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { AnimatePresence, motion } from "framer-motion"
import { FileText, X } from "lucide-react"
import { toast } from "sonner"
import type { MyLegalDto } from "@nandobfer/integracoes/termos"
import { Button } from "@/core/ui/button"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"

export const MY_LEGAL_QUERY_KEY = ["legal", "me"] as const

/**
 * Altura atual do aviso (com o respiro acima dele), publicada no `<html>` para as telas de altura fixa (mesa e
 * entrevistas do Maddox) descontarem, como a faixa do "Visualizar como"; sem aviso, a variável sai e vale `0px`.
 */
export const LEGAL_NOTICE_HEIGHT_VAR = "--legal-notice-height"

function useNoticeHeightVar() {
    const observer = useRef<ResizeObserver | null>(null)
    const clear = useCallback(() => {
        observer.current?.disconnect()
        observer.current = null
        document.documentElement.style.removeProperty(LEGAL_NOTICE_HEIGHT_VAR)
    }, [])
    useEffect(() => clear, [clear])
    return useCallback(
        (element: HTMLDivElement | null) => {
            clear()
            if (!element) return
            const publish = () => document.documentElement.style.setProperty(LEGAL_NOTICE_HEIGHT_VAR, `${Math.round(element.getBoundingClientRect().height)}px`)
            publish()
            if (typeof ResizeObserver === "undefined") return
            observer.current = new ResizeObserver(publish)
            observer.current.observe(element)
        },
        [clear],
    )
}

/**
 * Aviso de termos pendentes para quem já tem conta (DND-79, D5): NÃO bloqueia o uso do app. Mostra a versão vigente com
 * os links para os textos e o botão "Ler e aceitar"; "Agora não" esconde o aviso até a próxima visita.
 */
export function LegalAcceptanceNotice() {
    const { isSignedIn } = useAuth()
    const queryClient = useQueryClient()
    const [dismissed, setDismissed] = useState(false)
    const heightRef = useNoticeHeightVar()
    const query = useQuery({
        queryKey: MY_LEGAL_QUERY_KEY,
        queryFn: async () => unwrapApi((await api.get<ApiResponse<MyLegalDto>>("/legal/me")).data),
        enabled: isSignedIn,
        staleTime: 5 * 60_000,
        retry: false,
    })
    const accept = useMutation({
        mutationFn: async (versao: number) => unwrapApi((await api.post<ApiResponse<{ versao: number; aceitoEm: string }>>("/legal/me", { versao })).data),
        onSuccess: () => {
            toast.success("Termos aceitos")
            void queryClient.invalidateQueries({ queryKey: MY_LEGAL_QUERY_KEY })
        },
        onError: (error) => {
            toast.error(apiErrorMessage(error, "Não foi possível registrar o aceite"))
            void queryClient.invalidateQueries({ queryKey: MY_LEGAL_QUERY_KEY })
        },
    })
    const data = query.data
    const visible = isSignedIn && !dismissed && Boolean(data?.aceiteNecessario && data.vigente)

    return (
        <AnimatePresence initial={false}>
            {visible && data?.vigente && (
                <motion.div key="legal-notice" ref={heightRef} initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="px-4 pt-3">
                <div
                    role="status"
                    data-testid="legal-acceptance-notice"
                    className="flex flex-col gap-3 rounded-xl border border-blue-300/20 bg-blue-500/10 px-4 py-3 text-sm text-white/80 backdrop-blur-xl sm:flex-row sm:items-center"
                >
                    <FileText className="hidden h-5 w-5 shrink-0 text-blue-200 sm:block" aria-hidden />
                    <p className="flex-1">
                        {data.versaoAceita ? "Os termos foram atualizados" : "Há termos publicados"}: leia os{" "}
                        <Link href="/termos" target="_blank" className="text-blue-300 hover:text-blue-200">termos de uso</Link> e a{" "}
                        <Link href="/privacidade" target="_blank" className="text-blue-300 hover:text-blue-200">política de privacidade</Link> (versão {data.vigente.versao}).
                    </p>
                    <div className="flex items-center gap-2">
                        <Button type="button" size="sm" className="bg-primary text-primary-foreground hover:bg-primary/90" disabled={accept.isPending} onClick={() => accept.mutate(data.vigente!.versao)}>
                            {accept.isPending ? "Registrando..." : "Ler e aceitar"}
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="text-white/60 hover:bg-white/10 hover:text-white" onClick={() => setDismissed(true)} aria-label="Agora não">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </div>
                </motion.div>
            )}
        </AnimatePresence>
    )
}
