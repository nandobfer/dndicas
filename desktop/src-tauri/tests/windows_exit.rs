use dndicas_desktop::windows::exit::{Decision, ExitGate, Next, ANSWER_MS};

#[test]
fn sem_auxiliares_fecha_na_hora() {
    assert_eq!(ExitGate::default().requested(0, 0), Next::Close);
}

#[test]
fn com_auxiliares_so_fecha_depois_da_pagina_e_uma_vez() {
    let mut gate = ExitGate::default();
    assert!(!gate.answered(Decision::Leave), "ninguém pediu para sair");
    assert_eq!(gate.requested(2, 0), Next::AskPage);
    assert!(gate.answered(Decision::Leave));
    assert_eq!(gate.requested(2, 1), Next::Close);
    assert_eq!(gate.requested(2, 2), Next::AskPage, "a saída cancelada depois precisa de nova conferência");
}

#[test]
fn a_pergunta_na_tela_nao_tem_prazo() {
    let mut gate = ExitGate::default();
    gate.requested(1, 0);
    gate.answered(Decision::Wait);
    assert_eq!(gate.requested(1, ANSWER_MS * 100), Next::Hold);
    gate.answered(Decision::Stay);
    assert_eq!(gate.requested(1, ANSWER_MS * 101), Next::AskPage);
}

#[test]
fn pagina_que_nao_responde_nao_prende_o_aplicativo() {
    let mut gate = ExitGate::default();
    assert_eq!(gate.requested(1, 0), Next::AskPage);
    assert_eq!(gate.requested(1, ANSWER_MS - 1), Next::AskPage);
    assert_eq!(gate.requested(1, ANSWER_MS), Next::Close);
    gate.requested(1, 0);
    gate.answered(Decision::Wait);
    gate.page_gone();
    assert_eq!(gate.requested(1, 1), Next::AskPage);
}
