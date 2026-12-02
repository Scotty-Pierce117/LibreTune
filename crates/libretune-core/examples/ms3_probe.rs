//! Read-only serial probe for MS2/MS3 (and any other INI-driven ECU).
//!
//! The desktop UI is a heavy way to answer "does the handshake and a page read
//! work?", and on a car it is also an awkward one. This example loads the same
//! INI the app uses, speaks the same protocol code, and only ever *reads*:
//! handshake, one full page read per page, and one realtime fetch. It sends no
//! writes and no burns.
//!
//! Usage:
//!   cargo run -p libretune-core --example ms3_probe -- <INI> <PORT> [BAUD]
//!
//! Example:
//!   cargo run -p libretune-core --example ms3_probe -- \
//!     "$env:USERPROFILE/Documents/LibreTuneProjects/SPTuner_RevB/projectCfg/definition.ini" COM6

use libretune_core::ini::EcuDefinition;
use libretune_core::protocol::{Connection, ConnectionConfig};

fn hex_head(data: &[u8], n: usize) -> String {
    data.iter()
        .take(n)
        .map(|b| format!("{b:02x}"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn main() {
    let mut args = std::env::args().skip(1);
    let ini = args.next().expect("usage: ms3_probe <INI> <PORT> [BAUD]");
    let port = args.next().expect("usage: ms3_probe <INI> <PORT> [BAUD]");
    let baud: u32 = args
        .next()
        .map(|b| b.parse().expect("baud must be a number"))
        .unwrap_or(115200);

    println!("INI:        {ini}");
    let def = EcuDefinition::from_file(&ini).expect("parse INI");

    println!("signature:  {:?}", def.signature);
    println!("ecu type:   {:?}", def.ecu_type);
    println!("endianness: {:?}", def.endianness);
    println!(
        "pages:      {} (sizes {:?})",
        def.n_pages, def.protocol.page_sizes
    );
    println!(
        "protocol:   modern={} envelope={:?} blocking={}",
        def.protocol.uses_modern_protocol(),
        def.protocol.message_envelope_format,
        def.protocol.blocking_factor
    );
    println!(
        "realtime:   och={:?} block={} burst={:?}",
        def.protocol.och_get_command, def.protocol.och_block_size, def.protocol.burst_get_command
    );
    println!("page ids:   {:02x?}", def.protocol.page_identifiers);
    println!();

    let cfg = ConnectionConfig {
        port_name: port.clone(),
        baud_rate: baud,
        timeout_ms: 5000,
        ..Default::default()
    };

    let mut conn = Connection::with_protocol(cfg, def.protocol.clone(), def.endianness);
    conn.set_ecu_type(def.ecu_type);

    println!("connecting to {port} @ {baud} ...");
    match conn.connect() {
        Ok(()) => println!("connected: signature = {:?}", conn.signature()),
        Err(e) => {
            println!("CONNECT FAILED: {e}");
            std::process::exit(1);
        }
    }

    println!();
    let mut ok = 0usize;
    let mut failed = 0usize;
    for page in 0..def.n_pages {
        match conn.read_page(page) {
            Ok(data) => {
                ok += 1;
                // Ask the ECU for its own CRC32 of the same page and compare.
                // This is the `k` command MS3 answers in the framed protocol;
                // it is also what a bulk write uses to prove the page
                // assembled correctly.
                let crc_check = match conn.verify_page_crc(page, &data) {
                    Ok(()) => "crc ok".to_string(),
                    Err(e) => format!("crc ERROR: {e}"),
                };
                println!(
                    "page {page:2}: {:5} bytes  crc32={:08x}  {crc_check}  [{}]",
                    data.len(),
                    crc32fast::hash(&data),
                    hex_head(&data, 16)
                );
            }
            Err(e) => {
                failed += 1;
                println!("page {page:2}: ERROR {e}");
            }
        }
    }

    println!();
    match conn.get_realtime_data() {
        Ok(data) => println!("realtime: {} bytes  [{}]", data.len(), hex_head(&data, 16)),
        Err(e) => println!("realtime: ERROR {e}"),
    }

    println!();
    println!("summary: {ok} pages ok, {failed} failed");
    conn.disconnect();
}
