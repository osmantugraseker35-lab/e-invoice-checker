//! Windows'un kendi HTTP istemcisi (WinINet): sistemdeki vekil sunucuyu ve sertifikaları kullanır.
use std::io::{self, Write};
use std::ptr::{null, null_mut};

use windows_sys::Win32::Networking::WinInet::*;

struct Handle(*mut core::ffi::c_void);

impl Drop for Handle {
    fn drop(&mut self) {
        unsafe { InternetCloseHandle(self.0) };
    }
}

pub fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

/// Yalnızca HTTPS; yönlendirmenin vardığı yer de GitHub'a ait olmalıdır.
pub fn allowed(url: &str) -> bool {
    // Deneme derlemesinde yerel sunucuya izin verilir.
    if cfg!(debug_assertions) && url.starts_with("http://127.0.0.1:") {
        return true;
    }
    let Some(rest) = url.strip_prefix("https://") else { return false };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    host == "github.com" || host.ends_with(".githubusercontent.com") || host == "osmantugraseker35-lab.github.io"
}

pub fn get(url: &str, sink: &mut dyn Write) -> io::Result<()> {
    if !allowed(url) {
        return Err(io::Error::other("izin verilmeyen adres"));
    }
    let failed = io::Error::last_os_error;
    unsafe {
        let session = Handle(InternetOpenW(wide("masaustu").as_ptr(), INTERNET_OPEN_TYPE_PRECONFIG, null(), null(), 0));
        if session.0.is_null() {
            return Err(failed());
        }
        let timeout: u32 = 8_000;
        for option in [INTERNET_OPTION_CONNECT_TIMEOUT, INTERNET_OPTION_RECEIVE_TIMEOUT, INTERNET_OPTION_SEND_TIMEOUT] {
            InternetSetOptionW(session.0, option, (&raw const timeout).cast(), 4);
        }
        let flags = INTERNET_FLAG_RELOAD | INTERNET_FLAG_NO_CACHE_WRITE | INTERNET_FLAG_NO_UI | INTERNET_FLAG_NO_COOKIES;
        let request = Handle(InternetOpenUrlW(session.0, wide(url).as_ptr(), null(), 0, flags, 0));
        if request.0.is_null() {
            return Err(failed());
        }

        let mut status: u32 = 0;
        let mut length: u32 = 4;
        let query = HTTP_QUERY_STATUS_CODE | HTTP_QUERY_FLAG_NUMBER;
        if HttpQueryInfoW(request.0, query, (&raw mut status).cast(), &mut length, null_mut()) == 0 || status != 200 {
            return Err(io::Error::other(format!("sunucu {status} döndü")));
        }
        let mut last = [0u16; 4096];
        let mut bytes = size_of_val(&last) as u32;
        if InternetQueryOptionW(request.0, INTERNET_OPTION_URL, last.as_mut_ptr().cast(), &mut bytes) == 0 {
            return Err(failed());
        }
        let end = last.iter().position(|&c| c == 0).unwrap_or(last.len());
        if !allowed(&String::from_utf16_lossy(&last[..end])) {
            return Err(io::Error::other("izin verilmeyen bir adrese yönlendirildi"));
        }

        // Bağlantı yarıda kesilince okuma hata vermeden biter, gelen boy bildirilenle karşılaştırılır.
        let mut total = 0u64;
        let mut length: u32 = 8;
        let query = HTTP_QUERY_CONTENT_LENGTH | HTTP_QUERY_FLAG_NUMBER64;
        let announced = (HttpQueryInfoW(request.0, query, (&raw mut total).cast(), &mut length, null_mut()) != 0).then_some(total);

        let mut received = 0u64;
        let mut buffer = [0u8; 65536];
        loop {
            let mut read = 0;
            if InternetReadFile(request.0, buffer.as_mut_ptr().cast(), buffer.len() as u32, &mut read) == 0 {
                return Err(failed());
            }
            if read == 0 {
                return match announced {
                    Some(total) if total != received => Err(io::Error::other("yanıt yarım kaldı")),
                    _ => Ok(()),
                };
            }
            received += u64::from(read);
            sink.write_all(&buffer[..read as usize])?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{allowed, get};

    #[cfg(debug_assertions)]
    #[test]
    fn half_response_is_an_error() {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://127.0.0.1:{}/a", server.local_addr().unwrap().port());
        std::thread::spawn(move || {
            for (stream, body) in server.incoming().zip(["0123456789", "0123"]) {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0; 4096]);
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\n{body}");
            }
        });
        let mut whole = Vec::new();
        get(&url, &mut whole).unwrap();
        assert_eq!(whole, b"0123456789");
        assert!(get(&url, &mut Vec::new()).is_err());
    }

    #[test]
    fn only_github_over_https() {
        assert!(allowed("https://github.com/osmantugraseker35-lab/cizelge/releases/latest/download/surum.json"));
        assert!(allowed("https://release-assets.githubusercontent.com/x?y=1"));
        assert!(!allowed("http://github.com/a"));
        assert!(!allowed("https://github.com.example.org/a"));
        assert!(!allowed("https://example.org/github.com"));
        assert!(!allowed("https://evilgithubusercontent.com/a"));
    }
}
