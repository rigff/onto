// В релизе окно консоли не показываем.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    onto_lib::run()
}
