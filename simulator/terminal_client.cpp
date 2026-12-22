#include "terminal_client.h"

#include <errno.h>
#include <string.h>

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

namespace sc_pad_simulator {
namespace {

using sc_pad::terminal::FrameHeader;

#ifdef _WIN32
using NativeSocket = SOCKET;
#else
using NativeSocket = int;
#endif

NativeSocket native_socket(intptr_t handle)
{
    return static_cast<NativeSocket>(handle);
}

void close_socket(intptr_t handle)
{
    if (handle == -1) {
        return;
    }
#ifdef _WIN32
    closesocket(native_socket(handle));
#else
    close(native_socket(handle));
#endif
}

bool set_nonblocking(intptr_t handle)
{
#ifdef _WIN32
    u_long enabled = 1;
    return ioctlsocket(native_socket(handle), FIONBIO, &enabled) == 0;
#else
    const int flags = fcntl(native_socket(handle), F_GETFL, 0);
    return flags >= 0 &&
           fcntl(native_socket(handle), F_SETFL, flags | O_NONBLOCK) == 0;
#endif
}

bool would_block()
{
#ifdef _WIN32
    return WSAGetLastError() == WSAEWOULDBLOCK;
#else
    return errno == EAGAIN || errno == EWOULDBLOCK;
#endif
}

void ensure_network_initialized()
{
#ifdef _WIN32
    static bool initialized = false;
    if (!initialized) {
        WSADATA data{};
        WSAStartup(MAKEWORD(2, 2), &data);
        initialized = true;
    }
#endif
}

} // namespace

TerminalClient::~TerminalClient()
{
    disconnect();
}

bool TerminalClient::connect_to(const char *host, uint16_t port)
{
    disconnect();
    ensure_network_initialized();
    if (strcmp(host, "localhost") == 0) {
        host = "127.0.0.1";
    }

    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_port = htons(port);
    if (inet_pton(AF_INET, host, &address.sin_addr) != 1) {
        return false;
    }

    const NativeSocket created = socket(AF_INET, SOCK_STREAM, 0);
#ifdef _WIN32
    if (created == INVALID_SOCKET) {
#else
    if (created < 0) {
#endif
        return false;
    }
    const intptr_t handle = static_cast<intptr_t>(created);

    if (connect(
            native_socket(handle),
            reinterpret_cast<const sockaddr *>(&address),
            sizeof(address)) != 0) {
        close_socket(handle);
        return false;
    }

#if defined(__APPLE__)
    const int no_sigpipe = 1;
    setsockopt(
        native_socket(handle),
        SOL_SOCKET,
        SO_NOSIGPIPE,
        &no_sigpipe,
        sizeof(no_sigpipe));
#endif

    if (!set_nonblocking(handle)) {
        close_socket(handle);
        return false;
    }

    socket_handle_ = handle;
    receive_length_ = 0;
    return true;
}

void TerminalClient::disconnect()
{
    close_socket(socket_handle_);
    socket_handle_ = -1;
    receive_length_ = 0;
}

bool TerminalClient::poll(sc_pad::terminal::TerminalState &state)
{
    if (!connected()) {
        return false;
    }

    bool updated = false;
    while (true) {
        if (receive_length_ >= sizeof(receive_buffer_)) {
            disconnect();
            return updated;
        }
        const int received = static_cast<int>(recv(
            native_socket(socket_handle_),
            reinterpret_cast<char *>(receive_buffer_ + receive_length_),
            static_cast<int>(sizeof(receive_buffer_) - receive_length_),
            0));
        if (received > 0) {
            receive_length_ += static_cast<size_t>(received);
            continue;
        }
        if (received == 0) {
            disconnect();
            return updated;
        }
        if (!would_block()) {
            disconnect();
        }
        break;
    }

    size_t consumed = 0;
    while (receive_length_ - consumed >= sc_pad::terminal::kFrameHeaderSize) {
        FrameHeader header{};
        if (!sc_pad::terminal::decode_frame_header(
                receive_buffer_ + consumed,
                receive_length_ - consumed,
                &header)) {
            disconnect();
            return updated;
        }
        const size_t frame_length =
            sc_pad::terminal::kFrameHeaderSize + header.length;
        if (receive_length_ - consumed < frame_length) {
            break;
        }
        const uint8_t *payload = receive_buffer_ + consumed +
                                 sc_pad::terminal::kFrameHeaderSize;
        if (sc_pad::terminal::crc16_ccitt(payload, header.length) != header.crc) {
            disconnect();
            return updated;
        }
        if (header.type == sc_pad::terminal::kFrameState) {
            updated = sc_pad::terminal::apply_state_payload(
                          state, payload, header.length) ||
                      updated;
        }
        consumed += frame_length;
    }

    if (consumed > 0) {
        receive_length_ -= consumed;
        if (receive_length_ > 0) {
            memmove(receive_buffer_, receive_buffer_ + consumed, receive_length_);
        }
    }
    return updated;
}

bool TerminalClient::send_action(sc_pad::terminal::Action action)
{
    if (!connected()) {
        return false;
    }
    uint8_t frame[32] = {};
    static uint32_t request_id = 1;
    const size_t length = sc_pad::terminal::encode_action_frame(
        action,
        request_id++,
        frame,
        sizeof(frame),
        &next_sequence_);
    if (length == 0) {
        return false;
    }

    size_t sent = 0;
    while (sent < length) {
        const int result = static_cast<int>(send(
            native_socket(socket_handle_),
            reinterpret_cast<const char *>(frame + sent),
            static_cast<int>(length - sent),
            0));
        if (result > 0) {
            sent += static_cast<size_t>(result);
            continue;
        }
        if (result < 0 && would_block()) {
            disconnect();
            return false;
        }
        disconnect();
        return false;
    }
    return true;
}

} // namespace sc_pad_simulator
