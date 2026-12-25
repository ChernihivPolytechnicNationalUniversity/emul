#include <avr/io.h>
#include <avr/sleep.h>

// Set to 0 for the same waveform with an active CPU.
#define USE_IDLE 1

int main(void)
{
    DDRB = _BV(DDB1);
    OCR1A = 31249;
    TCCR1A = _BV(COM1A0);
    TCCR1B = _BV(WGM12) | _BV(CS11);

#if USE_IDLE
    set_sleep_mode(SLEEP_MODE_IDLE);
    sleep_enable();
    sleep_cpu();    // Timer1 keeps toggling OC1A while the CPU sleeps.
#endif

    for (;;) {
    }
}
