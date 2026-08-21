// FILECITY — backend nativo.
//
// NÃO COMPILADO NEM TESTADO. Foi escrito sem toolchain Rust disponível; espere ajustes de
// versão de crate na primeira compilação. O que está garantido é o desenho, não a sintaxe.
//
// Responsabilidade deste lado: ler o disco rápido e SEM OPINIÃO. Toda decisão sobre o que é
// projeto, o que vira prédio e como o mundo é montado mora no TypeScript (platform/classify.ts).
// Isso é deliberado: regra de apresentação muda toda semana, e recompilar binário nativo a
// cada ajuste de heurística mataria o ritmo. O Rust só entrega caminho, tamanho e data.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

/// Lote de arquivos emitido para o front. Lotes grandes demais travam a UI ao desserializar;
/// pequenos demais desperdiçam viagens de IPC. 2000 foi escolhido nessa faixa.
const BATCH_SIZE: usize = 2000;

/// Profundidade máxima. Protege contra junções/symlinks circulares do Windows, que existem de
/// verdade em `C:\Users\<user>\Application Data` e derrubariam a varredura em recursão infinita.
const MAX_DEPTH: usize = 24;

#[derive(Serialize, Clone)]
pub struct Volume {
    /// raiz normalizada: "C:", "D:"
    id: String,
    label: String,
    mount_point: String,
    kind: String,
    total_bytes: u64,
    free_bytes: u64,
}

#[derive(Serialize, Clone)]
pub struct ScannedFile {
    /// caminho relativo à raiz do volume, sempre com '/' — o front nunca vê barra invertida
    path: String,
    size_bytes: u64,
    /// epoch em milissegundos
    modified_ms: u64,
}

#[derive(Serialize, Clone)]
pub struct ScanBatch {
    volume_id: String,
    files: Vec<ScannedFile>,
    /// total acumulado desde o início desta varredura
    total_so_far: usize,
    done: bool,
}

pub struct ScanControl {
    cancelled: Arc<AtomicBool>,
}

impl Default for ScanControl {
    fn default() -> Self {
        Self { cancelled: Arc::new(AtomicBool::new(false)) }
    }
}

/// Pastas nunca visitadas. Repete a lista do TypeScript de propósito: filtrar aqui evita
/// varrer e serializar centenas de milhares de entradas que seriam descartadas do outro lado.
/// Duplicação consciente — a lista do TS continua sendo a autoridade para o que é exibido.
const SKIP_DIRS: &[&str] = &[
    "node_modules", ".git", ".svn", ".hg", "target", "dist", "build",
    "__pycache__", ".venv", "venv", ".cache", ".next", "vendor",
    // Específicos do Windows: ruído puro ou risco de recursão.
    "$Recycle.Bin", "System Volume Information", "Windows.old",
    "WinSxS", "Temp", "AppData\\Local\\Temp",
];

fn should_skip(name: &str) -> bool {
    SKIP_DIRS.iter().any(|s| s.eq_ignore_ascii_case(name))
}

#[tauri::command]
pub fn list_volumes() -> Vec<Volume> {
    use sysinfo::Disks;

    let disks = Disks::new_with_refreshed_list();
    let mut out = Vec::new();

    for disk in disks.list() {
        let mount = disk.mount_point().to_string_lossy().to_string();
        // "C:\\" -> "C:" — o id é o que o TypeScript usa como territoryId.
        let id = mount.trim_end_matches(['\\', '/']).to_string();
        let name = disk.name().to_string_lossy().to_string();

        out.push(Volume {
            label: if name.is_empty() { id.clone() } else { name },
            id,
            mount_point: mount,
            kind: if disk.is_removable() { "removable".into() } else { "fixed".into() },
            total_bytes: disk.total_space(),
            free_bytes: disk.available_space(),
        });
    }

    out
}

fn modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn walk(
    root: &Path,
    dir: &Path,
    depth: usize,
    buffer: &mut Vec<ScannedFile>,
    total: &mut usize,
    volume_id: &str,
    app: &AppHandle,
    cancelled: &AtomicBool,
) {
    if depth > MAX_DEPTH || cancelled.load(Ordering::Relaxed) {
        return;
    }

    // Pasta sem permissão é rotina no Windows (System Volume Information, perfis de outros
    // usuários). Ignorar e seguir — abortar a varredura inteira por uma pasta seria pior.
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };

    let mut subdirs: Vec<PathBuf> = Vec::new();

    for entry in entries.flatten() {
        if cancelled.load(Ordering::Relaxed) {
            return;
        }

        let name = entry.file_name().to_string_lossy().to_string();

        // symlink_metadata: NÃO segue links. Seguir é o que transforma uma junção do Windows
        // apontando para um ancestral em recursão infinita.
        let meta = match entry.path().symlink_metadata() {
            Ok(meta) => meta,
            Err(_) => continue,
        };

        if meta.file_type().is_symlink() {
            continue;
        }

        if meta.is_dir() {
            if !should_skip(&name) {
                subdirs.push(entry.path());
            }
            continue;
        }

        let relative = entry
            .path()
            .strip_prefix(root)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();

        if relative.is_empty() {
            continue;
        }

        buffer.push(ScannedFile {
            path: relative,
            size_bytes: meta.len(),
            modified_ms: modified_ms(&meta),
        });
        *total += 1;

        if buffer.len() >= BATCH_SIZE {
            let batch = ScanBatch {
                volume_id: volume_id.to_string(),
                files: std::mem::take(buffer),
                total_so_far: *total,
                done: false,
            };
            let _ = app.emit("filecity://scan-batch", batch);
        }
    }

    for subdir in subdirs {
        walk(root, &subdir, depth + 1, buffer, total, volume_id, app, cancelled);
    }
}

/// Varre um volume e emite lotes por evento.
///
/// Streaming e não retorno único porque a varredura de um disco inteiro leva minutos: um
/// comando que só responde no fim deixaria a tela vazia todo esse tempo. Com lotes, a cidade
/// cresce enquanto o disco é lido.
#[tauri::command]
pub async fn scan_volume(
    app: AppHandle,
    control: State<'_, ScanControl>,
    volume_id: String,
    mount_point: String,
) -> Result<(), String> {
    control.cancelled.store(false, Ordering::Relaxed);
    let cancelled = control.cancelled.clone();

    let root = PathBuf::from(&mount_point);
    if !root.exists() {
        return Err(format!("volume não encontrado: {mount_point}"));
    }

    // Thread separada: a varredura é I/O bloqueante e seguraria o runtime async do Tauri,
    // congelando a janela inteira enquanto lê o disco.
    let handle = std::thread::spawn(move || {
        let mut buffer: Vec<ScannedFile> = Vec::with_capacity(BATCH_SIZE);
        let mut total: usize = 0;

        walk(&root, &root.clone(), 0, &mut buffer, &mut total, &volume_id, &app, &cancelled);

        let _ = app.emit(
            "filecity://scan-batch",
            ScanBatch { volume_id, files: buffer, total_so_far: total, done: true },
        );
    });

    handle.join().map_err(|_| "varredura falhou".to_string())
}

#[tauri::command]
pub fn cancel_scan(control: State<'_, ScanControl>) {
    control.cancelled.store(true, Ordering::Relaxed);
}

/// Abre o arquivo ou pasta no explorador do sistema. É o que fecha o ciclo: ver o arquivo na
/// cidade e conseguir chegar nele.
#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .args(["/select,", &path.replace('/', "\\")])
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("disponível apenas no Windows".into())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ScanControl::default())
        .invoke_handler(tauri::generate_handler![
            list_volumes,
            scan_volume,
            cancel_scan,
            reveal_in_explorer
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o FileCity");
}
