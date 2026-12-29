//! Manifesto de atualização. O formato externo é o do Tauri Updater; o que vale é o texto assinado dentro de `dndicas`, que amarra
//! canal, versão, plataforma e pacote. Assim um manifesto adulterado não apresenta um instalador antigo como novo.

use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use semver::Version;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use url::Url;

use super::{channel::Distribution, diagnostics::Failure};

pub const PLATFORM: &str = "windows-x86_64";
pub const MAX_MANIFEST: usize = 128 * 1024;
pub const MAX_PACKAGE: u64 = 300 * 1024 * 1024;
const SCHEMA: u32 = 1;
const MAX_NOTES: usize = 8_000;

#[derive(Deserialize)]
struct Outer {
    version: String,
    notes: String,
    pub_date: String,
    platforms: std::collections::BTreeMap<String, Package>,
    dndicas: Envelope,
}

#[derive(Deserialize)]
struct Package {
    url: String,
    signature: String,
}

#[derive(Deserialize)]
struct Envelope {
    signed: String,
    proof: String,
}

#[derive(Deserialize)]
struct Signed {
    schema: u32,
    channel: String,
    identifier: String,
    platform: String,
    version: String,
    notes: String,
    published: String,
    url: String,
    signature: String,
    size: u64,
    sha256: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Release {
    pub version: Version,
    pub published: String,
    pub notes: String,
    pub url: Url,
    pub size: u64,
    pub sha256: String,
    pub signature: String,
    /// Manifesto já conferido, para o plugin de atualização.
    pub raw: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    Newer(Box<Release>),
    Same,
    /// Manifesto legítimo de uma versão anterior à instalada: nunca é oferecido.
    Older,
}

/// Confere bytes contra uma assinatura e uma chave no formato do Tauri (o texto do minisign em base64).
pub fn verify_signature(bytes: &[u8], signature: &str, key: &str) -> Result<(), Failure> {
    let text = |raw: &str| STANDARD.decode(raw.trim()).ok().and_then(|bytes| String::from_utf8(bytes).ok()).ok_or(Failure::Signature);
    let key = PublicKey::decode(&text(key)?).map_err(|_| Failure::Signature)?;
    let signature = Signature::decode(&text(signature)?).map_err(|_| Failure::Signature)?;
    key.verify(bytes, &signature, false).map_err(|_| Failure::Signature)
}

pub fn read(text: &[u8], distribution: &Distribution, installed: &Version) -> Result<Verdict, Failure> {
    if text.len() > MAX_MANIFEST {
        return Err(Failure::Manifest);
    }
    let raw: serde_json::Value = serde_json::from_slice(text).map_err(|_| Failure::Manifest)?;
    let outer = Outer::deserialize(&raw).map_err(|_| Failure::Manifest)?;
    // Nada do conteúdo é usado antes desta linha.
    verify_signature(outer.dndicas.signed.as_bytes(), &outer.dndicas.proof, &distribution.key)?;
    let signed: Signed = serde_json::from_str(&outer.dndicas.signed).map_err(|_| Failure::Manifest)?;

    if signed.schema != SCHEMA
        || signed.channel != distribution.channel.code()
        || signed.identifier != distribution.channel.identifier()
        || signed.platform != PLATFORM
    {
        return Err(Failure::Incompatible);
    }
    let version = Version::parse(&signed.version).map_err(|_| Failure::Manifest)?;
    if !distribution.channel.accepts(&version) {
        return Err(Failure::Incompatible);
    }
    // O plugin prefere entradas mais específicas: com uma única plataforma, não há outra para ele escolher.
    let package = outer.platforms.get(PLATFORM).filter(|_| outer.platforms.len() == 1).ok_or(Failure::Incompatible)?;
    let expected = distribution.package(&version).ok_or(Failure::Manifest)?;
    if (outer.version, outer.notes, outer.pub_date) != (signed.version, signed.notes.clone(), signed.published.clone())
        || package.url != signed.url
        || package.signature != signed.signature
        || Url::parse(&signed.url).ok().as_ref() != Some(&expected)
    {
        return Err(Failure::Manifest);
    }
    let digest = signed.sha256.len() == 64 && signed.sha256.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'));
    if signed.size == 0 || signed.size > MAX_PACKAGE || !digest || signed.notes.chars().count() > MAX_NOTES || signed.published.len() > 40 {
        return Err(Failure::Manifest);
    }
    Ok(match version.cmp(installed) {
        std::cmp::Ordering::Less => Verdict::Older,
        std::cmp::Ordering::Equal => Verdict::Same,
        std::cmp::Ordering::Greater => Verdict::Newer(Box::new(Release {
            version,
            published: signed.published,
            notes: signed.notes,
            url: expected,
            size: signed.size,
            sha256: signed.sha256,
            signature: signed.signature,
            raw,
        })),
    })
}

impl Release {
    pub fn check_package(&self, bytes: &[u8], key: &str) -> Result<(), Failure> {
        let digest: String = Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect();
        if bytes.len() as u64 != self.size || digest != self.sha256 {
            return Err(Failure::Signature);
        }
        verify_signature(bytes, &self.signature, key)
    }
}
