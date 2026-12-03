"use client"

import { useEffect, useRef, type ComponentType } from "react"
import { useQuery } from "@tanstack/react-query"
import { KeyRound } from "lucide-react"
import type { IntegrationEditorFormProps } from "@nandobfer/integracoes/react"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { LEGACY_ENV_KEY_ROW_NOTICE } from "@/lib/integrations/legacy-env-key-row"

export interface LegacyEnvKeyStatus {
    inUse: boolean
    envName: string | null
    /** O chaveiro pode gravar uma chave nova (cofre configurado)? */
    canReplace: boolean
}

/**
 * Aviso no editor do provedor quando a chave em uso vem do `.env` do servidor (DND-79: `GOOGLE_API_KEY` do Gemini sem
 * chaveiro salvo). A chave é somente leitura (aparece em "Chaves de API" como principal, sem ações); cadastrar uma
 * chave no chaveiro a substitui, o que exige o cofre (`INTEGRATIONS_ENCRYPTION_KEY`): sem ele, o aviso diz o
 * pré-requisito em vez de orientar o cadastro. Nunca mostra o valor.
 */
export function LegacyEnvKeyNotice({ integrationId }: { integrationId: string }) {
    const query = useQuery({
        queryKey: ["integrations", integrationId, "legacy-env-key"],
        queryFn: async () => unwrapApi((await api.get<ApiResponse<LegacyEnvKeyStatus>>(`/integrations/${integrationId}/legacy-env-key`)).data),
        staleTime: 60_000,
        retry: false,
    })
    if (!query.data?.inUse) return null
    return (
        <div role="status" data-testid="legacy-env-key-notice" className="mb-4 flex items-start gap-3 rounded-xl border border-amber-300/20 bg-amber-500/10 px-4 py-3 text-sm text-white/80 backdrop-blur-xl">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-amber-200" aria-hidden />
            <p>
                Em uso: a chave do arquivo <code>.env</code> do servidor (<code>{query.data.envName}</code>), somente leitura: ela não pode ser
                editada aqui.{" "}
                {query.data.canReplace ? (
                    "Cadastre uma chave abaixo para substituí-la."
                ) : (
                    <>
                        Para cadastrar chaves no chaveiro, configure antes <code>INTEGRATIONS_ENCRYPTION_KEY</code> no servidor e reinicie o app; até lá,
                        a chave do <code>.env</code> continua em uso.
                    </>
                )}
            </p>
        </div>
    )
}

/**
 * Linha da chave do `.env` em "Chaves de API" sem ações: o card da biblioteca não tem modo somente leitura por linha,
 * então os controles dessa linha (renomear, remover, substituir o segredo, tirar de uso) saem da tela e do teclado
 * (`hidden` + `inert`, atributos que o React não controla). O servidor continua recusando qualquer ação nela.
 */
function lockLegacyEnvKeyRows(root: HTMLElement): void {
    // A linha sintética é reconhecida pelo aviso que só ela carrega (o nome das chaves gravadas é livre).
    for (const notice of root.querySelectorAll<HTMLElement>('[data-slot="billing-notice"]')) {
        if (notice.textContent?.trim() !== LEGACY_ENV_KEY_ROW_NOTICE) continue
        const row = notice.closest("li")
        if (!row) continue
        row.dataset.legacyEnvKey = "true"
        const controls = [row.querySelector<HTMLElement>('[data-slot="item-actions"]'), ...Array.from(row.children).filter((child): child is HTMLElement => child instanceof HTMLButtonElement)]
        for (const control of controls) {
            if (!control || control.hidden) continue
            control.hidden = true
            control.setAttribute("inert", "")
        }
    }
}

function useLockedLegacyEnvKeyRows() {
    const ref = useRef<HTMLDivElement>(null)
    useEffect(() => {
        const root = ref.current
        if (!root) return
        lockLegacyEnvKeyRows(root)
        const observer = new MutationObserver(() => lockLegacyEnvKeyRows(root))
        observer.observe(root, { childList: true, subtree: true, characterData: true })
        return () => observer.disconnect()
    }, [])
    return ref
}

/** Editor do provedor com o aviso da chave do `.env` acima e a linha dela no chaveiro sem ações. */
export function withLegacyEnvKeyNotice(integrationId: string, Editor: ComponentType<IntegrationEditorFormProps>): ComponentType<IntegrationEditorFormProps> {
    function EditorWithLegacyEnvKeyNotice(props: IntegrationEditorFormProps) {
        const ref = useLockedLegacyEnvKeyRows()
        return (
            <div ref={ref}>
                <LegacyEnvKeyNotice integrationId={integrationId} />
                <Editor {...props} />
            </div>
        )
    }
    return EditorWithLegacyEnvKeyNotice
}
