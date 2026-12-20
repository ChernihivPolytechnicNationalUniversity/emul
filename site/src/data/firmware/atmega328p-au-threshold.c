#include <avr/io.h>

int main(void)
{
    DDRB = _BV(DDB5);
    ADMUX = _BV(REFS0) | 6;                  // AVCC reference, ADC6
    ADCSRA = _BV(ADEN) | _BV(ADPS1) | _BV(ADPS0); // Divide by 8

    for (;;) {
        ADCSRA |= _BV(ADSC);                 // Start one conversion.
        while (ADCSRA & _BV(ADSC)) { }
        uint16_t sample = ADC;               // Read ADCL, then ADCH.
        PORTB = sample >= 512 ? _BV(PB5) : 0;
    }
}
