#include <avr/io.h>

int main(void)
{
    DDRB = _BV(DDB1);           // Route OC1A to PB1.
    OCR1A = 31249;              // Counts 0 through 31249
    TCCR1A = _BV(COM1A0);       // Toggle on each compare match.
    TCCR1B = _BV(WGM12) | _BV(CS11); // CTC mode, divide by 8

    for (;;) {
        // Timer1 runs in hardware.
    }
}
