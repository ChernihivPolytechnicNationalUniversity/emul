#ifndef MAIN_H
#define MAIN_H
#ifdef STM32F429xx
#include "stm32f4xx_hal.h"
#else
#include "stm32f7xx_hal.h"
#endif
void Error_Handler(void);
#endif
