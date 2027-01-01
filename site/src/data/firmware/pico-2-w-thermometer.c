#include <stdio.h>
#include "btstack.h"
#include "pico/stdlib.h"
#include "pico/cyw43_arch.h"
#include "hardware/adc.h"

#define SENSOR 26
#define PERIOD_MS 200

static const uint8_t advert[] = {
    2, BLUETOOTH_DATA_TYPE_FLAGS, 0x06,
    17, BLUETOOTH_DATA_TYPE_COMPLETE_LOCAL_NAME, 'P', 'i', 'c', 'o', ' ', 't', 'h', 'e', 'r', 'm', 'o', 'm', 'e', 't', 'e', 'r',
    3, BLUETOOTH_DATA_TYPE_COMPLETE_LIST_OF_16_BIT_SERVICE_CLASS_UUIDS, 0x1a, 0x18,
};
static btstack_packet_callback_registration_t events;
static btstack_timer_source_t timer;
static hci_con_handle_t phone = HCI_CON_HANDLE_INVALID;
static uint16_t temperature;
static int16_t hundredths, told;
static bool wanted;

static void measure(btstack_timer_source_t *ts) {
    hundredths = adc_read() * 5000 / 4095;
    int change = hundredths - told;
    if (wanted && (change > 10 || change < -10)) att_server_request_can_send_now_event(phone);
    btstack_run_loop_set_timer(ts, PERIOD_MS);
    btstack_run_loop_add_timer(ts);
}

static uint16_t on_read(hci_con_handle_t from, uint16_t handle, uint16_t offset, uint8_t *buffer, uint16_t size) {
    if (handle != temperature) return 0;
    return att_read_callback_handle_blob((uint8_t *)&hundredths, sizeof(hundredths), offset, buffer, size);
}

static int on_write(hci_con_handle_t from, uint16_t handle, uint16_t mode, uint16_t offset, uint8_t *data, uint16_t size) {
    if (handle == temperature + 1) wanted = little_endian_read_16(data, 0) & 1;
    return 0;
}

static void on_event(uint8_t type, uint16_t channel, uint8_t *packet, uint16_t size) {
    if (type != HCI_EVENT_PACKET) return;
    switch (hci_event_packet_get_type(packet)) {
    case BTSTACK_EVENT_STATE:
        if (btstack_event_state_get_state(packet) != HCI_STATE_WORKING) return;
        bd_addr_t nobody = { 0 };
        gap_advertisements_set_params(160, 160, 0, 0, nobody, 7, 0);
        gap_advertisements_set_data(sizeof(advert), (uint8_t *)advert);
        gap_advertisements_enable(1);
        printf("advertising\n");
        break;
    case ATT_EVENT_CONNECTED:
        phone = att_event_connected_get_handle(packet);
        cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 1);
        printf("connected\n");
        break;
    case ATT_EVENT_DISCONNECTED:
        phone = HCI_CON_HANDLE_INVALID;
        wanted = false;
        cyw43_arch_gpio_put(CYW43_WL_GPIO_LED_PIN, 0);
        printf("disconnected\n");
        break;
    case ATT_EVENT_CAN_SEND_NOW:
        told = hundredths;
        att_server_notify(phone, temperature, (uint8_t *)&told, sizeof(told));
        printf("%d.%02d C\n", told / 100, told % 100);
        break;
    }
}

int main(void) {
    stdio_init_all();
    adc_init();
    adc_gpio_init(SENSOR);
    adc_select_input(0);
    if (cyw43_arch_init()) return 1;

    l2cap_init();
    sm_init();
    att_db_util_init();
    att_db_util_add_service_uuid16(ORG_BLUETOOTH_SERVICE_ENVIRONMENTAL_SENSING);
    temperature = att_db_util_add_characteristic_uuid16(ORG_BLUETOOTH_CHARACTERISTIC_TEMPERATURE,
        ATT_PROPERTY_READ | ATT_PROPERTY_NOTIFY | ATT_PROPERTY_DYNAMIC, ATT_SECURITY_NONE, ATT_SECURITY_NONE, NULL, 0);
    att_server_init(att_db_util_get_address(), on_read, on_write);
    att_server_register_packet_handler(on_event);
    events.callback = on_event;
    hci_add_event_handler(&events);
    timer.process = measure;
    measure(&timer);
    hci_power_control(HCI_POWER_ON);

    while (true) sleep_ms(1000);
}
