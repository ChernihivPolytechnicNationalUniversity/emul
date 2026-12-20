#include "stm32f4xx.h"

#define LED (1u << 6) // PB6

static void setup(void)
{
    RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIOBEN;
    RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
    (void)RCC->APB2ENR;

    GPIOA->MODER |= 3u;            // PA0 analog input
    GPIOB->MODER |= 1u << (2 * 6); // PB6 push-pull output
    ADC1->SQR3 = 0;                // one conversion on channel 0
    ADC1->SMPR2 = 7u;              // sample for 480 ADC clock cycles
    ADC1->CR2 = ADC_CR2_ADON;      // 12 bits, right-aligned
    SysTick_Config(16000u);        // 1 ms at the 16 MHz reset clock
}

static unsigned read_pa0(void)
{
    ADC1->CR2 |= ADC_CR2_SWSTART;
    while ((ADC1->SR & ADC_SR_EOC) == 0u) {}
    return ADC1->DR;
}

#define TURN_ON  2457u // 60% of full scale
#define TURN_OFF 1638u // 40% of full scale

int main(void)
{
    setup();
    unsigned lit = 1; // start on so the initial state is visible
    for (;;) {
        __WFI();
        unsigned code = read_pa0();
        if (code >= TURN_ON)
            lit = 1;
        else if (code <= TURN_OFF)
            lit = 0;
        // Between the two thresholds, keep the previous state.
        GPIOB->BSRR = lit ? LED : (LED << 16);
    }
}
