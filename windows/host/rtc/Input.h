#pragma once
#include <windows.h>
#include <cstdint>
#include <mutex>
#include <string_view>

namespace tv {
class Input {
public:
    using InputSink = void (*)(void* ctx, UINT count, const INPUT* events);

    explicit Input(RECT bounds, InputSink sink = nullptr, void* sinkCtx = nullptr)
        : bounds_(bounds), sink_(sink), sinkCtx_(sinkCtx) {}
    ~Input();
    Input(const Input&) = delete;
    Input& operator=(const Input&) = delete;
    void setBounds(RECT bounds) { std::lock_guard lock(mutex_); bounds_ = bounds; }
    void receive(std::string_view message);
    void receiveBinary(const uint8_t* data, size_t len);
    void release();
private:
    void sendInputs(UINT count, INPUT* events);
    void mouse(DWORD flags, LONG x = 0, LONG y = 0, DWORD data = 0);
    void mouseButton(uint8_t button, bool down);
    void sendKey(uint8_t encoded, bool up);
    void handleKey(std::string_view code, bool down);
    // Gamepad (0x09) handling. All called with mutex_ held, except the
    // destructor path which assumes no concurrent use during destruction.
    void handleGamepad(uint8_t index, uint16_t buttons, uint8_t lt, uint8_t rt,
                       int16_t lx, int16_t ly, int16_t rx, int16_t ry, uint8_t flags);
    void releaseGamepadLocked(unsigned index);
    void releaseAllGamepadsLocked();

    RECT bounds_;
    InputSink sink_ = nullptr;
    void* sinkCtx_ = nullptr;
    std::mutex mutex_;
    uint64_t keys_[4]{};
    uint8_t buttons_ = 0;
    uint32_t lastPointerSeq_ = 0;
    bool hasPointerSeq_ = false;
    // Opaque ViGEm client/target handles (PVIGEM_CLIENT / PVIGEM_TARGET),
    // kept as void* so Input.h does not leak the vigem header.
    void* vigemClient_ = nullptr;
    void* vigemTargets_[4]{};
    // steady_clock millisecond timestamp before which a failed ViGEm
    // connect/add must not be retried (backoff, avoids per-packet stalls
    // when the ViGEmBus driver is not installed).
    int64_t vigemRetryAfterMs_ = 0;
};
}
