// Stream the private object once. Backpressure from either destination
// bounds memory. Only the parent can publish after verifying the verdict.
use std::{
    env,
    fs::OpenOptions,
    io::{self, BufRead, BufReader, BufWriter, Read, Write},
    net::TcpStream,
    os::unix::fs::OpenOptionsExt,
};

fn ingest(
    mut source: impl Read,
    mut file: impl Write,
    mut scanner: Option<&mut dyn Write>,
    limit: u64,
) -> io::Result<u64> {
    let mut buf = vec![0; 128 * 1024];
    let mut total = 0;
    if let Some(socket) = &mut scanner {
        socket.write_all(b"zINSTREAM\0")?;
    }
    loop {
        let n = source.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > limit {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "object exceeds declared size",
            ));
        }
        file.write_all(&buf[..n])?;
        if let Some(socket) = &mut scanner {
            socket.write_all(&u32::try_from(n).map_err(io::Error::other)?.to_be_bytes())?;
            socket.write_all(&buf[..n])?;
        }
    }
    file.flush()?;
    if let Some(socket) = scanner {
        socket.write_all(&[0; 4])?;
        socket.flush()?;
    }
    Ok(total)
}

fn main() -> io::Result<()> {
    let mut args = env::args().skip(1);
    let missing = || io::Error::other("missing ingest argument");
    let path = args.next().ok_or_else(missing)?;
    let limit = args
        .next()
        .ok_or_else(missing)?
        .parse()
        .map_err(io::Error::other)?;
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    let mut socket = match args.next() {
        Some(host) => {
            let port: u16 = args
                .next()
                .ok_or_else(missing)?
                .parse()
                .map_err(io::Error::other)?;
            Some(BufWriter::with_capacity(
                128 * 1024,
                TcpStream::connect((host.as_str(), port))?,
            ))
        }
        None => None,
    };
    let total = ingest(
        io::stdin().lock(),
        BufWriter::with_capacity(128 * 1024, file),
        socket.as_mut().map(|s| s as &mut dyn Write),
        limit,
    )?;
    println!("{total}");
    if let Some(socket) = socket {
        let mut reply = Vec::new();
        BufReader::new(socket.get_ref())
            .take(4096)
            .read_until(0, &mut reply)?;
        if reply.pop() != Some(0) {
            return Err(io::Error::other("incomplete scanner response"));
        }
        io::stdout().write_all(&reply)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forwards_exact_bytes_and_terminates() -> io::Result<()> {
        let bytes = vec![7; 131_073];
        let mut file = Vec::new();
        let mut wire = Vec::new();
        assert_eq!(
            ingest(&bytes[..], &mut file, Some(&mut wire), 131_073)?,
            131_073
        );
        assert_eq!(file, bytes);
        assert_eq!(&wire[..14], b"zINSTREAM\0\0\x02\0\0");
        assert_eq!(&wire[14..14 + 131072], &bytes[..131072]);
        assert_eq!(&wire[14 + 131072..], b"\0\0\0\x01\x07\0\0\0\0");
        Ok(())
    }
    #[test]
    fn oversize_never_finishes_scan() {
        let mut wire = Vec::new();
        assert!(ingest(&b"long"[..], io::sink(), Some(&mut wire), 3).is_err());
        assert_eq!(wire, b"zINSTREAM\0");
    }
}
