// Original lightweight ViGEmBus user-mode client, written for TailRemote.
// See vigem_client.h for provenance notes. This file only uses Win32
// SetupAPI + DeviceIoControl against the public ViGEmBus IOCTL protocol;
// it has no dependency on any other TailRemote header.
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include "vigem_client.h"

#include <windows.h>
#include <setupapi.h>

#include <memory>
#include <new>

static_assert(sizeof(XUSB_REPORT) == 12, "XUSB_REPORT must be 12 bytes");

struct VIGEM_CLIENT_T {
    HANDLE bus = INVALID_HANDLE_VALUE;
};

struct VIGEM_TARGET_T {
    ULONG serial = 0; // 0 = not plugged in
};

namespace {

// ViGEmBus device interface GUID {96E42B22-F5E9-42F8-B043-ED0F932F014F}.
constexpr GUID kVigemBusInterfaceGuid = {
    0x96E42B22, 0xF5E9, 0x42F8, {0xB0, 0x43, 0xED, 0x0F, 0x93, 0x2F, 0x01, 0x4F}};

// IOCTL codes: CTL_CODE(FILE_DEVICE_BUS_EXTENDER=0x2a, function,
// METHOD_BUFFERED, FILE_WRITE_ACCESS).
constexpr DWORD kIoctlPluginTarget = 0x002AA004;    // function 0x801
constexpr DWORD kIoctlUnplugTarget = 0x002AA008;    // function 0x802
constexpr DWORD kIoctlCheckVersion = 0x002AA00C;    // function 0x803
constexpr DWORD kIoctlWaitDeviceReady = 0x002AA010; // function 0x804
constexpr DWORD kIoctlXusbSubmitReport = 0x002AA808; // function 0xA02

constexpr ULONG kVigemProtocolVersion = 0x0001;
constexpr ULONG kTargetTypeXbox360Wired = 0;
constexpr USHORT kXbox360VendorId = 0x045E;
constexpr USHORT kXbox360ProductId = 0x028E;
constexpr ULONG kMaxSerialProbe = 16;

#pragma pack(push, 1)
struct PluginPayload {
    ULONG size;
    ULONG serialNo;
    ULONG targetType;
    USHORT vendorId;
    USHORT productId;
};
struct SerialPayload {
    ULONG size;
    ULONG serialNo;
};
struct VersionPayload {
    ULONG size;
    ULONG version;
};
struct SubmitReportPayload {
    ULONG size;
    ULONG serialNo;
    XUSB_REPORT report;
};
#pragma pack(pop)

static_assert(sizeof(PluginPayload) == 16, "PluginPayload layout");
static_assert(sizeof(SerialPayload) == 8, "SerialPayload layout");
static_assert(sizeof(VersionPayload) == 8, "VersionPayload layout");
static_assert(sizeof(SubmitReportPayload) == 20, "SubmitReportPayload layout");

bool ioctl(HANDLE bus, DWORD code, void* payload, DWORD payloadSize) {
    DWORD returned = 0;
    // METHOD_BUFFERED: the same buffer is used for in/out.
    return DeviceIoControl(bus, code, payload, payloadSize, payload, payloadSize,
                           &returned, nullptr) != FALSE;
}

// Opens the first reachable ViGEmBus device interface. Returns
// INVALID_HANDLE_VALUE when the driver is absent or cannot be opened.
HANDLE openBusDevice() {
    HDEVINFO devInfo = SetupDiGetClassDevsW(&kVigemBusInterfaceGuid, nullptr, nullptr,
                                            DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
    if (devInfo == INVALID_HANDLE_VALUE) return INVALID_HANDLE_VALUE;

    HANDLE bus = INVALID_HANDLE_VALUE;
    for (DWORD index = 0; bus == INVALID_HANDLE_VALUE; ++index) {
        SP_DEVICE_INTERFACE_DATA iface{};
        iface.cbSize = sizeof(iface);
        if (!SetupDiEnumDeviceInterfaces(devInfo, nullptr, &kVigemBusInterfaceGuid, index, &iface)) {
            break; // no more interfaces (ERROR_NO_MORE_ITEMS) or error
        }
        DWORD required = 0;
        SetupDiGetDeviceInterfaceDetailW(devInfo, &iface, nullptr, 0, &required, nullptr);
        if (required == 0) continue;
        // nothrow allocation: this project builds with exceptions disabled.
        std::unique_ptr<char[]> buffer(new (std::nothrow) char[required]);
        if (!buffer) continue;
        auto* detail = reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W*>(buffer.get());
        detail->cbSize = sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W);
        if (!SetupDiGetDeviceInterfaceDetailW(devInfo, &iface, detail, required, nullptr, nullptr)) {
            continue;
        }
        bus = CreateFileW(detail->DevicePath, GENERIC_READ | GENERIC_WRITE,
                          FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING,
                          FILE_ATTRIBUTE_NORMAL, nullptr);
        // On failure bus stays INVALID_HANDLE_VALUE and we try the next
        // interface, if any.
    }
    SetupDiDestroyDeviceInfoList(devInfo);
    return bus;
}

} // namespace

extern "C" {

PVIGEM_CLIENT vigem_alloc(void) {
    return new (std::nothrow) VIGEM_CLIENT_T();
}

void vigem_free(PVIGEM_CLIENT client) {
    if (!client) return;
    vigem_disconnect(client);
    delete client;
}

VIGEM_ERROR vigem_connect(PVIGEM_CLIENT client) {
    if (!client) return VIGEM_ERROR_INVALID_ARGUMENT;
    if (client->bus != INVALID_HANDLE_VALUE) return VIGEM_ERROR_NONE;
    HANDLE bus = openBusDevice();
    if (bus == INVALID_HANDLE_VALUE) return VIGEM_ERROR_BUS_NOT_FOUND;
    VersionPayload payload{sizeof(VersionPayload), kVigemProtocolVersion};
    if (!ioctl(bus, kIoctlCheckVersion, &payload, sizeof(payload))) {
        CloseHandle(bus);
        return VIGEM_ERROR_VERSION_MISMATCH;
    }
    client->bus = bus;
    return VIGEM_ERROR_NONE;
}

void vigem_disconnect(PVIGEM_CLIENT client) {
    if (!client) return;
    if (client->bus != INVALID_HANDLE_VALUE) {
        CloseHandle(client->bus);
        client->bus = INVALID_HANDLE_VALUE;
    }
}

PVIGEM_TARGET vigem_target_x360_alloc(void) {
    return new (std::nothrow) VIGEM_TARGET_T();
}

void vigem_target_free(PVIGEM_TARGET target) {
    // Callers should vigem_target_remove() first; freeing alone does not
    // talk to the bus (mirrors the usual alloc/free pairing).
    delete target;
}

VIGEM_ERROR vigem_target_add(PVIGEM_CLIENT client, PVIGEM_TARGET target) {
    if (!client || !target) return VIGEM_ERROR_INVALID_ARGUMENT;
    if (client->bus == INVALID_HANDLE_VALUE) return VIGEM_ERROR_NOT_CONNECTED;
    if (target->serial != 0) return VIGEM_ERROR_NONE; // already plugged in
    for (ULONG serial = 1; serial <= kMaxSerialProbe; ++serial) {
        PluginPayload payload{sizeof(PluginPayload), serial, kTargetTypeXbox360Wired,
                              kXbox360VendorId, kXbox360ProductId};
        if (!ioctl(client->bus, kIoctlPluginTarget, &payload, sizeof(payload))) {
            continue; // serial taken or transient failure: try the next one
        }
        SerialPayload wait{sizeof(SerialPayload), serial};
        if (!ioctl(client->bus, kIoctlWaitDeviceReady, &wait, sizeof(wait))) {
            SerialPayload unplug{sizeof(SerialPayload), serial};
            ioctl(client->bus, kIoctlUnplugTarget, &unplug, sizeof(unplug));
            return VIGEM_ERROR_TARGET_ADD_FAILED;
        }
        target->serial = serial;
        return VIGEM_ERROR_NONE;
    }
    return VIGEM_ERROR_TARGET_ADD_FAILED;
}

VIGEM_ERROR vigem_target_remove(PVIGEM_CLIENT client, PVIGEM_TARGET target) {
    if (!client || !target) return VIGEM_ERROR_INVALID_ARGUMENT;
    if (target->serial == 0) return VIGEM_ERROR_NONE;
    const ULONG serial = target->serial;
    target->serial = 0;
    if (client->bus == INVALID_HANDLE_VALUE) return VIGEM_ERROR_NOT_CONNECTED;
    SerialPayload payload{sizeof(SerialPayload), serial};
    if (!ioctl(client->bus, kIoctlUnplugTarget, &payload, sizeof(payload))) {
        return VIGEM_ERROR_TARGET_REMOVE_FAILED;
    }
    return VIGEM_ERROR_NONE;
}

VIGEM_ERROR vigem_target_x360_update(PVIGEM_CLIENT client, PVIGEM_TARGET target, XUSB_REPORT report) {
    if (!client || !target) return VIGEM_ERROR_INVALID_ARGUMENT;
    if (client->bus == INVALID_HANDLE_VALUE) return VIGEM_ERROR_NOT_CONNECTED;
    if (target->serial == 0) return VIGEM_ERROR_TARGET_ADD_FAILED;
    SubmitReportPayload payload{sizeof(SubmitReportPayload), target->serial, report};
    if (!ioctl(client->bus, kIoctlXusbSubmitReport, &payload, sizeof(payload))) {
        return VIGEM_ERROR_UPDATE_FAILED;
    }
    return VIGEM_ERROR_NONE;
}

} // extern "C"
