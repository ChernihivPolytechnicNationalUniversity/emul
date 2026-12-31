#pragma once

#include <stdint.h>

extern const uint32_t rawEcho;
void transmit(uint16_t word);
void resetLine(void);
void typeByte(uint8_t byte);
