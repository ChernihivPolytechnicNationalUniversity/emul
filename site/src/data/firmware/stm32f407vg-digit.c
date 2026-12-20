#include "stm32f4xx.h"

int main(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIODEN;
    (void)RCC->AHB1ENR;

    // Select output mode (01) for PD8 through PD14.
    for (unsigned pin = 8; pin <= 14; ++pin) {
        GPIOD->MODER |= 1u << (2 * pin);
    }

    // Bits 0 to 6 drive a through g. Try 0x4F for a three.
    const unsigned pattern = 0x6D;
    GPIOD->BSRR = pattern << 8;

    for (;;) {
        __WFI();
    }
}
