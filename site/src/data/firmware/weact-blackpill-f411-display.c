#include "stm32f4xx.h"

#define OLED_ADDRESS 0x3C
static uint8_t frame[128 * 4] = {0};

static int write_bytes(uint8_t control, const uint8_t *bytes, unsigned length)
{
    while (I2C1->SR2 & I2C_SR2_BUSY) {}
    I2C1->CR1 |= I2C_CR1_START;
    while (!(I2C1->SR1 & I2C_SR1_SB)) {}
    I2C1->DR = OLED_ADDRESS << 1;    // The write bit is zero.
    while (!(I2C1->SR1 & I2C_SR1_ADDR)) {
        if (I2C1->SR1 & I2C_SR1_AF) {
            I2C1->CR1 |= I2C_CR1_STOP;
            I2C1->SR1 &= ~I2C_SR1_AF;
            return 0;
        }
    }
    (void)I2C1->SR2;
    I2C1->DR = control;
    for (unsigned i = 0; i < length; ++i) {
        while (!(I2C1->SR1 & I2C_SR1_TXE)) {}
        I2C1->DR = bytes[i];
    }
    while (!(I2C1->SR1 & I2C_SR1_BTF)) {}
    I2C1->CR1 |= I2C_CR1_STOP;
    return 1;
}

// Each five-column glyph expands to 20 by 28 pixels on the 128 by 32 panel.
static void glyph(unsigned left, const uint8_t columns[5])
{
    for (unsigned x = 0; x < 20; ++x) {
        for (unsigned y = 0; y < 28; ++y) {
            if (columns[x / 4] & (1u << (y / 4))) {
                unsigned row = 2 + y;
                frame[(row / 8) * 128 + left + x] |= 1u << (row % 8);
            }
        }
    }
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN | RCC_AHB1ENR_GPIOCEN;
    RCC->APB1ENR |= RCC_APB1ENR_I2C1EN;
    (void)RCC->APB1ENR;
    GPIOC->BSRR = 1u << 13;
    GPIOC->MODER |= 1u << 26;
    // I2C1 on B6 and B7. The module provides both pull-ups.
    GPIOB->OTYPER |= (1u << 6) | (1u << 7);
    GPIOB->AFR[0] |= 0x44u << 24;
    GPIOB->MODER |= 0xAu << 12;
    I2C1->CR2 = 16;   // APB1 at 16 MHz
    I2C1->CCR = 80;   // Standard mode, 100 kHz
    I2C1->TRISE = 17;
    I2C1->CR1 = I2C_CR1_PE;

    static const uint8_t zero[] = {0x3E,0x41,0x41,0x41,0x3E};
    static const uint8_t x[] = {0x44,0x28,0x10,0x28,0x44};
    static const uint8_t three[] = {0x22,0x41,0x49,0x49,0x36};
    static const uint8_t c[] = {0x3E,0x41,0x41,0x41,0x22};
    static const uint8_t d[] = {0x7F,0x41,0x41,0x22,0x1C};
    glyph(12, zero);
    glyph(40, x);
    glyph(68, three);
    glyph(96, OLED_ADDRESS == 0x3C ? c : d);

    // Wait for power-on reset, then send a command stream and four pages.
    for (volatile unsigned delay = 0; delay < 18000; ++delay) {}
    static const uint8_t init[] = {
        0xAE,0xD5,0x80,0xA8,0x1F,0xD3,0,0x40,0x8D,0x14,
        0x20,0,0xA1,0xC8,0xDA,0x02,0x81,0xCF,0xD9,0xF1,
        0xDB,0x40,0xA4,0xA6,0x2E,0x21,0,127,0x22,0,3,0xAF
    };
    if (!write_bytes(0x00, init, sizeof init) ||
        !write_bytes(0x40, frame, sizeof frame))
        GPIOC->BSRR = 1u << 29;  // C13 on means no address acknowledgement.
    for (;;) __WFI();
}
