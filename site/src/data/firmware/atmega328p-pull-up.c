#include <avr/io.h>

int main(void)
{
    DDRB = _BV(DDB5);     // PB5 drives the red LED.
    DDRC = 0;             // PC0 stays an input.
    PORTC = _BV(PC0);     // Enable its internal pull-up.

    for (;;) {
        if (PINC & _BV(PC0))
            PORTB = 0;        // Open switch
        else
            PORTB = _BV(PB5); // Closed switch pulls PC0 low.
    }
}
