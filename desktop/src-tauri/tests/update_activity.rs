use dndicas_desktop::{
    contracts::Refusal,
    update::activity::{download_holds, exit_holds, Activity, Hold, Holds, FRESH_MS, MAX_HOLDS},
};

fn open() -> (Activity, u64) {
    let mut activity = Activity::default();
    activity.navigated();
    activity.committed();
    let page = activity.page().unwrap();
    (activity, page)
}

#[test]
fn sem_informacao_atual_a_resposta_e_nao() {
    let (mut activity, page) = open();
    assert_eq!(activity.holds(0), Holds::from([Hold::Unknown]));
    activity.report(0, page, None, false, vec![]).unwrap();
    assert!(activity.holds(FRESH_MS - 1).is_empty());
    assert_eq!(activity.holds(FRESH_MS), Holds::from([Hold::Unknown]));
}

#[test]
fn varias_atividades_convivem() {
    let (mut activity, page) = open();
    activity.report(0, page, None, false, vec![Hold::Table, Hold::Call, Hold::Call]).unwrap();
    assert_eq!(activity.holds(0), Holds::from([Hold::Table, Hold::Call]));
    activity.report(1, page, None, false, vec![Hold::Table]).unwrap();
    assert_eq!(activity.holds(1), Holds::from([Hold::Table]));
}

#[test]
fn navegar_apaga_o_que_se_sabia_e_recusa_a_pagina_anterior() {
    let (mut activity, page) = open();
    activity.report(0, page, None, false, vec![]).unwrap();
    activity.navigated();
    assert_eq!((activity.page(), activity.holds(0)), (None, Holds::from([Hold::Navigating])));
    assert_eq!(activity.report(0, page, None, false, vec![]), Err(Refusal::Stale));
    activity.committed();
    assert_eq!(activity.report(0, page, None, false, vec![]), Err(Refusal::Stale), "resposta atrasada da página anterior");
    assert_eq!(activity.holds(0), Holds::from([Hold::Unknown]));
}

#[test]
fn download_devolve_a_palavra_a_pagina_e_navegacao_antiga_nao() {
    let (mut activity, _) = open();
    activity.navigated();
    activity.identified(5);
    activity.completed(4);
    assert_eq!(activity.page(), None);
    activity.completed(5);
    let page = activity.page().unwrap();
    assert_eq!(activity.report(0, page, None, false, vec![]), Ok(()));
}

#[test]
fn a_confirmacao_final_precisa_ser_a_pedida_agora() {
    let (mut activity, page) = open();
    let first = activity.ask();
    let second = activity.ask();
    activity.report(0, page, None, false, vec![]).unwrap();
    activity.report(0, page, Some(first), false, vec![]).unwrap();
    assert!(!activity.answered(second));
    activity.report(0, page, Some(second), false, vec![]).unwrap();
    assert!(activity.answered(second));
}

#[test]
fn categoria_nova_do_site_ainda_impede_e_a_lista_tem_limite() {
    let holds: Vec<Hold> = serde_json::from_str(r#"["play-queue","futura","unknown"]"#).unwrap();
    assert_eq!(holds, [Hold::PlayQueue, Hold::Editing, Hold::Editing]);
    let (mut activity, page) = open();
    assert_eq!(activity.report(0, page, None, false, vec![Hold::Table; MAX_HOLDS + 1]), Err(Refusal::Invalid));
}

#[test]
fn mesa_nao_segura_o_download_e_rede_nao_segura_a_saida() {
    let holds = Holds::from([Hold::Table, Hold::Sheet, Hold::Metered]);
    assert_eq!(download_holds(&holds, false), Holds::from([Hold::Metered]));
    assert!(download_holds(&holds, true).is_empty());
    assert_eq!(exit_holds(&holds), Holds::from([Hold::Table, Hold::Sheet]));
    for hold in [Hold::Call, Hold::Unknown, Hold::Navigating] {
        assert!(!download_holds(&Holds::from([hold]), true).is_empty());
        assert!(!exit_holds(&Holds::from([hold])).is_empty());
    }
}

#[test]
fn com_a_janela_parada_so_vale_a_pagina_que_confirma_que_parou() {
    let (mut activity, page) = open();
    activity.report(0, page, None, false, vec![]).unwrap();
    activity.freeze(true);
    let unknown = Holds::from([Hold::Unknown]);
    assert_eq!(activity.holds(0), unknown, "o que ela disse antes de parar não vale");
    // Um site que responde à pergunta, mas não conhece o bloqueio.
    let probe = activity.ask();
    activity.report(1, page, Some(probe), false, vec![]).unwrap();
    assert!(activity.answered(probe));
    assert_eq!(activity.holds(1), unknown);
    activity.report(2, page, Some(probe), true, vec![]).unwrap();
    assert!(activity.holds(2).is_empty());
    activity.report(3, page, None, true, vec![Hold::Editing]).unwrap();
    assert_eq!(activity.holds(3), Holds::from([Hold::Editing]));
    activity.freeze(false);
    activity.report(4, page, None, false, vec![]).unwrap();
    assert!(activity.holds(4).is_empty());
}
