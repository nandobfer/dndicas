//! Quando verificar. O relógio é o do processo, em milissegundos, e vem sempre de fora.

pub const CHECK_EVERY_MS: u64 = 6 * 60 * 60_000;
/// Espalha as verificações de quem abriu o aplicativo na mesma hora.
pub const SPREAD_MS: u64 = 30 * 60_000;
pub const MANUAL_GAP_MS: u64 = 10_000;
const RETRY_MS: [u64; 4] = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

#[derive(Debug)]
pub struct Schedule {
    next: u64,
    failures: usize,
    manual: Option<u64>,
    online: bool,
    seed: u64,
}

impl Schedule {
    /// A primeira verificação vence na abertura.
    pub fn new(seed: u64) -> Self {
        Self { next: 0, failures: 0, manual: None, online: true, seed }
    }

    pub fn due(&self, now: u64) -> bool {
        now >= self.next
    }

    fn later(&mut self, now: u64) {
        self.seed = self.seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        self.next = now + CHECK_EVERY_MS + (self.seed >> 33) % SPREAD_MS;
    }

    /// Resposta recebida. As falhas só são esquecidas em [`Schedule::settled`]: o download ainda pode falhar.
    pub fn answered(&mut self, now: u64) {
        self.later(now);
    }

    /// Nada pendente: está atualizado ou o pacote ficou pronto.
    pub fn settled(&mut self, now: u64) {
        self.failures = 0;
        self.later(now);
    }

    pub fn failed(&mut self, now: u64) {
        match RETRY_MS.get(self.failures) {
            Some(wait) => self.next = now + wait,
            None => self.later(now),
        }
        self.failures += 1;
    }

    /// Pedido da pessoa: não espera o período, só segura cliques repetidos.
    pub fn manual(&mut self, now: u64) -> bool {
        if self.manual.is_some_and(|at| now.saturating_sub(at) < MANUAL_GAP_MS) {
            return false;
        }
        self.manual = Some(now);
        self.next = now;
        true
    }

    /// A rede voltou depois de uma falha: tenta logo.
    pub fn network(&mut self, online: bool, now: u64) {
        if online && !self.online && self.failures > 0 {
            self.next = now;
        }
        self.online = online;
    }
}
