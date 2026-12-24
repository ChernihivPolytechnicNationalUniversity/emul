#include <avr/io.h>

static uint16_t read_channel(uint8_t channel)
{
    ADMUX = _BV(REFS0) | channel;      // Reference is the Nano's 5V rail
    ADCSRA |= _BV(ADSC);
    while (ADCSRA & _BV(ADSC)) { }
    return ADC;
}

int main(void)
{
    DDRB = _BV(DDB5);                  // Onboard LED L
    ADCSRA = _BV(ADEN) | _BV(ADPS2) | _BV(ADPS1) | _BV(ADPS0);
    for (;;) {
        uint16_t fixed = read_channel(6);  // A6 on the 3V3 pin
        uint16_t knob = read_channel(7);   // A7 on the wiper
        PORTB = knob > fixed ? _BV(PB5) : 0;
    }
}
