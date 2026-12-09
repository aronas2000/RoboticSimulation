fn main() {
    let args: Vec<String> = std::env::args().collect();
    let input=std::fs::read(&args[1]).expect("Read input");
    match robotic_jt_decoder::decode(&input) {
        Ok((glb,meta))=>{
            println!("{}",String::from_utf8_lossy(&meta));
            if let Some(output)=args.get(2) { std::fs::write(output,glb).unwrap(); }
        },
        Err(e)=>{ eprintln!("{}",e); std::process::exit(1); }
    }
}
