//! Canal desta instalação: identidade, endereços e versões aceitas. `build.rs` valida a compilação com este mesmo módulo.

use semver::Version;
use url::Url;

const RELEASES: &str = "https://github.com/nandobfer/dndicas/releases/download";
/// Endereços em que o GitHub entrega os arquivos das releases.
const DELIVERY: [&str; 3] = ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"];
const MANIFEST: &str = "atualizacao.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Channel {
    Stable,
    Beta,
    Test,
}

impl Channel {
    pub fn parse(code: &str) -> Option<Self> {
        [Channel::Stable, Channel::Beta, Channel::Test].into_iter().find(|channel| channel.code() == code)
    }

    pub fn code(self) -> &'static str {
        match self {
            Channel::Stable => "estavel",
            Channel::Beta => "beta",
            Channel::Test => "teste",
        }
    }

    pub fn title(self) -> &'static str {
        match self {
            Channel::Stable => "Dndicas Desktop",
            Channel::Beta => "Dndicas Desktop Beta",
            Channel::Test => "Dndicas Desktop (teste)",
        }
    }

    /// Mesmo `identifier` do arquivo de configuração do Tauri deste canal: separa os dados e as instalações.
    pub fn identifier(self) -> &'static str {
        match self {
            Channel::Stable => "br.com.dndicas.desktop",
            Channel::Beta => "br.com.dndicas.desktop.beta",
            Channel::Test => "br.com.dndicas.desktop.teste",
        }
    }

    pub fn accepts(self, version: &Version) -> bool {
        version.build.is_empty()
            && match self {
                Channel::Stable => version.pre.is_empty(),
                Channel::Beta => {
                    version.pre.strip_prefix("beta.").is_some_and(|number| !number.is_empty() && number.bytes().all(|c| c.is_ascii_digit()))
                }
                Channel::Test => true,
            }
    }
}

/// De onde vêm as atualizações. Tudo é fixado na compilação; nada disso vem da página nem do manifesto.
#[derive(Debug, Clone)]
pub struct Distribution {
    pub channel: Channel,
    /// Chave pública no formato do `tauri signer generate`.
    pub key: String,
    pub manifest: Url,
}

impl Distribution {
    /// `Ok(None)`: canal de teste sem atualizador. Os canais públicos exigem a chave e não aceitam outro endereço.
    pub fn parse(channel: &str, key: &str, address: &str) -> Result<Option<Self>, String> {
        let channel = Channel::parse(channel).ok_or("o canal precisa ser estavel, beta ou teste")?;
        let (key, address) = (key.trim(), address.trim());
        if channel == Channel::Test && key.is_empty() && address.is_empty() {
            return Ok(None);
        }
        if key.is_empty() || !key.bytes().all(|c| c.is_ascii_alphanumeric() || b"+/=".contains(&c)) {
            return Err("falta a chave pública de atualização deste canal".into());
        }
        let address = match (channel, address.is_empty()) {
            (Channel::Test, false) => address.to_string(),
            (Channel::Test, true) => return Err("o canal de teste com chave precisa de um endereço de atualização".into()),
            (_, true) => format!("{RELEASES}/desktop-canal-{}/{MANIFEST}", channel.code()),
            (_, false) => return Err("o endereço de atualização só pode ser trocado no canal de teste".into()),
        };
        let manifest = Url::parse(&address).map_err(|error| format!("endereço de atualização inválido: {error}"))?;
        if !safe(&manifest) || !manifest.path().ends_with(&format!("/{MANIFEST}")) {
            return Err(format!("o endereço de atualização precisa ser HTTPS, sem credenciais, e terminar em {MANIFEST}"));
        }
        Ok(Some(Self { channel, key: key.into(), manifest }))
    }

    /// Único endereço aceito para o instalador de uma versão.
    pub fn package(&self, version: &Version) -> Option<Url> {
        let code = self.channel.code();
        let file = format!("dndicas-desktop-{code}-{version}-x64-setup.exe");
        match self.channel {
            Channel::Test => self.manifest.join(&file).ok(),
            _ => Url::parse(&format!("{RELEASES}/desktop-{code}-v{version}/{file}")).ok(),
        }
    }

    pub fn may_redirect(&self, target: &Url) -> bool {
        safe(target)
            && match self.channel {
                Channel::Test => target.origin() == self.manifest.origin(),
                _ => target.port().is_none() && target.host_str().is_some_and(|host| DELIVERY.contains(&host)),
            }
    }
}

fn safe(url: &Url) -> bool {
    url.scheme() == "https" && url.domain().is_some() && url.username().is_empty() && url.password().is_none()
}
