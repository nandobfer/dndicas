//! Indicadores locais das atualizações. Nada é publicado, e cada tentativa conta uma vez por desfecho.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Failure {
    Network,
    Timeout,
    Unavailable,
    Manifest,
    Signature,
    Incompatible,
    Regression,
    Storage,
    Installer,
    Unconfirmed,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FailureCounts {
    pub network: u32,
    pub timeout: u32,
    pub unavailable: u32,
    pub manifest: u32,
    pub signature: u32,
    pub incompatible: u32,
    pub regression: u32,
    pub storage: u32,
    pub installer: u32,
    pub unconfirmed: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReport {
    pub checks: u32,
    pub detected: u32,
    pub downloads_started: u32,
    pub downloads_completed: u32,
    pub installs_requested: u32,
    pub installs_confirmed: u32,
    pub deferrals: u32,
    pub failures: FailureCounts,
    /// Duração da última verificação e do último download concluídos.
    pub check_ms: Option<u64>,
    pub download_ms: Option<u64>,
    /// Do aceite ao fim do instalador, sem o tempo fechado. Aparece uma vez, na abertura que leu a marca do instalador.
    pub install_ms: Option<u64>,
    /// Respostas que chegaram depois de a tentativa ter sido substituída e durações que não puderam ser lidas.
    pub lost: u32,
}

impl UpdateReport {
    pub fn failed(&mut self, failure: Failure) {
        let counts = &mut self.failures;
        let count = match failure {
            Failure::Network => &mut counts.network,
            Failure::Timeout => &mut counts.timeout,
            Failure::Unavailable => &mut counts.unavailable,
            Failure::Manifest => &mut counts.manifest,
            Failure::Signature => &mut counts.signature,
            Failure::Incompatible => &mut counts.incompatible,
            Failure::Regression => &mut counts.regression,
            Failure::Storage => &mut counts.storage,
            Failure::Installer => &mut counts.installer,
            Failure::Unconfirmed => &mut counts.unconfirmed,
        };
        *count = count.saturating_add(1);
    }
}
