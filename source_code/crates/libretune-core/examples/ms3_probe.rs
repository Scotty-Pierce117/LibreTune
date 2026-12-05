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
//!     [--write-test] [--config-error] [--blocking N]
//!
//! Every run sends the framed `f` query and prints the ECU's serial version
//! and blocking factors, then reads every page and asks for its CRC32.
//!
//! `--write-test` additionally reads the VE table, writes the *identical*
//! bytes back through the verified write path, and reads the page again to
//! compare. Nothing in the tune changes; it proves write addressing, chunking
//! and the ECU's acknowledgement on real hardware.
//!
//! `--config-error` sends the INI's `retrieveConfigError` read without changing
//! anything, so a burn can be checked for a settings-error state.
//!
//! `--blocking N` overrides the INI's `blockingFactor` for this run, so a
//! single-frame 1024-byte page read and a 512-byte write can be proved against
//! the factor the ECU reports from `f`.
//!
//! Example:
//!   cargo run -p libretune-core --example ms3_probe -- \
//!     "$env:USERPROFILE/Documents/LibreTuneProjects/SPTuner_RevB/projectCfg/definition.ini" COM6

use libretune_core::ini::EcuDefinition;
use libretune_core::protocol::commands::WriteMemoryParams;
use libretune_core::protocol::{Connection, ConnectionConfig};

fn hex_head(data: &[u8], n: usize) -> String {
    data.iter()
        .take(n)
        .map(|b| format!("{b:02x}"))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Read one table, write the same bytes back, read again and compare.
///
/// Deliberately narrow: identical content, so a failure here is an addressing
/// or framing bug and not a tune change. The ECU's RAM is left exactly as it
/// was.
fn zero_change_write(conn: &mut Connection, def: &EcuDefinition, name: &str, write_chunk: usize) {
    let Some(constant) = def.constants.get(name) else {
        println!("write-test: constant {name} not found in INI");
        return;
    };
    let page = constant.page;
    let offset = constant.offset;
    let size = constant.size_bytes();
    println!(
        "write-test: {name} page={page} offset={offset} size={size} type={:?} \
         single_frame={} (budget {write_chunk} bytes)",
        constant.data_type,
        size <= write_chunk
    );
    if size == 0 {
        println!("write-test: constant has no byte size");
        return;
    }

    let before = match conn.read_page(page) {
        Ok(d) => d,
        Err(e) => {
            println!("write-test: read failed: {e}");
            return;
        }
    };
    let start = offset as usize;
    let end = start + size;
    if end > before.len() {
        println!(
            "write-test: constant runs past the page ({} > {})",
            end,
            before.len()
        );
        return;
    }
    let original = before[start..end].to_vec();

    let params = WriteMemoryParams {
        can_id: 0,
        page,
        offset,
        data: original.clone(),
    };
    if let Err(e) = conn.write_memory_verified(params) {
        println!("write-test: WRITE FAILED: {e}");
        return;
    }

    match conn.read_page(page) {
        Ok(after) => {
            if after[start..end] == original[..] {
                println!(
                    "write-test: OK - {} bytes written, acked and read back identical",
                    size
                );
            } else {
                println!("write-test: READ-BACK MISMATCH after write");
                println!("  before: {}", hex_head(&original, 16));
                println!("  after:  {}", hex_head(&after[start..end], 16));
            }
        }
        Err(e) => println!("write-test: read-back failed: {e}"),
    }
}

/// Read the MS3's `retrieveConfigError` region (`r 00 07 04 00 00 FF` on this
/// definition) without changing anything. A `0x03` reply is surfaced as the
/// ECU's own diagnostic text by the protocol layer.
fn query_config_error(conn: &mut Connection) {
    const CMD: [u8; 7] = [0x72, 0x00, 0x07, 0x04, 0x00, 0x00, 0xff];
    println!();
    println!("config error: sending {}", hex_head(&CMD, CMD.len()));
    match conn.send_raw_bytes_with_response(&CMD, std::time::Duration::from_secs(5)) {
        Ok(payload) => {
            println!("config error: reply {} bytes", payload.len());
            println!("  hex:  {}", hex_head(&payload, 64));
            let text: String = payload
                .iter()
                .take_while(|&&b| b != 0)
                .map(|&b| {
                    if (0x20..=0x7e).contains(&b) {
                        b as char
                    } else {
                        '.'
                    }
                })
                .collect();
            println!("  text: {text:?}");
        }
        Err(e) => println!("config error: read failed (may be unsupported): {e}"),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut write_test = false;
    let mut config_error = false;
    let mut blocking_override: Option<u32> = None;
    let mut positional: Vec<String> = Vec::new();

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--write-test" => write_test = true,
            "--config-error" => config_error = true,
            "--blocking" => {
                i += 1;
                let value = args.get(i).expect("--blocking needs a number");
                blocking_override = Some(value.parse().expect("--blocking must be a number"));
            }
            flag if flag.starts_with("--") => panic!("unknown flag {flag}"),
            value => positional.push(value.to_string()),
        }
        i += 1;
    }

    let usage =
        "usage: ms3_probe <INI> <PORT> [BAUD] [--write-test] [--config-error] [--blocking N]";
    let ini = positional.first().expect(usage);
    let port = positional.get(1).expect(usage);
    let baud: u32 = positional
        .get(2)
        .map(|b| b.parse().expect("baud must be a number"))
        .unwrap_or(115200);

    println!("INI:        {ini}");
    let def = EcuDefinition::from_file(ini).expect("parse INI");
    let mut protocol = def.protocol.clone();
    if let Some(blocking) = blocking_override {
        protocol.blocking_factor = blocking;
    }
    let blocking = protocol.blocking_factor.max(1);
    let write_chunk = blocking.saturating_sub(8).max(1) as usize;

    println!("signature:  {:?}", def.signature);
    println!("ecu type:   {:?}", def.ecu_type);
    println!("endianness: {:?}", def.endianness);
    println!(
        "pages:      {} (sizes {:?})",
        def.n_pages, def.protocol.page_sizes
    );
    println!(
        "protocol:   modern={} envelope={:?} blocking={}{}",
        protocol.uses_modern_protocol(),
        protocol.message_envelope_format,
        protocol.blocking_factor,
        if blocking_override.is_some() {
            " (CLI override)"
        } else {
            ""
        }
    );
    println!("chunking:   read {blocking} bytes/frame, write up to {write_chunk} data bytes/frame");
    println!(
        "realtime:   och={:?} block={} burst={:?}",
        protocol.och_get_command, protocol.och_block_size, protocol.burst_get_command
    );
    println!("page ids:   {:02x?}", protocol.page_identifiers);
    println!();

    let cfg = ConnectionConfig {
        port_name: port.to_string(),
        baud_rate: baud,
        timeout_ms: 5000,
        ..Default::default()
    };

    let mut conn = Connection::with_protocol(cfg, protocol, def.endianness);
    conn.set_ecu_type(def.ecu_type);

    println!("connecting to {port} @ {baud} ...");
    match conn.connect() {
        Ok(()) => println!("connected: signature = {:?}", conn.signature()),
        Err(e) => {
            println!("CONNECT FAILED: {e}");
            std::process::exit(1);
        }
    }

    match conn.query_blocking_factors() {
        Ok((version, table, write)) => {
            println!("f query:    serial version {version}, table BF {table}, write BF {write}");
            if table != blocking as u16 || write != blocking as u16 {
                println!(
                    "            NOTE: configured blocking {blocking} differs from the ECU's report"
                );
            }
        }
        Err(e) => println!("f query:    FAILED ({e})"),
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
                let frames = (data.len() as u32).div_ceil(blocking);
                println!(
                    "page {page:2}: {:5} bytes  crc32={:08x}  {frames} frame(s)  {crc_check}  [{}]",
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

    if write_test {
        println!();
        zero_change_write(&mut conn, &def, "veTable1", write_chunk);
    }

    if config_error {
        query_config_error(&mut conn);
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
