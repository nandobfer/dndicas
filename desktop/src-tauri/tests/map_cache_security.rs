//! O que fica no disco, chaves e argumentos fora do contrato.

mod cache_support;

use std::fs;

use cache_support::*;
use dndicas_desktop::{
    cache::{folder, Address, Header, Key, Target, MAX_FILE},
    contracts::Refusal,
    scope::AppScope,
};

#[test]
fn a_pasta_sozinha_nao_revela_mapa_conta_campanha_nem_chave() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "cena-secreta:image", "\"1\"", MAP).unwrap();
    for path in fs::read_dir(&lab.folder).unwrap().map(|file| file.unwrap().path()) {
        let name = path.file_name().unwrap().to_str().unwrap().to_owned();
        let text = name + &String::from_utf8_lossy(&fs::read(path).unwrap());
        for secret in ["conteudo", "\"ana\"", "mesa", "player", "cena-secreta", KEY] {
            assert!(!text.contains(secret), "{secret}");
        }
    }
}

#[test]
fn outra_chave_nao_abre_o_arquivo() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "cena:image", "\"1\"", MAP).unwrap();
    assert_eq!(cache.read(&at("cena:image"), "\"1\"", OTHER_KEY), Err(Refusal::Failed));
}

#[test]
fn o_arquivo_de_um_lugar_nao_serve_em_outro() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a:image", "\"1\"", MAP).unwrap();
    let a = lab.files().remove(0);
    save(&cache, "b:image", "\"1\"", MAP).unwrap();
    let b = lab.files().into_iter().find(|file| *file != a).unwrap();
    fs::copy(a, b).unwrap();
    assert_eq!(cache.read(&at("b:image"), "\"1\"", KEY), Err(Refusal::Failed));
}

#[test]
fn argumento_fora_do_formato_e_recusado() {
    let lab = Lab::new();
    let cache = lab.open();
    for slot in ["", "../segredo", "a/b", "a\\b", "C:\\x y", &"a".repeat(161)] {
        assert_eq!(cache.find(&at(slot)), Err(Refusal::Invalid), "{slot}");
    }
    for key in ["", "AQ==", "não", &KEY[1..]] {
        assert!(Key::parse(key).is_none());
        assert_eq!(cache.read(&at("a"), "\"1\"", key), Err(Refusal::Invalid));
    }
    let generation = cache.find(&at("a")).unwrap().generation;
    for tag in ["", "com espaço", "linha\n", &"x".repeat(201)] {
        assert_eq!(cache.write(header("a", tag, generation), MAP.to_vec()), Err(Refusal::Invalid));
    }
    assert_eq!(cache.write(header("a", "\"1\"", generation), Vec::new()), Err(Refusal::Invalid));
    assert_eq!(cache.write(header("a", "\"1\"", generation), vec![0; MAX_FILE as usize + 1]), Err(Refusal::Invalid));
    assert_eq!(cache.forget(&Target::Campaign { campaign: "../x".into() }), Err(Refusal::Invalid));
}

#[test]
fn os_formatos_da_pagina_sao_estritos() {
    let at = r#"{"account":"ana","campaign":"mesa","access":"player:1","slot":"a:image"}"#;
    assert!(serde_json::from_str::<Address>(at).unwrap().valid());
    assert!(serde_json::from_str::<Address>(&at.replacen('{', r#"{"folder":"C:\\","#, 1)).is_err());
    let header = format!(r#"{{"at":{at},"tag":"\"1\"","key":"{KEY}","generation":1}}"#);
    assert!(serde_json::from_str::<Header>(&header).is_ok());
    assert!(serde_json::from_str::<Header>(&header.replacen('{', r#"{"path":"x","#, 1)).is_err());
    for (raw, valid) in [
        (r#"{"kind":"campaign","campaign":"mesa"}"#, true),
        (r#"{"kind":"others","account":"ana"}"#, true),
        (r#"{"kind":"slot","account":"ana","campaign":"mesa","slot":"a:image"}"#, true),
        (r#"{"kind":"folder","path":"C:\\"}"#, false),
        (r#"{"kind":"campaign"}"#, false),
    ] {
        assert_eq!(serde_json::from_str::<Target>(raw).is_ok(), valid, "{raw}");
    }
}

#[test]
fn cada_endereco_de_site_tem_a_propria_pasta() {
    let base = std::path::Path::new("dados");
    let of = |url| folder(base, &AppScope::parse(url).unwrap());
    assert_ne!(of("https://dndicas.com.br"), of("https://teste.dndicas.com.br"));
    assert!(of("https://dndicas.com.br").starts_with("dados/mapas"));
    assert!(!of("https://dndicas.com.br").to_str().unwrap().contains("dndicas"));
}
