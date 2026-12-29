//! Indicadores locais do processo. Nada daqui é publicado: o orçamento de telemetria está ocupado (`aicontext/modules/telemetry.md`).

use serde::Serialize;

use crate::contracts::{Refusal, Signal};

pub const SAMPLE_EVERY_MS: u64 = 30_000;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthCounts {
    pub started: u32,
    pub completed: u32,
    pub cancelled: u32,
    pub failed_start: u32,
    pub failed_approval: u32,
    pub failed_exchange: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryCounts {
    pub lost: u32,
    pub restored: u32,
    pub failed: u32,
    /// Vezes em que a tela local de recuperação apareceu.
    pub page_failures: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub current: u64,
    pub peak: u64,
}

impl Usage {
    fn add(slot: &mut Option<Usage>, value: Option<u64>) {
        // Uma leitura indisponível apaga o valor atual em vez de repetir o antigo como se fosse de agora.
        *slot = value.map(|current| Usage { current, peak: slot.map_or(current, |usage| usage.peak.max(current)) });
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleCounts {
    pub taken: u32,
    pub unavailable: u32,
    /// Coleta que venceu enquanto a anterior ainda não tinha respondido.
    pub dropped: u32,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub uptime_ms: u64,
    pub launches: u32,
    pub interface_ms: Option<u64>,
    pub table_ms: Option<u64>,
    pub auth: AuthCounts,
    pub recovery: RecoveryCounts,
    /// Memória privada do processo principal, em bytes.
    pub main_memory: Option<Usage>,
    /// Memória privada somada dos processos do WebView2 desta instância. A compartilhada não entra.
    pub webview_memory: Option<Usage>,
    pub webview_processes: Option<u32>,
    pub samples: SampleCounts,
    pub windows: WindowCounts,
    pub audio: AudioCounts,
}

/// Tentativas de registrar o atalho da fala que não deram certo. A combinação nunca entra aqui.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioCounts {
    pub conflicts: u32,
    pub invalid: u32,
    pub failed: u32,
}

/// Janelas auxiliares desta execução. Conta aberturas, nunca o que havia nelas.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowCounts {
    /// Destacadas pela pessoa e reabertas pela organização salva.
    pub detached: u32,
    pub restored: u32,
    /// Pedidos que não terminaram com o conteúdo na janela.
    pub failed: u32,
    pub open: u32,
    pub peak: u32,
    pub last_open_ms: Option<u64>,
    pub slowest_open_ms: Option<u64>,
    /// Memória privada do WebView2 com 0, 1, 2 e 3 ou mais auxiliares.
    pub memory: [Option<Usage>; 4],
}

/// Memória privada de cada processo do WebView2; `None` quando o Windows não a informou.
#[derive(Debug, Clone, Default)]
pub struct Sample {
    pub main: Option<u64>,
    pub webview: Vec<(u32, Option<u64>)>,
}

/// Soma sem repetir processo. Com qualquer um sem leitura, o total seria menor que o real: fica indisponível.
pub fn private_total(processes: &[(u32, Option<u64>)]) -> Option<(u64, u32)> {
    let mut seen: Vec<u32> = Vec::with_capacity(processes.len());
    let mut total = 0;
    for (id, bytes) in processes {
        if !seen.contains(id) {
            seen.push(*id);
            total += (*bytes)?;
        }
    }
    (!seen.is_empty()).then_some((total, seen.len() as u32))
}

#[derive(Debug, Default)]
pub struct Diagnostics {
    report: Report,
    last_sample: Option<u64>,
    sampling: bool,
}

impl Diagnostics {
    pub fn new(launches: u32) -> Self {
        Self { report: Report { launches, ..Report::default() }, ..Self::default() }
    }

    /// Só a primeira vez na vida do processo: recarregar a página não é uma inicialização.
    pub fn interface_ready(&mut self, now: u64) {
        self.report.interface_ms.get_or_insert(now);
    }

    pub fn page_failed(&mut self) {
        self.report.recovery.page_failures += 1;
    }

    pub fn mark(&mut self, signal: Signal, now: u64) {
        let Report { auth, recovery, table_ms, windows, .. } = &mut self.report;
        let count = match signal {
            Signal::AuthStarted => &mut auth.started,
            Signal::AuthCompleted => &mut auth.completed,
            Signal::AuthCancelled => &mut auth.cancelled,
            Signal::AuthFailedStart => &mut auth.failed_start,
            Signal::AuthFailedApproval => &mut auth.failed_approval,
            Signal::AuthFailedExchange => &mut auth.failed_exchange,
            Signal::ConnectionLost => &mut recovery.lost,
            Signal::ConnectionRestored => &mut recovery.restored,
            Signal::ConnectionFailed => &mut recovery.failed,
            Signal::WindowRefused => &mut windows.failed,
            Signal::TableUsable => {
                table_ms.get_or_insert(now);
                return;
            }
        };
        *count = count.saturating_add(1);
    }

    pub fn shortcut_refused(&mut self, refusal: Refusal) {
        let audio = &mut self.report.audio;
        let count = match refusal {
            Refusal::Conflict => &mut audio.conflicts,
            Refusal::Invalid => &mut audio.invalid,
            // O documento que pediu já saiu: não há falha a contar.
            Refusal::Stale => return,
            _ => &mut audio.failed,
        };
        *count = count.saturating_add(1);
    }

    pub fn window_opened(&mut self, restored: bool, elapsed: u64) {
        let windows = &mut self.report.windows;
        let count = if restored { &mut windows.restored } else { &mut windows.detached };
        *count = count.saturating_add(1);
        windows.last_open_ms = Some(elapsed);
        windows.slowest_open_ms = windows.slowest_open_ms.max(Some(elapsed));
    }

    pub fn window_failed(&mut self) {
        self.report.windows.failed = self.report.windows.failed.saturating_add(1);
    }

    pub fn windows_open(&mut self, open: usize) {
        let windows = &mut self.report.windows;
        windows.open = open as u32;
        windows.peak = windows.peak.max(windows.open);
    }

    /// Hora de coletar? Com a janela oculta ou minimizada, não.
    pub fn sample_due(&mut self, active: bool, now: u64) -> bool {
        if !active || self.last_sample.is_some_and(|at| now.saturating_sub(at) < SAMPLE_EVERY_MS) {
            return false;
        }
        self.last_sample = Some(now);
        if self.sampling {
            self.report.samples.dropped += 1;
            return false;
        }
        self.sampling = true;
        true
    }

    pub fn sampled(&mut self, sample: Option<Sample>) {
        self.sampling = false;
        let sample = sample.unwrap_or_default();
        let webview = private_total(&sample.webview);
        Usage::add(&mut self.report.main_memory, sample.main);
        Usage::add(&mut self.report.webview_memory, webview.map(|(bytes, _)| bytes));
        if let Some((bytes, _)) = webview {
            let windows = &mut self.report.windows;
            Usage::add(&mut windows.memory[(windows.open as usize).min(3)], Some(bytes));
        }
        self.report.webview_processes = webview.map(|(_, count)| count);
        let samples = &mut self.report.samples;
        if sample.main.is_some() && webview.is_some() {
            samples.taken += 1;
        } else {
            samples.unavailable += 1;
        }
    }

    pub fn report(&self, now: u64) -> Report {
        Report { uptime_ms: now, ..self.report }
    }
}
