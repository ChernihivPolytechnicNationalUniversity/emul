#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "bflb_gpio.h"
#include "board.h"
#include "bluetooth.h"
#include "bt_uuid.h"
#include "btble_lib_api.h"
#include "conn.h"
#include "gatt.h"
#include "hci_core.h"
#include "hci_driver.h"

#define BUTTON GPIO_PIN_11
#define LAMP GPIO_PIN_15
#define AUTOMATION_IO BT_UUID_DECLARE_16(0x1815)
#define DIGITAL BT_UUID_DECLARE_16(0x2a56)
#define BUTTON_VALUE 5

static struct bflb_device_s *gpio;
static uint8_t lamp;
static uint8_t pressed;

static ssize_t read_state(struct bt_conn *conn, const struct bt_gatt_attr *attr, void *buf, u16_t len, u16_t offset)
{
    return bt_gatt_attr_read(conn, attr, buf, len, offset, attr->user_data, 1);
}

static ssize_t write_lamp(struct bt_conn *conn, const struct bt_gatt_attr *attr, const void *buf, u16_t len, u16_t offset, u8_t flags)
{
    if (len != 1 || offset) return BT_GATT_ERR(BT_ATT_ERR_INVALID_ATTRIBUTE_LEN);
    lamp = *(const uint8_t *)buf != 0;
    if (lamp) bflb_gpio_set(gpio, LAMP);
    else bflb_gpio_reset(gpio, LAMP);
    printf("lamp %s\r\n", lamp ? "on" : "off");
    return len;
}

static void on_subscribe(const struct bt_gatt_attr *attr, u16_t value)
{
    printf("button notifications %s\r\n", value & BT_GATT_CCC_NOTIFY ? "on" : "off");
}

static struct bt_gatt_attr table[] = {
    BT_GATT_PRIMARY_SERVICE(AUTOMATION_IO),
    BT_GATT_CHARACTERISTIC(DIGITAL, BT_GATT_CHRC_READ | BT_GATT_CHRC_WRITE, BT_GATT_PERM_READ | BT_GATT_PERM_WRITE, read_state, write_lamp, &lamp),
    BT_GATT_CUD("Lamp", BT_GATT_PERM_READ),
    BT_GATT_CHARACTERISTIC(DIGITAL, BT_GATT_CHRC_READ | BT_GATT_CHRC_NOTIFY, BT_GATT_PERM_READ, read_state, NULL, &pressed),
    BT_GATT_CCC(on_subscribe, BT_GATT_PERM_READ | BT_GATT_PERM_WRITE),
    BT_GATT_CUD("Button", BT_GATT_PERM_READ),
};
static struct bt_gatt_service service = BT_GATT_SERVICE(table);

static const struct bt_data advert[] = {
    BT_DATA_BYTES(BT_DATA_FLAGS, BT_LE_AD_NO_BREDR | BT_LE_AD_GENERAL),
    BT_DATA_BYTES(BT_DATA_UUID16_ALL, 0x15, 0x18),
    BT_DATA(BT_DATA_NAME_COMPLETE, "M0S lamp", 8),
};

static void advertise(void)
{
    int error = bt_le_adv_start(BT_LE_ADV_CONN, advert, ARRAY_SIZE(advert), NULL, 0);
    printf(error ? "cannot advertise: %d\r\n" : "advertising as M0S lamp\r\n", error);
}

static void on_connected(struct bt_conn *conn, u8_t error)
{
    printf(error ? "connection failed: %u\r\n" : "connected\r\n", error);
}

static void on_disconnected(struct bt_conn *conn, u8_t reason)
{
    printf("disconnected, reason 0x%02x\r\n", reason);
    advertise();
}

static struct bt_conn_cb callbacks = { .connected = on_connected, .disconnected = on_disconnected };

static void on_ready(int error)
{
    if (error) {
        printf("Bluetooth did not start: %d\r\n", error);
        return;
    }
    bt_conn_cb_register(&callbacks);
    bt_gatt_service_register(&service);
    advertise();
}

static void run(void *unused)
{
    btble_controller_init(configMAX_PRIORITIES - 1);
    hci_driver_init();
    bt_enable(on_ready);
    for (;;) {
        uint8_t now = !bflb_gpio_read(gpio, BUTTON);
        if (now != pressed) {
            pressed = now;
            bt_gatt_notify(NULL, &table[BUTTON_VALUE], &pressed, 1);
        }
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}

int main(void)
{
    gpio = bflb_device_get_by_name("gpio");
    bflb_gpio_init(gpio, LAMP, GPIO_OUTPUT | GPIO_FLOAT | GPIO_DRV_1);
    bflb_gpio_reset(gpio, LAMP);
    bflb_gpio_init(gpio, BUTTON, GPIO_INPUT | GPIO_PULLUP | GPIO_SMT_EN);
    return xTaskCreate(run, "lamp", 1024, NULL, 5, NULL) != pdPASS;
}
