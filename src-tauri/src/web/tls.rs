//! Самоподписанный сертификат для HTTPS: браузеру на телефоне нужен
//! защищенный контекст для микрофона и SharedArrayBuffer. Сертификат
//! перевыпускается, когда меняется набор IP машины (переезд в другую сеть).

use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;

use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::rustls::ServerConfig;
use tokio_rustls::server::TlsStream;
use tokio_rustls::TlsAcceptor;

use super::config::WebConfig;

const TLS_DIR: &str = "web-tls";
const CERT_FILE: &str = "tls-cert.pem";
const KEY_FILE: &str = "tls-key.pem";

/// Готовит TLS-акцептор: выпускает или переиспользует сертификат с SAN для
/// текущих адресов машины. Второй элемент - список IP, для которых выпущен
/// сертификат (его сохраняем в конфиг, чтобы не перевыпускать зря).
pub fn prepare(
    data_dir: &Path,
    config: &WebConfig,
    addresses: &[String],
) -> Result<(TlsAcceptor, Vec<String>), String> {
    let tls_dir = data_dir.join(TLS_DIR);
    std::fs::create_dir_all(&tls_dir).map_err(|error| error.to_string())?;
    let cert_path = tls_dir.join(CERT_FILE);
    let key_path = tls_dir.join(KEY_FILE);
    let mut tls_ips = config.tls_ips.clone();
    tls_ips.sort();
    tls_ips.dedup();
    let up_to_date = tls_ips == addresses && cert_path.is_file() && key_path.is_file();
    if !up_to_date {
        let (cert_pem, key_pem) = generate(addresses)?;
        std::fs::write(&cert_path, cert_pem).map_err(|error| error.to_string())?;
        std::fs::write(&key_path, key_pem).map_err(|error| error.to_string())?;
        tls_ips = addresses.to_vec();
    }
    let server_config = load_server_config(&cert_path, &key_path)?;
    Ok((TlsAcceptor::from(Arc::new(server_config)), tls_ips))
}

/// Выпускает самоподписанный сертификат: localhost и все адреса машины.
fn generate(addresses: &[String]) -> Result<(String, String), String> {
    let mut names: Vec<String> = vec!["localhost".to_string(), "127.0.0.1".to_string()];
    names.extend(addresses.iter().cloned());
    let certified = rcgen::generate_simple_self_signed(names)
        .map_err(|error| format!("Не удалось выпустить сертификат: {error}"))?;
    Ok((certified.cert.pem(), certified.key_pair.serialize_pem()))
}

fn load_server_config(cert_path: &Path, key_path: &Path) -> Result<ServerConfig, String> {
    // ring как криптопровайдер rustls выбран сознательно: не требует
    // нативной сборки aws-lc-rs и cmake.
    #[allow(deprecated)]
    let provider = Arc::new(tokio_rustls::rustls::crypto::ring::default_provider());
    let cert_pem = std::fs::read(cert_path).map_err(|error| error.to_string())?;
    let key_pem = std::fs::read(key_path).map_err(|error| error.to_string())?;
    let certs: Vec<_> = rustls_pemfile::certs(&mut cert_pem.as_slice())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    let key = rustls_pemfile::private_key(&mut key_pem.as_slice())
        .map_err(|error| error.to_string())?
        .ok_or("В файле ключа нет закрытого ключа")?;
    ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|error| error.to_string())?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|error| format!("Сертификат не подходит: {error}"))
}

/// TCP-листенер, выполняющий TLS-рукопожатие над каждым соединением.
/// Неудачные рукопожатия (чужой клиент, обрыв) просто отбрасываются,
/// сервер продолжает слушать.
pub struct TlsListener {
    tcp: TcpListener,
    acceptor: TlsAcceptor,
}

impl TlsListener {
    pub fn new(tcp: TcpListener, acceptor: TlsAcceptor) -> Self {
        Self { tcp, acceptor }
    }
}

impl axum::serve::Listener for TlsListener {
    type Io = TlsStream<TcpStream>;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            let Ok((stream, addr)) = self.tcp.accept().await else {
                // Временная ошибка accept (например, кончились дескрипторы):
                // даем системе передышку и слушаем дальше.
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                continue;
            };
            match self.acceptor.accept(stream).await {
                Ok(tls) => return (tls, addr),
                Err(_) => continue,
            }
        }
    }

    fn local_addr(&self) -> std::io::Result<Self::Addr> {
        self.tcp.local_addr()
    }
}
