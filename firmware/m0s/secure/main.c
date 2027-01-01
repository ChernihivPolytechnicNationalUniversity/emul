#include "bflb_efuse.h"
#include "bflb_flash.h"
#include "bflb_sec_aes.h"
#include "bflb_sec_sha.h"
#include "bflb_sec_trng.h"
#include "board.h"
#include <stdio.h>

#define SPARE 0x3F3000

static ATTR_NOCACHE_NOINIT_RAM_SECTION struct bflb_sha256_ctx_s sha_state;
static ATTR_NOCACHE_NOINIT_RAM_SECTION uint8_t in[64], out[64];
static uint8_t page[256], back[256];

static void show(const char *name, const uint8_t *data, int count)
{
    printf("%s ", name);
    for (int n = 0; n < count; n++) printf("%02x", data[n]);
    printf("\r\n");
}

int main(void)
{
    static const uint8_t key[16] = { 0x2b, 0x7e, 0x15, 0x16, 0x28, 0xae, 0xd2, 0xa6, 0xab, 0xf7, 0x15, 0x88, 0x09, 0xcf, 0x4f, 0x3c };
    static const uint8_t block[16] = { 0x6b, 0xc1, 0xbe, 0xe2, 0x2e, 0x40, 0x9f, 0x96, 0xe9, 0x3d, 0x7e, 0x11, 0x73, 0x93, 0x17, 0x2a };
    struct bflb_device_s *sha = bflb_device_get_by_name("sec_sha");
    struct bflb_device_s *aes = bflb_device_get_by_name("sec_aes");

    memcpy(in, "abc", 3);
    bflb_sha_init(sha, SHA_MODE_SHA256);
    bflb_sha256_start(sha, &sha_state);
    bflb_sha256_update(sha, &sha_state, in, 3);
    bflb_sha256_finish(sha, &sha_state, out);
    show("SHA-256", out, 32);

    memcpy(in, block, 16);
    bflb_aes_init(aes);
    bflb_aes_set_mode(aes, AES_MODE_ECB);
    bflb_aes_setkey(aes, key, 128);
    bflb_aes_encrypt(aes, in, NULL, out, 16);
    show("AES-128", out, 16);
    bflb_aes_deinit(aes);

    bflb_trng_read(NULL, in);
    bflb_trng_read(NULL, out);
    printf("TRNG %s\r\n", memcmp(in, out, 32) ? "differs" : "repeats");

    for (int n = 0; n < 256; n++) page[n] = n ^ 0x5a;
    int bad = bflb_flash_erase(SPARE, 4096);
    bad |= bflb_flash_read(SPARE, back, 256);
    for (int n = 0; n < 256; n++) bad |= back[n] != 0xff;
    bad |= bflb_flash_write(SPARE, page, 256);
    bad |= bflb_flash_read(SPARE, back, 256);
    printf("FLASH %s\r\n", bad || memcmp(page, back, 256) ? "bad" : "good");

    bflb_efuse_device_info_type info;
    uint8_t id[8];
    bflb_efuse_get_device_info(&info);
    bflb_efuse_get_chipid(id);
    printf("CHIP %s %s\r\n", info.package_name, info.flash_info_name);
    show("ID", id, 6);
    for (;;) __asm__ volatile("wfi");
}
