#include "Input.h"
#include "media/DesktopSync.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include "Json.h"
#include "vigem/vigem_client.h"

namespace tv {
namespace {
constexpr uint8_t kPauseSlot = 0x45u;

void syncDesktop(bool force = false) {
    thread_local auto lastSync = std::chrono::steady_clock::time_point{};
    const auto now = std::chrono::steady_clock::now();
    if (!force && lastSync.time_since_epoch().count() != 0 &&
        now - lastSync < std::chrono::milliseconds(500)) {
        return;
    }
    lastSync = now;
    syncThreadInputDesktop();
}

// Encodes an IBM PC AT Set-1 physical scan code in 1 byte (0 = unmapped):
// bits 0..6 = scan code (0x01..0x7E), bit 7 (0x80) = extended E0 prefix.
// Reserved slot 0x45 (unused by NumLock, which is extended 0xC5) maps to VK_PAUSE.
uint8_t scanCode(std::string_view code) {
    if (code.size() == 4 && code.starts_with("Key") && code[3] >= 'A' && code[3] <= 'Z') {
        static constexpr uint8_t kLetterScans[26] = {
            0x1E, 0x30, 0x2E, 0x20, 0x12, 0x21, 0x22, 0x23, 0x17, 0x24, 0x25, 0x26, 0x32,
            0x31, 0x18, 0x19, 0x10, 0x13, 0x1F, 0x14, 0x16, 0x2F, 0x11, 0x2D, 0x15, 0x2C,
        };
        return kLetterScans[code[3] - 'A'];
    }
    if (code.size() == 6 && code.starts_with("Digit") && code[5] >= '0' && code[5] <= '9') {
        return code[5] == '0' ? uint8_t(0x0Bu) : static_cast<uint8_t>(0x02u + (code[5] - '1'));
    }
    if (code.size() == 7 && code.starts_with("Numpad") && code[6] >= '0' && code[6] <= '9') {
        static constexpr uint8_t kNumpadDigitScans[10] = {
            0x52, 0x4F, 0x50, 0x51, 0x4B, 0x4C, 0x4D, 0x47, 0x48, 0x49,
        };
        return kNumpadDigitScans[code[6] - '0'];
    }
    if (code.size() >= 2 && code.size() <= 3 && code[0] == 'F' && code[1] >= '1' && code[1] <= '9') {
        int n = code[1] - '0';
        if (code.size() == 3) {
            if (code[2] < '0' || code[2] > '9') return 0;
            n = n * 10 + (code[2] - '0');
        }
        if (n >= 1 && n <= 24) {
            static constexpr uint8_t kFuncScans[24] = {
                0x3B, 0x3C, 0x3D, 0x3E, 0x3F, 0x40, 0x41, 0x42, 0x43, 0x44, 0x57, 0x58,
                0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6A, 0x6B, 0x6C, 0x6D, 0x6E, 0x76,
            };
            return kFuncScans[n - 1];
        }
    }
    struct ScanEntry { std::string_view name; uint8_t encoded; };
    static constexpr ScanEntry keys[] = {
        {"Escape", 0x01}, {"Minus", 0x0C}, {"Equal", 0x0D}, {"Backspace", 0x0E}, {"Tab", 0x0F},
        {"BracketLeft", 0x1A}, {"BracketRight", 0x1B}, {"Enter", 0x1C}, {"ControlLeft", 0x1D},
        {"Semicolon", 0x27}, {"Quote", 0x28}, {"Backquote", 0x29}, {"ShiftLeft", 0x2A},
        {"Backslash", 0x2B}, {"IntlHash", 0x2B}, {"Comma", 0x33}, {"Period", 0x34},
        {"Slash", 0x35}, {"ShiftRight", 0x36}, {"NumpadMultiply", 0x37}, {"AltLeft", 0x38},
        {"Space", 0x39}, {"CapsLock", 0x3A}, {"Pause", kPauseSlot}, {"ScrollLock", 0x46},
        {"NumpadSubtract", 0x4A}, {"NumpadAdd", 0x4E}, {"NumpadDecimal", 0x53},
        {"IntlBackslash", 0x56}, {"NumpadEqual", 0x59}, {"IntlRo", 0x73}, {"IntlYen", 0x7D},
        {"NumpadComma", 0x7E},
        // Extended (E0-prefixed) keys: bit 7 set
        {"NumpadEnter", 0x9C}, {"ControlRight", 0x9D}, {"NumpadDivide", 0xB5},
        {"PrintScreen", 0xB7}, {"AltRight", 0xB8}, {"NumLock", 0xC5}, {"Home", 0xC7},
        {"ArrowUp", 0xC8}, {"PageUp", 0xC9}, {"ArrowLeft", 0xCB}, {"ArrowRight", 0xCD},
        {"End", 0xCF}, {"ArrowDown", 0xD0}, {"PageDown", 0xD1}, {"Insert", 0xD2},
        {"Delete", 0xD3}, {"MetaLeft", 0xDB}, {"MetaRight", 0xDC}, {"ContextMenu", 0xDD},
    };
    for (const auto& entry : keys) {
        if (entry.name == code) return entry.encoded;
    }
    return 0;
}
constexpr unsigned kMouseButtonCount = 5;
constexpr DWORD downFlags[kMouseButtonCount] = {
    MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_XDOWN, MOUSEEVENTF_XDOWN,
};
constexpr DWORD upFlags[kMouseButtonCount] = {
    MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_XUP, MOUSEEVENTF_XUP,
};
constexpr DWORD buttonData[kMouseButtonCount] = {0, 0, 0, XBUTTON1, XBUTTON2};
uint16_t readLE16(const uint8_t* p) {
    return static_cast<uint16_t>(p[0]) | static_cast<uint16_t>(static_cast<uint16_t>(p[1]) << 8);
}
int16_t readLE16Signed(const uint8_t* p) {
    return static_cast<int16_t>(readLE16(p));
}
uint32_t readLE32(const uint8_t* p) {
    return static_cast<uint32_t>(p[0])
        | (static_cast<uint32_t>(p[1]) << 8)
        | (static_cast<uint32_t>(p[2]) << 16)
        | (static_cast<uint32_t>(p[3]) << 24);
}
float readLEFloat(const uint8_t* p) {
    const uint32_t bits = readLE32(p);
    float value = 0.0f;
    std::memcpy(&value, &bits, sizeof(value));
    return value;
}
LONG normCoord(double norm, LONG lo, LONG hi, int origin, int extent) {
    const double pixel = lo + std::clamp(norm, 0., 1.) * (hi - lo - 1);
    return LONG(std::clamp((pixel - GetSystemMetrics(origin)) * 65535. / std::max(1, GetSystemMetrics(extent) - 1), 0., 65535.));
}
}
void Input::sendInputs(UINT count, INPUT* events) {
    if (sink_) {
        sink_(sinkCtx_, count, events);
        return;
    }
    if (SendInput(count, events, sizeof(INPUT)) == 0) {
        syncDesktop(true);
        SendInput(count, events, sizeof(INPUT));
    }
}
void Input::mouse(DWORD flags, LONG x, LONG y, DWORD data) {
    INPUT e{};
    e.type = INPUT_MOUSE;
    e.mi = {x, y, data, flags, 0, 0};
    sendInputs(1, &e);
}
void Input::mouseButton(uint8_t button, bool down) {
    const uint8_t mask = static_cast<uint8_t>(1u << button);
    if (down && !(buttons_ & mask)) {
        buttons_ |= mask;
        mouse(downFlags[button], 0, 0, buttonData[button]);
    } else if (!down && (buttons_ & mask)) {
        buttons_ &= static_cast<uint8_t>(~mask);
        mouse(upFlags[button], 0, 0, buttonData[button]);
    }
}
void Input::sendKey(uint8_t encoded, bool up) {
    INPUT e{};
    e.type = INPUT_KEYBOARD;
    if (encoded == kPauseSlot) {
        e.ki.wVk = VK_PAUSE;
        e.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0u;
    } else {
        e.ki.wScan = static_cast<WORD>(encoded & 0x7Fu);
        e.ki.dwFlags = KEYEVENTF_SCANCODE
            | ((encoded & 0x80u) ? KEYEVENTF_EXTENDEDKEY : 0u)
            | (up ? KEYEVENTF_KEYUP : 0u);
    }
    sendInputs(1, &e);
}
void Input::handleKey(std::string_view code, bool down) {
    const uint8_t encoded = scanCode(code);
    if (!encoded) return;
    const uint64_t bit = 1ULL << (encoded & 63u);
    uint64_t& word = keys_[encoded >> 6u];
    if (down) {
        sendKey(encoded, false);
        word |= bit;
    } else if (word & bit) {
        word &= ~bit;
        sendKey(encoded, true);
    }
}
void Input::receiveBinary(const uint8_t* data, size_t len) {
    if (!data || len == 0) return;
    const uint8_t tag = data[0];
    std::lock_guard lock(mutex_);
    if (!sink_) syncDesktop();
    switch (tag) {
    case 0x01: { // mousemove: type(u8=1), mods(u8), x(u16), y(u16), seq(u32)
        if (len != 10) return;
        const uint16_t xRaw = readLE16(data + 2);
        const uint16_t yRaw = readLE16(data + 4);
        const uint32_t seq = readLE32(data + 6);
        if (seq != 0) {
            if (hasPointerSeq_ && static_cast<int32_t>(seq - lastPointerSeq_) <= 0) return;
            lastPointerSeq_ = seq;
            hasPointerSeq_ = true;
        }
        mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            normCoord(static_cast<double>(xRaw) / 65535.0, bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN),
            normCoord(static_cast<double>(yRaw) / 65535.0, bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN));
        break;
    }
    case 0x02:   // mousedown: type(u8=2), mods(u8), button(u8), x(u16), y(u16), seq(u32)
    case 0x03: { // mouseup:   type(u8=3), mods(u8), button(u8), x(u16), y(u16), seq(u32)
        if (len != 11) return;
        const uint8_t button = data[2];
        if (button >= kMouseButtonCount) return;
        const uint16_t xRaw = readLE16(data + 3);
        const uint16_t yRaw = readLE16(data + 5);
        const uint32_t seq = readLE32(data + 7);
        if (seq != 0) {
            if (!hasPointerSeq_ || static_cast<int32_t>(seq - lastPointerSeq_) > 0) {
                lastPointerSeq_ = seq;
                hasPointerSeq_ = true;
            }
        }
        mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            normCoord(static_cast<double>(xRaw) / 65535.0, bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN),
            normCoord(static_cast<double>(yRaw) / 65535.0, bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN));
        mouseButton(button, tag == 0x02);
        break;
    }
    case 0x04: { // wheel: type(u8=4), mods(u8), flags(u8: bit0=pixel, bit1=hasCoords), x(u16), y(u16), dx(f32), dy(f32)
        if (len != 15) return;
        const uint8_t flags = data[2];
        const uint16_t xRaw = readLE16(data + 3);
        const uint16_t yRaw = readLE16(data + 5);
        const float dxRaw = readLEFloat(data + 7);
        const float dyRaw = readLEFloat(data + 11);
        if (!std::isfinite(dxRaw) || !std::isfinite(dyRaw)) return;
        if (flags & 0x02u) {
            mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                normCoord(static_cast<double>(xRaw) / 65535.0, bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN),
                normCoord(static_cast<double>(yRaw) / 65535.0, bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN));
        }
        const auto dy = LONG(std::clamp(-static_cast<double>(dyRaw), -2000., 2000.));
        const auto dx = LONG(std::clamp(static_cast<double>(dxRaw), -2000., 2000.));
        if (dy) mouse(MOUSEEVENTF_WHEEL, 0, 0, dy);
        if (dx) mouse(MOUSEEVENTF_HWHEEL, 0, 0, dx);
        break;
    }
    case 0x05:   // keydown: type(u8=5), mods(u8), repeat(u8), codeLen(u8), utf8(code)
    case 0x06: { // keyup:   type(u8=6), mods(u8), repeat(u8), codeLen(u8), utf8(code)
        if (len < 4) return;
        const uint8_t codeLen = data[3];
        if (codeLen == 0 || len != static_cast<size_t>(4u + codeLen)) return;
        std::string_view code(reinterpret_cast<const char*>(data + 4), codeLen);
        handleKey(code, tag == 0x05);
        break;
    }
    case 0x07: { // relative move: type(u8=7), mods(u8), dx(i16), dy(i16)
        if (len != 6) return;
        const LONG dx = readLE16Signed(data + 2);
        const LONG dy = readLE16Signed(data + 4);
        mouse(MOUSEEVENTF_MOVE, dx, dy);
        break;
    }
    case 0x08: { // button only: type(u8=8), down(u8), button(u8)
        if (len != 3) return;
        const uint8_t button = data[2];
        if (button >= kMouseButtonCount) return;
        mouseButton(button, data[1] != 0);
        break;
    }
    case 0x09: { // gamepad: type(u8=9), index(u8), buttons(u16), lt(u8), rt(u8),
                 // lx(i16), ly(i16), rx(i16), ry(i16), flags(u8)
        if (len != 15) return;
        handleGamepad(data[1], readLE16(data + 2), data[4], data[5],
                      readLE16Signed(data + 6), readLE16Signed(data + 8),
                      readLE16Signed(data + 10), readLE16Signed(data + 12), data[14]);
        break;
    }
    default:
        break;
    }
}
void Input::receive(std::string_view message) {
    if (message.size() > 8192) return;
    auto doc = JsonDoc::parse(message);
    auto e = doc.root();
    if (!e.isObject()) return;
    std::lock_guard lock(mutex_);
    if (!sink_) syncDesktop();
    auto type = e.str("type");
    auto action = e.str("action");
    if (type == "key") {
        if (action == "down" || action == "up") {
            handleKey(e.str("code"), action == "down");
        }
    } else if (type == "text") {
        auto text = e.str("text");
        int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), int(text.size()), nullptr, 0);
        std::wstring chars(size, L'\0');
        MultiByteToWideChar(CP_UTF8, 0, text.data(), int(text.size()), chars.data(), size);
        for (auto c : chars) {
            INPUT pair[2]{};
            for (auto& event : pair) { event.type = INPUT_KEYBOARD; event.ki.wScan = c; event.ki.dwFlags = KEYEVENTF_UNICODE; }
            pair[1].ki.dwFlags |= KEYEVENTF_KEYUP;
            sendInputs(2, pair);
        }
    } else if (type == "pointer" || type == "wheel") {
        auto xv = e["x"], yv = e["y"];
        if (!xv.isNum() || !yv.isNum()) return;
        int64_t button = 0;
        if (type == "pointer") {
            if (action == "down" || action == "up") {
                button = e.i64("button", 0);
                if (button < 0 || button >= static_cast<int64_t>(kMouseButtonCount)) return;
            }
            const int64_t rawSeq = e.i64("seq", 0);
            const uint32_t seq = rawSeq > 0 ? static_cast<uint32_t>(rawSeq) : 0;
            if (seq != 0) {
                if (action == "move" && hasPointerSeq_ && static_cast<int32_t>(seq - lastPointerSeq_) <= 0) return;
                if (!hasPointerSeq_ || static_cast<int32_t>(seq - lastPointerSeq_) > 0) {
                    lastPointerSeq_ = seq;
                    hasPointerSeq_ = true;
                }
            }
        }
        auto coord = [&](JsonVal v, LONG lo, LONG hi, int origin, int extent) {
            const double pixel = lo + std::clamp(v.num(), 0., 1.) * (hi - lo - 1);
            return LONG(std::clamp((pixel - GetSystemMetrics(origin)) * 65535. / std::max(1, GetSystemMetrics(extent)-1), 0., 65535.));
        };
        mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            coord(xv, bounds_.left, bounds_.right, SM_XVIRTUALSCREEN, SM_CXVIRTUALSCREEN),
            coord(yv, bounds_.top, bounds_.bottom, SM_YVIRTUALSCREEN, SM_CYVIRTUALSCREEN));
        if (type == "wheel") {
            auto dy = LONG(std::clamp(-e.num("dy", 0.), -2000., 2000.));
            auto dx = LONG(std::clamp(e.num("dx", 0.), -2000., 2000.));
            if (dy) mouse(MOUSEEVENTF_WHEEL, 0, 0, dy);
            if (dx) mouse(MOUSEEVENTF_HWHEEL, 0, 0, dx);
        } else if (action == "down" || action == "up") {
            mouseButton(static_cast<uint8_t>(button), action == "down");
        }
    }
}
void Input::release() {
    std::lock_guard lock(mutex_);
    for (unsigned w = 0; w < 4; ++w) {
        uint64_t bits = keys_[w];
        keys_[w] = 0;
        for (unsigned b = 0; bits; ++b, bits >>= 1u) {
            if (bits & 1ULL) sendKey(static_cast<uint8_t>(w * 64u + b), true);
        }
    }
    for (unsigned btn = 0; btn < kMouseButtonCount; ++btn) {
        if (buttons_ & (1u << btn)) mouse(upFlags[btn], 0, 0, buttonData[btn]);
    }
    buttons_ = 0;
    releaseAllGamepadsLocked();
}

Input::~Input() {
    // No lock here: destruction must not race receiveBinary/release by
    // contract, and locking could deadlock if destroyed from a sink
    // callback running under mutex_.
    releaseAllGamepadsLocked();
}

void Input::releaseGamepadLocked(unsigned index) {
    if (index >= 4 || !vigemTargets_[index]) return;
    auto* target = static_cast<PVIGEM_TARGET>(vigemTargets_[index]);
    vigemTargets_[index] = nullptr;
    if (vigemClient_) {
        vigem_target_remove(static_cast<PVIGEM_CLIENT>(vigemClient_), target);
    }
    vigem_target_free(target);
}

void Input::releaseAllGamepadsLocked() {
    for (unsigned i = 0; i < 4; ++i) releaseGamepadLocked(i);
    if (vigemClient_) {
        auto* client = static_cast<PVIGEM_CLIENT>(vigemClient_);
        vigemClient_ = nullptr;
        vigem_disconnect(client);
        vigem_free(client);
    }
}

void Input::handleGamepad(uint8_t index, uint16_t buttons, uint8_t lt, uint8_t rt,
                          int16_t lx, int16_t ly, int16_t rx, int16_t ry, uint8_t flags) {
    if (index >= 4) return;
    if (flags == 0) {
        releaseGamepadLocked(index);
        bool anyLeft = false;
        for (void* t : vigemTargets_) anyLeft = anyLeft || t != nullptr;
        if (!anyLeft && vigemClient_) {
            auto* client = static_cast<PVIGEM_CLIENT>(vigemClient_);
            vigemClient_ = nullptr;
            vigem_disconnect(client);
            vigem_free(client);
        }
        return;
    }
    if (flags != 1) return;

    const int64_t nowMs = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now().time_since_epoch()).count();
    // Backoff: after a failed connect/add (typically ViGEmBus not
    // installed), ignore gamepad packets for 5 seconds instead of
    // retrying the device probe on every packet.
    auto noteFailure = [&] { vigemRetryAfterMs_ = nowMs + 5000; };

    if (!vigemTargets_[index]) {
        if (nowMs < vigemRetryAfterMs_) return;
        if (!vigemClient_) {
            PVIGEM_CLIENT client = vigem_alloc();
            if (!client) { noteFailure(); return; }
            if (vigem_connect(client) != VIGEM_ERROR_NONE) {
                vigem_free(client);
                noteFailure();
                return;
            }
            vigemClient_ = client;
        }
        PVIGEM_TARGET target = vigem_target_x360_alloc();
        if (!target) { noteFailure(); return; }
        if (vigem_target_add(static_cast<PVIGEM_CLIENT>(vigemClient_), target) != VIGEM_ERROR_NONE) {
            vigem_target_free(target);
            noteFailure();
            return;
        }
        vigemTargets_[index] = target;
        vigemRetryAfterMs_ = 0;
    }

    XUSB_REPORT report{};
    report.wButtons = buttons;
    report.bLeftTrigger = lt;
    report.bRightTrigger = rt;
    report.sThumbLX = lx;
    report.sThumbLY = ly;
    report.sThumbRX = rx;
    report.sThumbRY = ry;
    if (vigem_target_x360_update(static_cast<PVIGEM_CLIENT>(vigemClient_),
                                 static_cast<PVIGEM_TARGET>(vigemTargets_[index]),
                                 report) != VIGEM_ERROR_NONE) {
        // Bus likely vanished; drop everything and back off before retry.
        releaseAllGamepadsLocked();
        noteFailure();
    }
}
}
