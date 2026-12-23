# nexus_phone

Sound for phone calls in NEXUS Shell (ICE, DTLS-SRTP, G.711, microphone and speakers). The shell does the signalling itself
(`winshell/godot/src/Data/Phone.cs`).

Built from unchanged upstream sources:

- libdatachannel v0.24.9 (MPL-2.0) with libjuice (MPL-2.0), libsrtp (BSD), usrsctp (BSD), plog (MIT): <https://github.com/paullouisageneau/libdatachannel>
- Mbed TLS 3.6.8 (Apache-2.0), options `MBEDTLS_SSL_DTLS_SRTP`, `MBEDTLS_THREADING_C`, `MBEDTLS_THREADING_PTHREAD` switched on: <https://github.com/Mbed-TLS/mbedtls>

Their licence texts are shipped in the shell's `licenses` folder. `test.cpp` lets two calls on one computer talk to each other.
