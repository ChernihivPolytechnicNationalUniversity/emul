#include <stdio.h>
#include <string.h>
#include "FreeRTOS.h"
#include "task.h"
#include "bflb_gpio.h"
#include "bflb_irq.h"
#include "bflb_mtimer.h"
#include "bl616.h"
#include "lmac154.h"
#include "lmac154_fpt.h"
#include "zb_timer.h"
#include "openthread_port.h"
#include "openthread/cli.h"
#include "openthread/coap.h"
#include "openthread/dataset.h"
#include "openthread/ip6.h"
#include "openthread/thread.h"

#define LED GPIO_PIN_17
#define LAMP GPIO_PIN_27
#define BUTTON GPIO_PIN_11
#define BOOT GPIO_PIN_2

static const uint8_t NETWORK[] = {
    0x0e, 8, 0, 0, 0, 0, 0, 1, 0, 0,
    0x00, 3, 0, 0, 15,
    0x35, 6, 0, 4, 0, 0x1f, 0xff, 0xe0,
    0x02, 8, 0xde, 0xad, 0x00, 0xbe, 0xef, 0x00, 0xca, 0xfe,
    0x07, 8, 0xfd, 0xde, 0xad, 0x00, 0xbe, 0xef, 0x00, 0x00,
    0x05, 16, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff,
    0x03, 4, 'e', 'm', 'u', 'l',
    0x01, 2, 0x12, 0x34,
};

static struct bflb_device_s *gpio;
static bool lit;

static void light(bool on)
{
    lit = on;
    if (on) {
        bflb_gpio_set(gpio, LED);
        bflb_gpio_reset(gpio, LAMP);
    } else {
        bflb_gpio_reset(gpio, LED);
        bflb_gpio_set(gpio, LAMP);
    }
}

static void on_light(void *context, otMessage *message, const otMessageInfo *from)
{
    char said = 0;
    if (otCoapMessageGetCode(message) != OT_COAP_CODE_PUT) return;
    otMessageRead(message, otMessageGetOffset(message), &said, 1);
    if (said != '0' && said != '1') return;
    light(said == '1');
    printf("Lamp %s\r\n", lit ? "on" : "off");
    if (otCoapMessageGetType(message) != OT_COAP_TYPE_CONFIRMABLE) return;
    otMessage *answer = otCoapNewMessage(context, NULL);
    otCoapMessageInitResponse(answer, message, OT_COAP_TYPE_ACKNOWLEDGMENT, OT_COAP_CODE_CHANGED);
    if (otCoapSendResponse(context, answer, from) != OT_ERROR_NONE) otMessageFree(answer);
}

static otCoapResource lamp = { .mUriPath = "light", .mHandler = on_light };

static void tell_all(bool on)
{
    otInstance *thread = otrGetInstance();
    otMessageInfo to = { .mPeerPort = OT_DEFAULT_COAP_PORT };
    otIp6AddressFromString("ff03::1", &to.mPeerAddr);
    otMessage *message = otCoapNewMessage(thread, NULL);
    otCoapMessageInit(message, OT_COAP_TYPE_NON_CONFIRMABLE, OT_COAP_CODE_PUT);
    otCoapMessageAppendUriPathOptions(message, "light");
    otCoapMessageSetPayloadMarker(message);
    otMessageAppend(message, on ? "1" : "0", 1);
    if (otCoapSendRequest(thread, message, &to, NULL, NULL) != OT_ERROR_NONE) otMessageFree(message);
}

static void on_change(otChangedFlags what, void *thread)
{
    if (what & OT_CHANGED_THREAD_ROLE) printf("Thread: %s\r\n", otThreadDeviceRoleToString(otThreadGetDeviceRole(thread)));
    if (what & OT_CHANGED_THREAD_CHILD_ADDED) printf("A device joined\r\n");
    if (what & OT_CHANGED_THREAD_CHILD_REMOVED) printf("A device left\r\n");
}

void otrInitUser(otInstance *thread)
{
    otOperationalDatasetTlvs network = { .mLength = sizeof(NETWORK) };
    memcpy(network.mTlvs, NETWORK, sizeof(NETWORK));
    otAppCliInit(thread);
    otDatasetSetActiveTlvs(thread, &network);
    otSetStateChangedCallback(thread, on_change, thread);
    otIp6SetEnabled(thread, true);
    otThreadSetEnabled(thread, true);
    otCoapStart(thread, OT_DEFAULT_COAP_PORT);
    lamp.mContext = thread;
    otCoapAddResource(thread, &lamp);
}

void vApplicationTickHook(void)
{
    lmac154_monitor(10000);
}

static void radio_init(void)
{
    lmac154_init();
    lmac154_enableCoex();
    lmac154_setStd2015Extra(true);
    lmac154_setTxRetry(0);
    lmac154_fptClear();
    lmac154_setRxStateWhenIdle(true);
    lmac154_setFramePendingMode(LMAC154_FPT_ANY);
    zb_timer_cfg(bflb_mtimer_get_time_us() >> LMAC154_US_PER_SYMBOL_BITS);
    lmac154_disableRx();
    bflb_irq_attach(M154_INT_IRQn, (irq_callback)lmac154_getInterruptCallback(), NULL);
    bflb_irq_enable(M154_INT_IRQn);
}

static void button(void *unused)
{
    bool pressed = false;
    radio_init();
    otrStart();
    for (;;) {
        bool now = !bflb_gpio_read(gpio, BUTTON) || bflb_gpio_read(gpio, BOOT);
        if (now && !pressed) {
            otrLock();
            light(!lit);
            tell_all(lit);
            otrUnlock();
        }
        pressed = now;
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}

int main(void)
{
    gpio = bflb_device_get_by_name("gpio");
    bflb_gpio_init(gpio, LED, GPIO_OUTPUT | GPIO_FLOAT | GPIO_DRV_1);
    bflb_gpio_init(gpio, LAMP, GPIO_OUTPUT | GPIO_FLOAT | GPIO_DRV_0);
    bflb_gpio_init(gpio, BUTTON, GPIO_INPUT | GPIO_PULLUP | GPIO_SMT_EN);
    bflb_gpio_init(gpio, BOOT, GPIO_INPUT | GPIO_FLOAT | GPIO_SMT_EN);
    light(false);
    ot_uart_init(bflb_device_get_by_name("uart0"));
    return xTaskCreate(button, "button", 1024, NULL, 15, NULL) != pdPASS;
}
