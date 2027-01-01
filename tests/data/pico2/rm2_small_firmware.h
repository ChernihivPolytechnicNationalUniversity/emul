#define CYW43_WIFI_FW_LEN 1024
#define CYW43_CLM_LEN 64

static const uint8_t __attribute__((aligned(4))) wifi_small_firmware[1024 + 64] = {
    [4] = 0x65, 0x14,
    [900] = 'V', 'e', 'r', 's', 'i', 'o', 'n', ':', ' ', '0',
    [1024 - 16 - 2] = 120,
    [1024] = 'C', 'L', 'M',
};
static const uintptr_t fw_data = (uintptr_t)&wifi_small_firmware[0];
