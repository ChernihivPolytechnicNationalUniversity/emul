#include "stm32f4xx_hal.h"
#include <string.h>

// EXT1 pin 13 = PB6 (SCL), pin 15 = PB7 (SDA).
// The module supplies the two pull-ups. The HAL takes the shifted address.
#define OLED_ADDRESS (0x3CU << 1)
static I2C_HandleTypeDef bus;
static uint8_t frame[1 + 128 * 8];  // Control byte, then eight pages

// Each digit uses five rows of three pixels. The final glyph is H.
static const uint8_t glyph[11][5] = {
    {7,5,5,5,7}, {2,6,2,2,7}, {7,1,7,4,7}, {7,1,7,1,7}, {5,5,7,1,1},
    {7,4,7,1,7}, {7,4,7,5,7}, {7,1,2,2,2}, {7,5,7,5,7}, {7,5,7,1,7},
    {5,5,7,5,5}
};

static void draw(unsigned symbol, unsigned x, unsigned y, unsigned scale)
{
    for (unsigned row = 0; row < 5 * scale; ++row) {
        unsigned py = y + row;
        for (unsigned col = 0; col < 3 * scale; ++col) {
            if (glyph[symbol][row / scale] & (4U >> (col / scale)))
                frame[1 + (py / 8) * 128 + x + col] |= 1U << (py % 8);
        }
    }
}

static void send(uint8_t *bytes, uint16_t length)
{
    if (HAL_I2C_Master_Transmit(&bus, OLED_ADDRESS, bytes, length, 200) != HAL_OK) {
        GPIOC->BSRR = GPIO_BSRR_BR12;  // STAT signals a bus error
        for (;;) { __WFI(); }
    }
}

static void show(unsigned count)
{
    memset(frame, 0, sizeof frame);
    frame[0] = 0x40;                   // Pixel data, horizontal addressing
    draw(10, 41, 4, 3);                // H405
    draw(4, 53, 4, 3);
    draw(0, 65, 4, 3);
    draw(5, 77, 4, 3);
    draw(count / 10, 39, 25, 7);
    draw(count % 10, 68, 25, 7);
    send(frame, sizeof frame);
}

int main(void)
{
    HAL_Init();
    __HAL_RCC_GPIOA_CLK_ENABLE();
    __HAL_RCC_GPIOB_CLK_ENABLE();
    __HAL_RCC_GPIOC_CLK_ENABLE();
    __HAL_RCC_I2C1_CLK_ENABLE();
    GPIOC->BSRR = GPIO_BSRR_BS12;
    GPIOC->MODER |= GPIO_MODER_MODER12_0;

    GPIO_InitTypeDef pins = {0};
    pins.Pin = GPIO_PIN_6 | GPIO_PIN_7;
    pins.Mode = GPIO_MODE_AF_OD;
    pins.Alternate = GPIO_AF4_I2C1;
    pins.Speed = GPIO_SPEED_FREQ_HIGH;
    HAL_GPIO_Init(GPIOB, &pins);
    bus.Instance = I2C1;
    bus.Init.ClockSpeed = 400000;
    bus.Init.DutyCycle = I2C_DUTYCYCLE_2;
    bus.Init.AddressingMode = I2C_ADDRESSINGMODE_7BIT;
    HAL_I2C_Init(&bus);

    HAL_Delay(20);
    uint8_t init[] = {
        0x00, 0xAE, 0xA8, 63, 0xDA, 0x12,  // Commands, display off, 64 rows
        0x8D, 0x14, 0xA1, 0xC8,             // Charge pump and orientation
        0x20, 0, 0x21, 0, 127, 0x22, 0, 7,  // Full 128 by 64 window
        0x81, 0xCF, 0xA4, 0xA6, 0xAF       // Contrast, RAM, normal, display on
    };
    send(init, sizeof init);

    unsigned count = 0;
    show(count);
    for (;;) {
        while (GPIOA->IDR & GPIO_PIN_0) { __WFI(); }
        HAL_Delay(20);
        if (GPIOA->IDR & GPIO_PIN_0) continue;
        count = (count + 1) % 100;
        show(count);
        while (!(GPIOA->IDR & GPIO_PIN_0)) { __WFI(); }  // Wait for release
        HAL_Delay(20);
    }
}
