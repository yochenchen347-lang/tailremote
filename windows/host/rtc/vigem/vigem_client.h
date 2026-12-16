// Original lightweight ViGEmBus user-mode client, written for TailRemote.
//
// This is NOT the upstream ViGEmClient source code. It is a small original
// implementation that talks to an already-installed ViGEmBus driver through
// its public IOCTL protocol (device interface GUID + buffered IOCTLs).
// The API shape intentionally mirrors the well-known ViGEmClient usage
// pattern (alloc / connect / target add / update / remove / disconnect) so
// call sites read familiarly, but no upstream code is included.
//
// If the ViGEmBus driver is not installed, every entry point fails safely
// with an error code; nothing here aborts, throws across the boundary, or
// blocks indefinitely.
#pragma once

#include <cstdint>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct VIGEM_CLIENT_T* PVIGEM_CLIENT;
typedef struct VIGEM_TARGET_T* PVIGEM_TARGET;

typedef enum VIGEM_ERROR {
    VIGEM_ERROR_NONE = 0,
    VIGEM_ERROR_INVALID_ARGUMENT,
    VIGEM_ERROR_OUT_OF_MEMORY,
    VIGEM_ERROR_BUS_NOT_FOUND,     // ViGEmBus driver/device not present
    VIGEM_ERROR_BUS_ACCESS_FAILED, // device found but could not be opened
    VIGEM_ERROR_VERSION_MISMATCH,
    VIGEM_ERROR_TARGET_ADD_FAILED,
    VIGEM_ERROR_TARGET_REMOVE_FAILED,
    VIGEM_ERROR_UPDATE_FAILED,
    VIGEM_ERROR_NOT_CONNECTED,
} VIGEM_ERROR;

// Xbox 360 (XUSB) report, 12 bytes, layout matches the ViGEmBus protocol.
// wButtons uses the XInput XUSB_GAMEPAD bitmask:
//   0:DPAD_UP 1:DPAD_DOWN 2:DPAD_LEFT 3:DPAD_RIGHT 4:START 5:BACK
//   6:LEFT_THUMB 7:RIGHT_THUMB 8:LEFT_SHOULDER 9:RIGHT_SHOULDER
//   12:A 13:B 14:X 15:Y
typedef struct XUSB_REPORT {
    uint16_t wButtons;
    uint8_t bLeftTrigger;
    uint8_t bRightTrigger;
    int16_t sThumbLX;
    int16_t sThumbLY;
    int16_t sThumbRX;
    int16_t sThumbRY;
} XUSB_REPORT;

PVIGEM_CLIENT vigem_alloc(void);
void vigem_free(PVIGEM_CLIENT client);

VIGEM_ERROR vigem_connect(PVIGEM_CLIENT client);
void vigem_disconnect(PVIGEM_CLIENT client);

PVIGEM_TARGET vigem_target_x360_alloc(void);
void vigem_target_free(PVIGEM_TARGET target);

VIGEM_ERROR vigem_target_add(PVIGEM_CLIENT client, PVIGEM_TARGET target);
VIGEM_ERROR vigem_target_remove(PVIGEM_CLIENT client, PVIGEM_TARGET target);
VIGEM_ERROR vigem_target_x360_update(PVIGEM_CLIENT client, PVIGEM_TARGET target, XUSB_REPORT report);

#ifdef __cplusplus
}
#endif
