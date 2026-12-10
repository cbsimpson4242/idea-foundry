//! foundry-native-bench: runs one stage 0 workload on native OCCT and prints the shared JSON schema (docs/NATIVE.md).
//!
//!   foundry-native-bench --case holes-combined --size small [--threads 1] [--warmup 1] [--repetitions 5] [--workloads FILE]
//!   foundry-native-bench --list | --version
//!
//! `--threads 1` (default) is single-threaded OCCT. `--threads N` (N > 1) creates OCCT's default thread pool with N threads,
//! turns on the Boolean parallel mode and meshes in parallel, as the app's threaded WebAssembly worker does.
mod workloads;

use serde_json::{json, Value};
use std::process::ExitCode;

struct Args {
    case: Option<String>,
    size: Option<String>,
    threads: usize,
    warmup: usize,
    repetitions: usize,
    workloads: String,
    list: bool,
    version: bool,
}

fn parse() -> Result<Args, String> {
    let mut args = Args {
        case: None,
        size: None,
        threads: 1,
        warmup: 1,
        repetitions: 5,
        workloads: concat!(env!("CARGO_MANIFEST_DIR"), "/../../bench/workloads.json").to_string(),
        list: false,
        version: false,
    };
    let mut it = std::env::args().skip(1);
    while let Some(key) = it.next() {
        match key.as_str() {
            "--list" => args.list = true,
            "--version" => args.version = true,
            _ => {
                let value = it.next().ok_or(format!("{key} needs a value"))?;
                let number = || value.parse::<usize>().map_err(|_| format!("{key}: {value} is not a number"));
                match key.as_str() {
                    "--case" => args.case = Some(value.clone()),
                    "--size" => args.size = Some(value.clone()),
                    "--threads" => args.threads = number()?.max(1),
                    "--warmup" => args.warmup = number()?,
                    "--repetitions" => args.repetitions = number()?,
                    "--workloads" => args.workloads = value.clone(),
                    _ => return Err(format!("unknown argument {key}")),
                }
            }
        }
    }
    Ok(args)
}

/// Peak resident set size of this process (VmHWM), in KiB.
fn peak_rss_kib() -> Option<u64> {
    let status = std::fs::read_to_string("/proc/self/status").ok()?;
    let line = status.lines().find(|l| l.starts_with("VmHWM:"))?;
    line.split_whitespace().nth(1)?.parse().ok()
}

fn main() -> ExitCode {
    let args = match parse() {
        Ok(args) => args,
        Err(message) => {
            eprintln!("{message}");
            return ExitCode::from(2);
        }
    };
    foundry_kernel::quiet();
    if args.version {
        println!("{}", json!({ "occt": foundry_kernel::occt_version(), "occt_label": env!("FOUNDRY_OCCT_LABEL") }));
        return ExitCode::SUCCESS;
    }
    let definition: Value = match std::fs::read_to_string(&args.workloads).map_err(|e| e.to_string()).and_then(|t| serde_json::from_str(&t).map_err(|e| e.to_string())) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("cannot read {}: {e}", args.workloads);
            return ExitCode::from(2);
        }
    };
    if args.list {
        for c in definition["cases"].as_array().into_iter().flatten() {
            for size in c["sizes"].as_object().into_iter().flatten().map(|(k, _)| k) {
                println!("{} {}", c["id"].as_str().unwrap_or("?"), size);
            }
        }
        return ExitCode::SUCCESS;
    }
    let (Some(case), Some(size)) = (args.case.clone(), args.size.clone()) else {
        eprintln!("--case and --size are required");
        return ExitCode::from(2);
    };
    let threads = match foundry_kernel::configure_threads(args.threads) {
        Ok(n) => n,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let parallel = threads > 1;
    let fail = |e: foundry_kernel::Error| {
        println!("{}", json!({ "schema": 1, "side": if parallel { "native-parallel" } else { "native-single" }, "case": case, "size": size, "error": e.0 }));
        ExitCode::FAILURE
    };
    for _ in 0..args.warmup {
        if let Err(e) = workloads::run_case(&definition, &case, &size, parallel, false) {
            return fail(e);
        }
    }
    let mut runs = Vec::new();
    let mut metrics = Value::Null;
    for i in 0..args.repetitions {
        match workloads::run_case(&definition, &case, &size, parallel, i == 0) {
            Ok(run) => {
                if let Some((m, nodes, triangles)) = run.metrics {
                    metrics = json!({
                        "volume": m.volume, "area": m.area, "solids": m.solids, "faces": m.faces, "edges": m.edges,
                        "vertices": m.vertices, "valid": m.valid, "mesh": { "nodes": nodes, "triangles": triangles },
                    });
                }
                runs.push(json!({ "total": run.total, "phases": run.phases }));
            }
            Err(e) => return fail(e),
        }
    }
    println!(
        "{}",
        json!({
            "schema": 1,
            "side": if parallel { "native-parallel" } else { "native-single" },
            "case": case,
            "size": size,
            "occt": { "version": foundry_kernel::occt_version(), "source": env!("FOUNDRY_OCCT_LABEL") },
            "execution": { "mode": if parallel { "parallel" } else { "single" }, "threads": threads, "runtime": "native" },
            "warmup": args.warmup,
            "repetitions": args.repetitions,
            "runs": runs,
            "metrics": metrics,
            "memory": { "peak_rss_kib": peak_rss_kib() },
        })
    );
    ExitCode::SUCCESS
}
