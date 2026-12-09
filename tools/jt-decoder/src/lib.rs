//! Minimal in-memory JT -> GLB bridge. No filesystem, network, JS or WASI imports.
use std::path::Path;
use std::sync::Mutex;
use ferrojt::{jt::JtFile, Format};

static INPUT: Mutex<Vec<u8>> = Mutex::new(Vec::new());
static OUTPUT: Mutex<Vec<u8>> = Mutex::new(Vec::new());
static METADATA: Mutex<Vec<u8>> = Mutex::new(Vec::new());

pub fn decode(data: &[u8]) -> Result<(Vec<u8>, Vec<u8>), String> {
    if data.len() > 100 * 1024 * 1024 { return Err("JT input exceeds 100 MB.".into()); }
    let file = JtFile::read(Path::new("import.jt"), data).map_err(|e| e.to_string())?;
    if let Some(graph)=&file.lsg {
        let external: Vec<_>=graph.nodes.iter().enumerate().filter_map(|(i,n)| {
            if Some(i)==graph.root { return None; }
            if let ferrojt::jt::Node::Partition(p)=&n.node {
                if p.children.is_empty() && p.file_name.to_lowercase().ends_with(".jt") { return Some(p.file_name.clone()); }
            }
            None
        }).collect();
        if !external.is_empty() { return Err(format!("JT assembly references {} external part files. This build requires a monolithic JT with embedded tessellation.",external.len())); }
    }
    let model = file.to_model_unfiltered();
    let nodes = file.lsg.as_ref().map(|g| g.nodes.len()).unwrap_or(0);
    let metadata = serde_json::to_vec(&serde_json::json!({
        "version": file.header.version_text(),
        "nodes": nodes,
        "meshes": model.meshes.len(),
        "triangles": model.triangle_count(),
        "names": model.nodes.iter().map(|n| &n.name).collect::<Vec<_>>(),
        "properties": model.nodes.iter().map(|n| &n.extras).collect::<Vec<_>>(),
    })).map_err(|e|e.to_string())?;
    if model.meshes.is_empty() || model.triangle_count() == 0 {
        return Err(format!("JT {} contained no decoded tessellation. It may use an unsupported codec, external part files, or B-Rep-only geometry.", file.header.version_text()));
    }
    if model.triangle_count() > 5_000_000 { return Err("Decoded JT exceeds 5 million triangles.".into()); }
    let glb = ferrojt::export::to_format(Format::Glb, &model).map_err(|e|e.to_string())?;
    Ok((glb, metadata))
}

// JS writes into INPUT only between calls. All decoding happens in a dedicated
// Web Worker; pointers remain valid until the next resize/convert call.
#[unsafe(no_mangle)]
pub extern "C" fn input_resize(len: u32) -> *mut u8 {
    if len > 100 * 1024 * 1024 { return std::ptr::null_mut(); }
    let mut input=INPUT.lock().unwrap(); input.resize(len as usize, 0); input.as_mut_ptr()
}
#[unsafe(no_mangle)]
pub extern "C" fn convert() -> u32 {
    let input=INPUT.lock().unwrap();
    match decode(&input) {
        Ok((bytes, metadata)) => {
            *OUTPUT.lock().unwrap()=bytes; *METADATA.lock().unwrap()=metadata; 0
        },
        Err(error) => {
            *OUTPUT.lock().unwrap()=error.into_bytes(); METADATA.lock().unwrap().clear(); 1
        }
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn result_ptr() -> *const u8 { OUTPUT.lock().unwrap().as_ptr() }
#[unsafe(no_mangle)]
pub extern "C" fn result_len() -> u32 { OUTPUT.lock().unwrap().len() as u32 }
#[unsafe(no_mangle)]
pub extern "C" fn metadata_ptr() -> *const u8 { METADATA.lock().unwrap().as_ptr() }
#[unsafe(no_mangle)]
pub extern "C" fn metadata_len() -> u32 { METADATA.lock().unwrap().len() as u32 }
