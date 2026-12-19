fn main() {
    // Иконки вшиваются в ресурсы exe: объявляем их зависимостями сборки.
    // Иначе инкрементальная сборка cargo не замечает изменение icon.ico
    // и в exe остается старая иконка.
    println!("cargo:rerun-if-changed=icons");
    println!("cargo:rerun-if-changed=tauri.conf.json");
    tauri_build::build()
}
