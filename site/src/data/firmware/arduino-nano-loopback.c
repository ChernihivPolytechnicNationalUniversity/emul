#include <avr/io.h>
#include <util/delay.h>

static uint8_t transfer(uint8_t value)
{
    SPDR = value;
    while (!(SPSR & _BV(SPIF))) { }
    return SPDR;
}

int main(void)
{
    PORTB = _BV(PB2) | _BV(PB4);      // D10 high, D12 input pull-up
    DDRB = _BV(DDB2) | _BV(DDB3) | _BV(DDB5);  // SS, MOSI, SCK
    DDRD = _BV(DDD6);                  // D6 lights the external LED
    SPCR = _BV(SPE) | _BV(MSTR) | _BV(SPR1) | _BV(SPR0);

    for (;;) {
        uint8_t response = transfer(0xA5);
        PORTD = response == 0xA5 ? _BV(PD6) : 0;
        _delay_ms(20);
    }
}
