"use client"

import { useMemo, useState } from "react"
import { AlertTriangle, Eye, KeyRound, Pencil, Plus, Power, RefreshCw } from "lucide-react"
import { DetailHeader, type IntegrationEditorFormProps } from "@nandobfer/integracoes/react"
import { Badge } from "@/components/ui/opex/badge"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { StatusChips, type StatusFilter } from "@/components/ui/status-chips"
import { apiErrorMessage } from "@/lib/api"
import { formatDateTime, Section } from "@/features/engramind/components/integration/Section"
import { EXTERNAL_APP_CONNECT_PATH, EXTERNAL_APP_TEXTS } from "../constants"
import {
    useCreateExternalApp,
    useExternalApps,
    useRegenerateExternalAppSecret,
    useRevealExternalAppSecret,
    useUpdateExternalApp,
    type ExternalAppDto,
    type ExternalAppWithSecret,
} from "../hooks/use-external-apps"
import { AppFormDialog, type AppFormValues } from "./AppFormDialog"
import { SecretRevealDialog, type RevealedSecret } from "./SecretRevealDialog"

type PendingConfirm = { kind: "regenerate" | "deactivate"; app: ExternalAppDto } | null

const toRevealed = (result: ExternalAppWithSecret, reason: RevealedSecret["reason"]): RevealedSecret => ({ appName: result.app.name, clientId: result.app.clientId, secret: result.secret, reason })

/**
 * Editor da integração "Apps externos" (DND-82): apps autorizados a usar o login com o Dungeons & Dicas. Sem
 * permissão de edição (`readOnly`), só a lista aparece; criar, editar, ativar/desativar, revelar e regenerar a
 * credencial exigem `integrations.apps_externos.edit` também no servidor.
 */
export function ExternalAppsEditor({ def, data, readOnly }: IntegrationEditorFormProps) {
    const apps = useExternalApps()
    const create = useCreateExternalApp()
    const update = useUpdateExternalApp()
    const regenerate = useRegenerateExternalAppSecret()
    const reveal = useRevealExternalAppSecret()
    const [status, setStatus] = useState<StatusFilter>("all")
    const [form, setForm] = useState<{ open: boolean; app: ExternalAppDto | null }>({ open: false, app: null })
    const [confirm, setConfirm] = useState<PendingConfirm>(null)
    const [revealed, setRevealed] = useState<RevealedSecret | null>(null)

    const list = apps.data?.apps
    const filtered = useMemo(() => (list ?? []).filter((app) => status === "all" || (status === "active" ? app.active : !app.active)), [list, status])
    const canWrite = !readOnly
    const vaultReady = apps.data?.vaultConfigured ?? false

    const submitForm = (values: AppFormValues) => {
        if (form.app) {
            update.mutate({ id: form.app.id, version: form.app.version, name: values.name, allowedOrigins: values.allowedOrigins }, { onSuccess: () => setForm({ open: false, app: null }) })
            return
        }
        create.mutate(values, {
            onSuccess: (result) => {
                setForm({ open: false, app: null })
                setRevealed(toRevealed(result, "created"))
            },
        })
    }

    const runConfirm = () => {
        if (!confirm) return
        const { kind, app } = confirm
        setConfirm(null)
        if (kind === "deactivate") update.mutate({ id: app.id, version: app.version, active: false })
        else regenerate.mutate(app.id, { onSuccess: (result) => setRevealed(toRevealed(result, "regenerated")) })
    }

    return (
        <div className="flex min-w-0 flex-col gap-6">
            <DetailHeader def={def} data={data} hasAnySecret={false} />
            <Section
                title="Apps autorizados"
                testId="external-apps"
                description={`Cada app abre ${EXTERNAL_APP_CONNECT_PATH}?app=<identificador> para a pessoa conectar a conta e troca o token no servidor com a credencial do app.`}
                actions={
                    <>
                        <StatusChips value={status} onChange={setStatus} />
                        {canWrite && (
                            <Button type="button" size="sm" disabled={!vaultReady} onClick={() => setForm({ open: true, app: null })}>
                                <Plus className="mr-1.5 h-4 w-4" aria-hidden /> Cadastrar app
                            </Button>
                        )}
                    </>
                }
            >
                {apps.isLoading && <Skeleton className="h-32 w-full" data-testid="external-apps-skeleton" />}
                {apps.error && (
                    <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm" role="alert">
                        {apiErrorMessage(apps.error, "Não foi possível carregar os apps externos.")}{" "}
                        <Button type="button" size="sm" variant="outline" onClick={() => void apps.refetch()}>
                            Tentar novamente
                        </Button>
                    </p>
                )}
                {apps.data && !vaultReady && (
                    <p className="flex items-start gap-2 rounded-md border border-amber-400/30 bg-amber-500/10 p-3 text-sm" role="status">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden /> {EXTERNAL_APP_TEXTS.vaultMissing}
                    </p>
                )}
                {apps.data && filtered.length === 0 && (
                    <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">{list?.length ? "Nenhum app com este status." : "Nenhum app externo cadastrado."}</p>
                )}
                {filtered.length > 0 && (
                    <ul className="divide-y divide-white/10 rounded-md border border-white/10" aria-label="Apps externos">
                        {filtered.map((app) => (
                            <li key={app.id} data-testid={`external-app-${app.clientId}`} className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-start md:justify-between">
                                <div className="min-w-0 space-y-1 text-sm">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-semibold">{app.name}</span>
                                        <code className="text-xs text-muted-foreground">{app.clientId}</code>
                                        <Badge variant={app.active ? "success" : "secondary"}>{app.active ? "Ativo" : "Inativo"}</Badge>
                                    </div>
                                    <p className="flex items-center gap-1.5 text-muted-foreground">
                                        <KeyRound className="h-3.5 w-3.5" aria-hidden />
                                        <code>
                                            {app.secretPrefix}…{app.secretSuffix}
                                        </code>
                                    </p>
                                    <p className="break-all text-muted-foreground">Origens: {app.allowedOrigins.length ? app.allowedOrigins.join(", ") : "nenhuma"}</p>
                                    <p className="text-muted-foreground">Último uso: {app.lastUsedAt ? formatDateTime(app.lastUsedAt) : "nunca"}</p>
                                </div>
                                {canWrite && (
                                    <div className="flex flex-wrap gap-2">
                                        <Button type="button" size="sm" variant="outline" onClick={() => setForm({ open: true, app })}>
                                            <Pencil className="mr-1.5 h-4 w-4" aria-hidden /> Editar
                                        </Button>
                                        <Button type="button" size="sm" variant="outline" disabled={reveal.isPending} onClick={() => reveal.mutate(app.id, { onSuccess: (result) => setRevealed(toRevealed(result, "revealed")) })}>
                                            <Eye className="mr-1.5 h-4 w-4" aria-hidden /> Revelar credencial
                                        </Button>
                                        <Button type="button" size="sm" variant="outline" disabled={!vaultReady || regenerate.isPending} onClick={() => setConfirm({ kind: "regenerate", app })}>
                                            <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden /> Regenerar credencial
                                        </Button>
                                        {app.active ? (
                                            <Button type="button" size="sm" variant="outline" onClick={() => setConfirm({ kind: "deactivate", app })}>
                                                <Power className="mr-1.5 h-4 w-4" aria-hidden /> Desativar
                                            </Button>
                                        ) : (
                                            <Button type="button" size="sm" variant="outline" disabled={update.isPending} onClick={() => update.mutate({ id: app.id, version: app.version, active: true })}>
                                                <Power className="mr-1.5 h-4 w-4" aria-hidden /> Ativar
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </Section>
            <AppFormDialog open={form.open} app={form.app} pending={create.isPending || update.isPending} onOpenChange={(open) => !open && setForm({ open: false, app: null })} onSubmit={submitForm} />
            <ConfirmDialog
                open={confirm !== null}
                onOpenChange={(open) => !open && setConfirm(null)}
                variant="destructive"
                title={confirm?.kind === "regenerate" ? `Regenerar a credencial de ${confirm.app.name}?` : `Desativar ${confirm?.app.name ?? ""}?`}
                description={
                    confirm?.kind === "regenerate"
                        ? "A credencial atual deixa de valer na hora. O app só volta a conectar contas depois de receber a nova."
                        : "O app deixa de conectar contas: a página de conexão recusa o app e as trocas de token são negadas."
                }
                confirmLabel={confirm?.kind === "regenerate" ? "Regenerar" : "Desativar"}
                onConfirm={runConfirm}
            />
            <SecretRevealDialog revealed={revealed} onClose={() => setRevealed(null)} />
        </div>
    )
}
