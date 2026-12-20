#include "stm32f7xx.h"

// A seven-bit address. On the wire a write adds a low bit of zero.
enum { ADDRESS = 0x3C };

static int send(const unsigned char *data, unsigned count)
{
    I2C1->ICR = I2C_ICR_NACKCF | I2C_ICR_STOPCF;
    I2C1->CR2 = (ADDRESS << 1) | (count << 16) | I2C_CR2_AUTOEND | I2C_CR2_START;
    for (unsigned i = 0; i < count; ++i) {
        while (!(I2C1->ISR & I2C_ISR_TXIS)) {
            if (I2C1->ISR & I2C_ISR_NACKF) return 0;
        }
        I2C1->TXDR = data[i];
    }
    while (!(I2C1->ISR & I2C_ISR_STOPF)) {}
    return !(I2C1->ISR & I2C_ISR_NACKF);
}

static int draw(void)
{
    // Commands start with 0x00. Use page addressing and the charge pump.
    const unsigned char setup[] = {
        0x00, 0xAE, 0xA8, 63, 0xDA, 0x12, 0x8D, 0x14,
        0x20, 2, 0xA1, 0xC8, 0xA4, 0xA6, 0xAF
    };
    if (!send(setup, sizeof setup)) return 0;

    // One page holds eight rows. Each data byte draws a vertical strip.
    for (unsigned page = 0; page < 8; ++page) {
        const unsigned char cursor[] = {0x00, 0xB0 + page, 0x00, 0x10};
        if (!send(cursor, sizeof cursor)) return 0;
        unsigned char data[129];
        data[0] = 0x40;
        for (unsigned x = 0; x < 128; ++x) {
            const unsigned bar = x / 16;
            const int inside = (x % 16 >= 2) && (x % 16 < 14);
            data[1 + x] = (inside && page + bar >= 7) ? 0xff : 0;
        }
        if (!send(data, sizeof data)) return 0;
    }
    return 1;
}

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN;
    RCC->APB1ENR |= RCC_APB1ENR_I2C1EN;
    (void)RCC->APB1ENR;

    // PB6 and PB7 drive LED1 and LED2. PB8 and PB9 use I2C1 on P4.
    GPIOB->OTYPER |= (1u << 8) | (1u << 9);
    GPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xffu) | 0x44u;
    GPIOB->MODER = (GPIOB->MODER & ~(0xffu << 12)) | (0xa5u << 12);
    I2C1->TIMINGR = 0x30420f13u;  // 16 MHz peripheral clock.
    I2C1->CR1 = I2C_CR1_PE;

    // Let the display finish its power-on reset before the first transfer.
    SysTick_Config(16000000u / 50u);
    __WFI();
    SysTick->CTRL = 0;
    GPIOB->BSRR = draw() ? (1u << 6) : (1u << 7);
    for (;;) {
        __WFI();
    }
}
