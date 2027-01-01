#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "FreeRTOS.h"
#include "task.h"
#include "bflb_uart.h"
#include "board.h"
#include "bluetooth.h"
#include "bt_uuid.h"
#include "btble_lib_api.h"
#include "conn.h"
#include "gatt.h"
#include "hci_core.h"
#include "hci_driver.h"

#define WORDS 4
#define SAFE BT_UUID_DECLARE_16(0x1815)
#define DIGITAL BT_UUID_DECLARE_16(0x2a56)
#define PLACES 12

static struct bt_conn *link;
static char wanted[32];
static uint8_t secret = 7;
static struct bt_gatt_discover_params search;
static struct bt_gatt_subscribe_params subscription;
static struct { uint16_t handle; uint8_t properties; } places[PLACES];
static int found;

static ssize_t read_secret(struct bt_conn *conn, const struct bt_gatt_attr *attr, void *buf, u16_t len, u16_t offset)
{
    return bt_gatt_attr_read(conn, attr, buf, len, offset, &secret, 1);
}

static ssize_t write_secret(struct bt_conn *conn, const struct bt_gatt_attr *attr, const void *buf, u16_t len, u16_t offset, u8_t flags)
{
    secret = *(const uint8_t *)buf;
    printf("SECRET %u\r\n", secret);
    return len;
}

static struct bt_gatt_attr table[] = {
    BT_GATT_PRIMARY_SERVICE(SAFE),
    BT_GATT_CHARACTERISTIC(DIGITAL, BT_GATT_CHRC_READ | BT_GATT_CHRC_WRITE, BT_GATT_PERM_READ_AUTHEN | BT_GATT_PERM_WRITE_AUTHEN, read_secret, write_secret, NULL),
    BT_GATT_CUD("Safe", BT_GATT_PERM_READ),
};
static struct bt_gatt_service service = BT_GATT_SERVICE(table);

static void show_passkey(struct bt_conn *conn, unsigned int passkey)
{
    printf("PASSKEY %06u\r\n", passkey);
}

static void cancel(struct bt_conn *conn)
{
    printf("PAIRING CANCELLED\r\n");
}

static void paired(struct bt_conn *conn, bool bonded)
{
    printf("PAIRED\r\n");
}

static void not_paired(struct bt_conn *conn, enum bt_security_err reason)
{
    printf("NOT PAIRED %d\r\n", reason);
}

static void compare(struct bt_conn *conn, unsigned int passkey)
{
    printf("COMPARE %06u\r\n", passkey);
    bt_conn_auth_passkey_confirm(conn);
}

static const struct bt_conn_auth_cb screen_and_buttons = { .passkey_display = show_passkey, .passkey_confirm = compare, .cancel = cancel, .pairing_complete = paired, .pairing_failed = not_paired };
static const struct bt_conn_auth_cb display = { .passkey_display = show_passkey, .cancel = cancel, .pairing_complete = paired, .pairing_failed = not_paired };

static void on_connected(struct bt_conn *conn, u8_t error)
{
    printf("CONNECTED %u\r\n", error);
    if (!error) link = conn;
}

static void on_disconnected(struct bt_conn *conn, u8_t reason)
{
    printf("DISCONNECTED %02x\r\n", reason);
    link = NULL;
}

static void on_security(struct bt_conn *conn, bt_security_t level, enum bt_security_err error)
{
    printf("SECURITY %d %d\r\n", level, error);
}

static bool on_request(struct bt_conn *conn, struct bt_le_conn_param *param)
{
    return true;
}

static void on_parameters(struct bt_conn *conn, u16_t interval, u16_t latency, u16_t timeout)
{
    printf("INTERVAL %u %u %u\r\n", interval, latency, timeout);
}

static struct bt_conn_cb callbacks = { .connected = on_connected, .disconnected = on_disconnected, .security_changed = on_security, .le_param_req = on_request, .le_param_updated = on_parameters };

static bool named(struct bt_data *data, void *match)
{
    if (data->type != BT_DATA_NAME_COMPLETE || data->data_len != strlen(wanted) || memcmp(data->data, wanted, data->data_len)) return true;
    *(bool *)match = true;
    return false;
}

static void on_advert(const bt_addr_le_t *address, s8_t rssi, u8_t type, struct net_buf_simple *payload)
{
    bool match = false;
    if (type != BT_LE_ADV_IND && type != BT_LE_ADV_SCAN_RSP) return;
    bt_data_parse(payload, named, &match);
    if (!match) return;
    printf("FOUND %s %d\r\n", wanted, rssi);
    bt_le_scan_stop();
    if (!bt_conn_create_le(address, BT_LE_CONN_PARAM_DEFAULT)) printf("NOT CONNECTING\r\n");
}

static u8_t on_notify(struct bt_conn *conn, struct bt_gatt_subscribe_params *params, const void *data, u16_t length)
{
    if (!data) return BT_GATT_ITER_STOP;
    printf("NOTIFIED %u\r\n", *(const uint8_t *)data);
    return BT_GATT_ITER_CONTINUE;
}

static u8_t on_found(struct bt_conn *conn, const struct bt_gatt_attr *attr, struct bt_gatt_discover_params *params)
{
    if (!attr) {
        printf("DISCOVERED %d\r\n", found);
        return BT_GATT_ITER_STOP;
    }
    struct bt_gatt_chrc *chrc = attr->user_data;
    if (found < PLACES) {
        places[found].handle = attr->handle + 1;
        places[found].properties = chrc->properties;
        printf("PLACE %d %04x %02x\r\n", found, BT_UUID_16(chrc->uuid)->val, chrc->properties);
        found++;
    }
    return BT_GATT_ITER_CONTINUE;
}

static u8_t on_read(struct bt_conn *conn, u8_t error, struct bt_gatt_read_params *params, const void *data, u16_t length)
{
    if (error) printf("READ ERROR %u\r\n", error);
    else if (data) printf("READ %u\r\n", *(const uint8_t *)data);
    return BT_GATT_ITER_STOP;
}

static void on_written(struct bt_conn *conn, u8_t error, struct bt_gatt_write_params *params)
{
    printf("WRITTEN %u\r\n", error);
}

static int act(int count, char **word)
{
    static struct bt_gatt_read_params reading;
    static struct bt_gatt_write_params writing;
    static uint8_t byte;
    int place = count > 1 ? atoi(word[1]) : 0;
    if (!strcmp(word[0], "lock")) {
        const struct bt_data advert[] = { BT_DATA_BYTES(BT_DATA_FLAGS, BT_LE_AD_NO_BREDR | BT_LE_AD_GENERAL) };
        const struct bt_data answer[] = { BT_DATA(BT_DATA_NAME_COMPLETE, "M0S safe", 8) };
        bt_conn_auth_cb_register(count > 1 ? &screen_and_buttons : &display);
        bt_gatt_service_register(&service);
        return bt_le_adv_start(BT_LE_ADV_CONN, advert, 1, answer, 1);
    }
    if (!strcmp(word[0], "find") && count > 1) {
        strncpy(wanted, word[1], sizeof(wanted) - 1);
        for (char *at = wanted; *at; at++) if (*at == '_') *at = ' ';
        return bt_le_scan_start(BT_LE_SCAN_ACTIVE, on_advert);
    }
    if (!link) return -1;
    if (!strcmp(word[0], "list")) {
        found = 0;
        search = (struct bt_gatt_discover_params){ .func = on_found, .start_handle = 1, .end_handle = 0xffff, .type = BT_GATT_DISCOVER_CHARACTERISTIC };
        return bt_gatt_discover(link, &search);
    }
    if (!strcmp(word[0], "read")) {
        reading = (struct bt_gatt_read_params){ .func = on_read, .handle_count = 1, .single = { .handle = places[place].handle } };
        return bt_gatt_read(link, &reading);
    }
    if (!strcmp(word[0], "write") && count > 2) {
        byte = atoi(word[2]);
        writing = (struct bt_gatt_write_params){ .func = on_written, .handle = places[place].handle, .data = &byte, .length = 1 };
        return bt_gatt_write(link, &writing);
    }
    if (!strcmp(word[0], "hear")) {
        subscription = (struct bt_gatt_subscribe_params){ .notify = on_notify, .value = BT_GATT_CCC_NOTIFY, .value_handle = places[place].handle, .ccc_handle = places[place].handle + 1 };
        return bt_gatt_subscribe(link, &subscription);
    }
    if (!strcmp(word[0], "pace") && count > 1) return bt_conn_le_param_update(link, BT_LE_CONN_PARAM(place, place, 0, 100));
    if (!strcmp(word[0], "part")) return bt_conn_disconnect(link, BT_HCI_ERR_REMOTE_USER_TERM_CONN);
    return -2;
}

static void on_ready(int error)
{
    bt_conn_cb_register(&callbacks);
    printf("READY %d\r\n", error);
}

static void bench(void *unused)
{
    static char line[64];
    size_t used = 0;
    struct bflb_device_s *uart = bflb_device_get_by_name("uart0");
    btble_controller_init(configMAX_PRIORITIES - 1);
    hci_driver_init();
    bt_enable(on_ready);
    for (;;) {
        int c = bflb_uart_getchar(uart);
        if (c < 0) vTaskDelay(1);
        else if (c == '\r') {
            char *word[WORDS] = { 0 };
            int count = 0;
            line[used] = 0;
            used = 0;
            for (char *at = strtok(line, " "); at && count < WORDS; at = strtok(NULL, " ")) word[count++] = at;
            if (count) printf("%s %d\r\n", word[0], act(count, word));
        } else if (c != '\n' && used < sizeof(line) - 1) line[used++] = c;
    }
}

int main(void)
{
    return xTaskCreate(bench, "bench", 2048, NULL, 5, NULL) != pdPASS;
}
