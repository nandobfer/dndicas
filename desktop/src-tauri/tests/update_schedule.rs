use dndicas_desktop::update::schedule::{Schedule, CHECK_EVERY_MS, MANUAL_GAP_MS, SPREAD_MS};

const MINUTE: u64 = 60_000;

#[test]
fn verifica_na_abertura_e_depois_a_cada_periodo_com_variacao() {
    let mut schedule = Schedule::new(7);
    assert!(schedule.due(0));
    schedule.settled(0);
    assert!(!schedule.due(CHECK_EVERY_MS - 1));
    assert!(schedule.due(CHECK_EVERY_MS + SPREAD_MS));
    let first = |seed| {
        let mut schedule = Schedule::new(seed);
        schedule.settled(0);
        (0..SPREAD_MS).step_by(1_000).find(|extra| schedule.due(CHECK_EVERY_MS + extra))
    };
    assert_ne!(first(1), first(2), "duas instalações não verificam juntas");
}

#[test]
fn falhas_seguidas_esperam_cada_vez_mais_e_uma_resposta_nao_zera_a_espera() {
    let mut schedule = Schedule::new(1);
    for wait in [1, 5, 15, 60] {
        schedule.failed(0);
        assert!(!schedule.due(wait * MINUTE - 1), "{wait}");
        assert!(schedule.due(wait * MINUTE), "{wait}");
        // O manifesto respondeu, mas o download vai falhar de novo.
        schedule.answered(0);
    }
    schedule.failed(0);
    assert!(!schedule.due(CHECK_EVERY_MS - 1));
    schedule.settled(0);
    schedule.failed(0);
    assert!(schedule.due(MINUTE));
}

#[test]
fn a_volta_da_rede_antecipa_so_depois_de_uma_falha() {
    let mut schedule = Schedule::new(1);
    schedule.settled(0);
    schedule.network(false, 10);
    schedule.network(true, 20);
    assert!(!schedule.due(20));
    schedule.failed(20);
    schedule.network(true, 30);
    assert!(!schedule.due(30), "a rede não chegou a cair");
    schedule.network(false, 40);
    schedule.network(true, 50);
    assert!(schedule.due(50));
}

#[test]
fn pedido_manual_nao_espera_o_periodo_e_segura_cliques_repetidos() {
    let mut schedule = Schedule::new(1);
    schedule.settled(0);
    assert!(schedule.manual(100) && schedule.due(100));
    assert!(!schedule.manual(100 + MANUAL_GAP_MS - 1));
    assert!(schedule.manual(100 + MANUAL_GAP_MS));
}
