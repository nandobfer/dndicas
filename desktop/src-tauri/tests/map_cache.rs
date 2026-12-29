//! Guardar, reabrir, trocar e limpar mapas.

mod cache_support;

use cache_support::*;
use dndicas_desktop::{cache::Target, contracts::Refusal};

#[test]
fn reabre_o_mapa_depois_de_reiniciar_o_aplicativo() {
    let lab = Lab::new();
    let cache = lab.open();
    let found = cache.find(&at("cena:image")).unwrap();
    assert_eq!(found.entry, None);
    cache.write(header("cena:image", "\"1\"", found.generation), MAP.to_vec()).unwrap();
    drop(cache);

    let cache = lab.open();
    let entry = cache.find(&at("cena:image")).unwrap().entry.unwrap();
    assert_eq!(entry.tag, "\"1\"");
    assert_eq!(cache.read(&at("cena:image"), "\"1\"", KEY).unwrap(), MAP);
    assert_eq!(cache.status().bytes, entry.bytes);
    assert_eq!(cache.read(&at("cena:image"), "\"2\"", KEY), Err(Refusal::Stale), "outro arquivo não é este");
    assert_eq!(cache.find(&at("cena:thumbnail")).unwrap().entry, None, "a miniatura não responde pelo original");
}

#[test]
fn a_revisao_nova_substitui_a_anterior_e_a_repetida_nao_grava_de_novo() {
    let lab = Lab::new();
    let cache = lab.open();
    for tag in ["\"1\"", "\"2\"", "\"2\""] {
        save(&cache, "cena:image", tag, MAP).unwrap();
    }
    let status = cache.status();
    assert_eq!((status.files, status.discards.replaced, lab.files().len()), (1, 1, 1));
    assert_eq!(cache.find(&at("cena:image")).unwrap().entry.unwrap().tag, "\"2\"");
}

#[test]
fn a_limpeza_apaga_tudo_e_vence_a_gravacao_em_curso() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a:image", "\"1\"", MAP).unwrap();
    let generation = cache.find(&at("b:image")).unwrap().generation;
    let staged = cache.stage(header("b:image", "\"2\"", generation), MAP.to_vec()).unwrap().unwrap();
    let status = cache.clear();
    assert_eq!((status.files, status.bytes, status.pending, status.discards.cleared), (0, 0, 0, 1));
    assert_eq!(cache.commit(staged), Err(Refusal::Stale));
    assert_eq!(cache.write(header("c:image", "\"3\"", generation), MAP.to_vec()), Err(Refusal::Stale));
    assert!(lab.files().is_empty());
    assert_eq!(cache.status().late, 2);
    // Depois da limpeza, uma consulta nova volta a guardar.
    save(&cache, "b:image", "\"2\"", MAP).unwrap();
}

#[test]
fn outra_conta_ou_outro_acesso_nao_encontra_nada_do_anterior() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "cena:image", "\"1\"", MAP).unwrap();
    let before = cache.find(&at("outra:image")).unwrap().generation;
    let promoted = dndicas_desktop::cache::Address { access: "owner:1".into(), ..at("cena:image") };
    let found = cache.find(&promoted).unwrap();
    assert_eq!(found.entry, None);
    assert!(found.generation > before);
    // Voltar ao acesso antigo também não: o arquivo já saiu, e a gravação dele não vale mais.
    assert_eq!(cache.find(&at("cena:image")).unwrap().entry, None);
    assert_eq!(cache.write(header("outra:image", "\"2\"", before), MAP.to_vec()), Err(Refusal::Stale));

    save(&cache, "cena:image", "\"1\"", MAP).unwrap();
    let other = dndicas_desktop::cache::Address { account: "bia".into(), ..at("cena:image") };
    assert_eq!(cache.find(&other).unwrap().entry, None);
    assert!(lab.files().is_empty());
}

#[test]
fn esquece_so_o_alvo_pedido() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a:image", "\"1\"", MAP).unwrap();
    save(&cache, "b:image", "\"2\"", MAP).unwrap();
    let slot = Target::Slot { account: "ana".into(), campaign: "mesa".into(), slot: "a:image".into() };
    assert_eq!(cache.forget(&slot).unwrap().files, 1);
    assert_eq!(cache.forget(&Target::Campaign { campaign: "outra".into() }).unwrap().files, 1);
    let generation = cache.find(&at("b:image")).unwrap().generation;
    assert_eq!(cache.forget(&Target::Others { account: "ana".into() }).unwrap().files, 1);
    assert_eq!(cache.find(&at("b:image")).unwrap().generation, generation, "a mesma conta não invalida nada");
    assert_eq!(cache.forget(&Target::Others { account: "bia".into() }).unwrap().files, 0);
    save(&cache, "b:image", "\"2\"", MAP).unwrap();
    assert_eq!(cache.forget(&Target::Campaign { campaign: "mesa".into() }).unwrap().files, 0);
}

#[test]
fn a_leitura_atrasada_nao_volta_depois_da_limpeza() {
    let lab = Lab::new();
    let cache = std::sync::Arc::new(lab.open());
    save(&cache, "cena:image", "\"1\"", MAP).unwrap();
    // Com o índice limpo, quem confirmou o acesso antes não lê mais.
    cache.clear();
    assert_eq!(cache.read(&at("cena:image"), "\"1\"", KEY), Err(Refusal::Stale));
}
