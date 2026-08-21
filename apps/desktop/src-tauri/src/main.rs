// Windows: sem esta linha o app abre um console preto atrás da janela em builds de release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    filecity_lib::run()
}
