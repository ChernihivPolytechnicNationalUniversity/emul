#include <avr/io.h>

int main(void)
{
    DDRD = _BV(DDD6);                       // OC0A on PD6
    TCCR0A = _BV(COM0A1) | _BV(WGM01) | _BV(WGM00);
    TCCR0B = _BV(CS01);                     // Fast PWM, divide by 8

    ADMUX = _BV(REFS0) | 7;                 // AVCC reference, ADC7
    ADCSRA = _BV(ADEN) | _BV(ADPS1) | _BV(ADPS0);
    for (;;) {
        ADCSRA |= _BV(ADSC);
        while (ADCSRA & _BV(ADSC)) { }
        OCR0A = ADC >> 2;                   // Keep the upper eight bits.
    }
}
