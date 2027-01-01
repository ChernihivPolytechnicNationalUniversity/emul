#include <stdbool.h>
#include <stdio.h>
#include "FreeRTOS.h"
#include "task.h"
#include "bflb_gpio.h"
#include "bflb_irq.h"
#include "bl616.h"
#include "lmac154.h"

#define ROLE GPIO_PIN_11
#define BUTTON GPIO_PIN_2
#define LAMP GPIO_PIN_27
#define NO_ANSWER GPIO_PIN_28
#define NETWORK 0x1234
#define CHANNEL LMAC154_CHANNEL_15

static struct bflb_device_s *gpio;
static volatile int heard = -1;
static volatile int answered = -1;
static volatile int level;

void vApplicationTickHook(void)
{
    lmac154_monitor(10000);
}

void lmac154_txDoneEvent(lmac154_tx_status_t status)
{
    if (status != LMAC154_TX_STATUS_TX_FINISHED) answered = 0;
}

void lmac154_ackEvent(uint8_t received, uint8_t pending, uint8_t number)
{
    answered = received;
}

void lmac154_rxDoneEvent(uint8_t *frame, uint8_t length, uint32_t broken)
{
    if (broken || length < 12) return;
    level = lmac154_getRSSI();
    heard = frame[9];
}

static void light(uint8_t pin, bool on)
{
    if (on) bflb_gpio_reset(gpio, pin);
    else bflb_gpio_set(gpio, pin);
}

static void lamp(void *unused)
{
    static uint8_t frame[10] __attribute__((aligned(4))) = { 0x61, 0x88, 0, NETWORK & 0xff, NETWORK >> 8 };
    uint8_t own = bflb_gpio_read(gpio, ROLE) ? 1 : 2;
    bool pressed = false, on = false;
    lmac154_init();
    lmac154_enableCoex();
    lmac154_setTxPower(LMAC154_TX_POWER_10dBm);
    lmac154_setChannel(CHANNEL);
    lmac154_setPanId(NETWORK);
    lmac154_setShortAddr(own);
    lmac154_enableFrameTypeFiltering(LMAC154_FRAME_TYPE_DATA | LMAC154_FRAME_TYPE_ACK);
    bflb_irq_attach(M154_INT_IRQn, (irq_callback)lmac154_getInterruptHandler(), NULL);
    bflb_irq_enable(M154_INT_IRQn);
    lmac154_enableRx();
    frame[5] = 3 - own;
    frame[7] = own;
    printf("Board %d on channel %d\r\n", own, 11 + lmac154_getChannel());
    for (;;) {
        bool now = bflb_gpio_read(gpio, BUTTON);
        if (now && !pressed) {
            on = !on;
            frame[2]++;
            frame[9] = on;
            lmac154_triggerTx(frame, sizeof(frame), 1);
        }
        pressed = now;
        if (heard >= 0) {
            light(LAMP, heard);
            printf("Lamp %s, %d dBm\r\n", heard ? "on" : "off", level);
            heard = -1;
        }
        if (answered >= 0) {
            light(NO_ANSWER, !answered);
            printf(answered ? "Delivered\r\n" : "No answer\r\n");
            answered = -1;
        }
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}

int main(void)
{
    gpio = bflb_device_get_by_name("gpio");
    bflb_gpio_init(gpio, ROLE, GPIO_INPUT | GPIO_PULLUP | GPIO_SMT_EN);
    bflb_gpio_init(gpio, BUTTON, GPIO_INPUT | GPIO_SMT_EN);
    bflb_gpio_init(gpio, LAMP, GPIO_OUTPUT | GPIO_SMT_EN | GPIO_DRV_0);
    bflb_gpio_init(gpio, NO_ANSWER, GPIO_OUTPUT | GPIO_SMT_EN | GPIO_DRV_0);
    light(LAMP, false);
    light(NO_ANSWER, false);
    return xTaskCreate(lamp, "lamp", 1024, NULL, 5, NULL) != pdPASS;
}
