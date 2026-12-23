//! Самоподписанный сертификат для HTTPS: браузеру на телефоне нужен
//! защищенный контекст для микрофона и SharedArrayBuffer. Сертификат
//! перевыпускается, когда меняется набор IP машины (переезд в другую сеть).

use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc::{self, UnboundedReceiver, UnboundedSender};
use tokio_rustls::rustls::ServerConfig;
use tokio_rustls::server::TlsStream;
use tokio_rustls::TlsAcceptor;

use super::config::WebConfig;

const TLS_DIR: &str = "web-tls";
const CERT_FILE: &str = "tls-cert.pem";
const KEY_FILE: &str = "tls-key.pem";
/// Сколько ждем завершения TLS-рукопожатия, прежде чем бросить соединение.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);

/// Готовит TLS-акцептор: выпускает или переиспользует сертификат с SAN для
/// текущих адресов машины. Второй элемент - отсортированный список IP, для
/// которых выпущен сертификат (его сохраняем в конфиг, чтобы не перевыпускать зря).
pub fn prepare(
    data_dir: &Path,
    config: &WebConfig,
    addresses: &[String],
) -> Result<(TlsAcceptor, Vec<String>), String> {
    let tls_dir = data_dir.join(TLS_DIR);
    std::fs::create_dir_all(&tls_dir).map_err(|error| error.to_string())?;
    let cert_path = tls_dir.join(CERT_FILE);
    let key_path = tls_dir.join(KEY_FILE);
    // Адреса приходят в порядке приоритета сети, а в конфиге лежат
    // отсортированными: сравниваем множества, иначе при нескольких
    // интерфейсах сертификат перевыпускался бы при каждом запуске.
    let stored_ips = sorted_unique(&config.tls_ips);
    let expected_ips = sorted_unique(addresses);
    let up_to_date = stored_ips == expected_ips && cert_path.is_file() && key_path.is_file();
    if !up_to_date {
        let (cert_pem, key_pem) = generate(&expected_ips)?;
        std::fs::write(&cert_path, cert_pem).map_err(|error| error.to_string())?;
        std::fs::write(&key_path, key_pem).map_err(|error| error.to_string())?;
    }
    let server_config = load_server_config(&cert_path, &key_path)?;
    Ok((TlsAcceptor::from(Arc::new(server_config)), expected_ips))
}

fn sorted_unique(addresses: &[String]) -> Vec<String> {
    let mut sorted = addresses.to_vec();
    sorted.sort();
    sorted.dedup();
    sorted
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
/// Рукопожатия идут в отдельных задачах с таймаутом: молчащий или чужой
/// клиент не блокирует прием остальных соединений. Сам TCP-листенер живет
/// здесь же, поэтому остановка сервера освобождает порт.
pub struct TlsListener {
    tcp: TcpListener,
    acceptor: TlsAcceptor,
    sender: UnboundedSender<(TlsStream<TcpStream>, SocketAddr)>,
    incoming: UnboundedReceiver<(TlsStream<TcpStream>, SocketAddr)>,
}

impl TlsListener {
    pub fn new(tcp: TcpListener, acceptor: TlsAcceptor) -> Self {
        let (sender, incoming) = mpsc::unbounded_channel();
        Self { tcp, acceptor, sender, incoming }
    }
}

impl axum::serve::Listener for TlsListener {
    type Io = TlsStream<TcpStream>;
    type Addr = SocketAddr;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            tokio::select! {
                Some(connection) = self.incoming.recv() => return connection,
                accepted = self.tcp.accept() => {
                    let Ok((stream, addr)) = accepted else {
                        // Временная ошибка accept (например, кончились дескрипторы):
                        // даем системе передышку и слушаем дальше.
                        tokio::time::sleep(Duration::from_millis(50)).await;
                        continue;
                    };
                    let acceptor = self.acceptor.clone();
                    let sender = self.sender.clone();
                    tokio::spawn(async move {
                        if let Ok(Ok(tls)) =
                            tokio::time::timeout(HANDSHAKE_TIMEOUT, acceptor.accept(stream)).await
                        {
                            let _ = sender.send((tls, addr));
                        }
                    });
                }
            }
        }
    }

    fn local_addr(&self) -> std::io::Result<Self::Addr> {
        self.tcp.local_addr()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn certificate_survives_address_order_change() {
        let dir = std::env::temp_dir().join(format!("onto-tls-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let addresses = vec!["192.168.0.10".to_string(), "10.0.0.5".to_string()];
        let (_, stored_ips) = prepare(&dir, &WebConfig::default(), &addresses).unwrap();
        assert_eq!(stored_ips, vec!["10.0.0.5", "192.168.0.10"]);
        let cert_before = std::fs::read(dir.join(TLS_DIR).join(CERT_FILE)).unwrap();

        let mut config = WebConfig::default();
        config.tls_ips = stored_ips.clone();
        // Тот же набор адресов, но в порядке приоритета сети.
        let reordered = vec!["10.0.0.5".to_string(), "192.168.0.10".to_string()];
        let (_, stored_again) = prepare(&dir, &config, &reordered).unwrap();
        let cert_after = std::fs::read(dir.join(TLS_DIR).join(CERT_FILE)).unwrap();

        assert_eq!(stored_again, stored_ips);
        assert_eq!(cert_before, cert_after);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
