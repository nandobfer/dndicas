"use client"

import { useEffect, useState } from "react"
import { AppWindow } from "lucide-react"
import { WindowSection } from "@/features/campaigns/components/window"
import { Button } from "@/core/ui/button"
import { APP_VERSION } from "@/lib/config/version"
import { audioReport } from "../audio-diagnostics"
import { DESKTOP_CONTRACT, type DesktopCapability, type DesktopReport } from "../contracts"
import { hasCapability, readDesktopReport, useDesktop } from "../runtime"
import type { UpdateStatus } from "../update-contract"
import { showUpdates, useDesktopUpdates } from "../updates"
import { connectionUses } from "../windows/connections"

const REFRESH_MS = 5_000
const UNAVAILABLE = "Indisponível"
const labels: Record<DesktopCapability, string> = {
    "desktop.info": "Informações da instalação",
    "desktop.externalAuth": "Login pelo navegador",
    "desktop.externalLinks": "Links no navegador",
    "desktop.diagnostics": "Diagnóstico do aplicativo",
    "desktop.updates": "Atualizações",
    "desktop.windows": "Janelas destacáveis",
    "desktop.audio": "Atalho global e áudio da chamada",
}

const seconds = (ms: number | null | undefined) => (ms == null ? "Ainda não medido" : `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`)
const memory = (usage: DesktopReport["mainMemory"] | undefined) => {
    const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024).toLocaleString("pt-BR")} MB`
    return usage ? `${mb(usage.current)} (${mb(usage.peak)})` : UNAVAILABLE
}

function Rows({ rows }: { rows: [string, string][] }) {
    return (
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs">
            {rows.map(([label, value]) => (
                <div key={label} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-right tabular-nums">{value}</dd>
                </div>
            ))}
        </dl>
    )
}

const updateRows = ({ report }: UpdateStatus): [string, string][] => [
    ["Verificações · versões encontradas", `${report.checks} · ${report.detected}`],
    ["Downloads iniciados · concluídos", `${report.downloadsStarted} · ${report.downloadsCompleted}`],
    ["Instalações pedidas · confirmadas", `${report.installsRequested} · ${report.installsConfirmed}`],
    ["Atualizações adiadas · respostas descartadas", `${report.deferrals} · ${report.lost}`],
    ["Falhas de atualização", Object.values(report.failures).reduce((sum, value) => sum + value, 0).toLocaleString("pt-BR")],
    ["Última verificação · último download", `${seconds(report.checkMs)} · ${seconds(report.downloadMs)}`],
    ["Duração da instalação confirmada", seconds(report.installMs)],
]

const windowRows = (windows: NonNullable<DesktopReport["windows"]>): [string, string][] => [
    ["Janelas destacadas · restauradas · falhas", `${windows.detached} · ${windows.restored} · ${windows.failed}`],
    ["Janelas abertas agora (pico)", `${windows.open} (${windows.peak})`],
    ["Última abertura de janela · mais lenta", `${seconds(windows.lastOpenMs)} · ${seconds(windows.slowestOpenMs)}`],
    ...["sem janelas", "com 1 janela", "com 2 janelas", "com 3 ou mais janelas"].map((label, index): [string, string] => [`Memória do WebView2 ${label} (pico)`, windows.memory[index] ? memory(windows.memory[index]) : "Ainda não medido"]),
]

const connectionRow = (): [string, string] => [
    "Conexões da mesa sem janelas · com 1 · com 2 · com 3 ou mais (pico)",
    connectionUses()
        .map((use) => (use ? use.peak.toLocaleString("pt-BR") : "—"))
        .join(" · "),
]

const audioRows = (native: NonNullable<DesktopReport["audio"]>): [string, string][] => {
    const audio = audioReport()
    return [
        ["Aparelhos de áudio recuperados · sem recuperação", `${audio.recovered} · ${audio.failed}`],
        ["Última recuperação de áudio · mais lenta", audio.lastMs === null ? "Ainda não medido" : `${audio.lastMs} ms · ${audio.slowestMs} ms`],
        ["Capturas interrompidas", audio.interruptions.toLocaleString("pt-BR")],
        ["Conflitos do atalho global", native.conflicts.toLocaleString("pt-BR")],
        ["Atalho recusado · falha do sistema", `${native.invalid} · ${native.failed}`],
        ["Diagnósticos de áudio descartados", audio.discarded.toLocaleString("pt-BR")],
    ]
}

/** Instalação e consumo do Dndicas Desktop neste computador. Nada é enviado. Fora do aplicativo, não aparece. */
export function DesktopDiagnostics() {
    const desktop = useDesktop()
    const measured = hasCapability("desktop.diagnostics", desktop)
    const { status: updates } = useDesktopUpdates()
    const [report, setReport] = useState<DesktopReport | null>()
    useEffect(() => {
        if (!measured) return
        let alive = true
        const read = () => {
            if (!document.hidden) void readDesktopReport().then((value) => alive && setReport(value))
        }
        read()
        const timer = setInterval(read, REFRESH_MS)
        return () => {
            alive = false
            clearInterval(timer)
        }
    }, [measured])

    if (desktop.status === "absent") return null
    if (desktop.status === "loading") {
        return <WindowSection title="Dndicas Desktop" Icon={AppWindow}><p className="text-xs text-muted-foreground">Consultando o aplicativo...</p></WindowSection>
    }
    const { info } = desktop
    return (
        <WindowSection title="Dndicas Desktop" Icon={AppWindow}>
            <Rows
                rows={[
                    ["Aplicativo", info ? `${info.version} (${info.channel})` : UNAVAILABLE],
                    ["Site", APP_VERSION],
                    ["Sistema", info ? `${info.platform} ${info.arch}` : UNAVAILABLE],
                    ["Contrato do aplicativo · do site", `${info?.contract ?? UNAVAILABLE} · ${DESKTOP_CONTRACT}`],
                    ...(Object.keys(labels) as DesktopCapability[]).map((key): [string, string] => [labels[key], hasCapability(key, desktop) ? "Disponível" : UNAVAILABLE]),
                ]}
            />
            {desktop.status === "incompatible" && (
                <p className="text-xs text-amber-300">Esta instalação não é compatível com a versão atual do site. Os recursos do aplicativo ficam desligados; a mesa funciona como no navegador.</p>
            )}
            {hasCapability("desktop.updates", desktop) && (
                <>
                    {updates && <Rows rows={updateRows(updates)} />}
                    <Button size="sm" variant="outline" onClick={() => showUpdates(true)}>
                        Abrir atualizações
                    </Button>
                </>
            )}
            {measured &&
                (report ? (
                    <>
                        <Rows
                            rows={[
                                ["Aberturas neste computador", report.launches.toLocaleString("pt-BR")],
                                ["Até a interface aparecer", seconds(report.interfaceMs)],
                                ["Até a primeira mesa utilizável", seconds(report.tableMs)],
                                ["Logins iniciados · concluídos · cancelados", `${report.auth.started} · ${report.auth.completed} · ${report.auth.cancelled}`],
                                ["Falhas ao iniciar · autorizar · trocar", `${report.auth.failedStart} · ${report.auth.failedApproval} · ${report.auth.failedExchange}`],
                                ["Quedas · retomadas · sem retomada", `${report.recovery.lost} · ${report.recovery.restored} · ${report.recovery.failed}`],
                                ["Vezes na tela de recuperação", report.recovery.pageFailures.toLocaleString("pt-BR")],
                                ["Memória privada do aplicativo (pico)", memory(report.mainMemory)],
                                ["Memória privada do WebView2 (pico)", memory(report.webviewMemory)],
                                ["Processos do WebView2", report.webviewProcesses?.toLocaleString("pt-BR") ?? UNAVAILABLE],
                                ["Coletas feitas · indisponíveis · descartadas", `${report.samples.taken} · ${report.samples.unavailable} · ${report.samples.dropped}`],
                                ...(report.windows ? [...windowRows(report.windows), connectionRow()] : []),
                                ...(report.audio ? audioRows(report.audio) : []),
                            ]}
                        />
                        <p className="text-xs text-muted-foreground">A memória do WebView2 já inclui o JavaScript e o motor Rust: não some esses valores. A memória compartilhada fica de fora.</p>
                    </>
                ) : (
                    <p className="text-xs text-muted-foreground">{report === null ? "O aplicativo não informou as medições." : "Lendo as medições..."}</p>
                ))}
        </WindowSection>
    )
}
