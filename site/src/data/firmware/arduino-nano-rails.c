#include <avr/io.h>

// A larger reading of the internal bandgap means a lower supply voltage.
int main(void)
{
    DDRB = _BV(DDB5);                        // D13 drives L
    ADMUX = _BV(REFS0) | 14;                 // AVCC reference, 1.1 V bandgap input
    ADCSRA = _BV(ADEN) | _BV(ADPS2) | _BV(ADPS1) | _BV(ADPS0);
    for (;;) {
        ADCSRA |= _BV(ADSC);
        while (ADCSRA & _BV(ADSC)) { }
        PORTB = ADC >= 232 ? _BV(PB5) : 0;   // Threshold for this simulated Nano
    }
}
