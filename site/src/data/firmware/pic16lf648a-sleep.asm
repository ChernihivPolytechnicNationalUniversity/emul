        #include <p16f648a.inc>
        __CONFIG 0x3F38
        org 0

        movlw   0x07
        movwf   CMCON           ; Disable the comparators
        clrf    PORTA
        clrf    PORTB
        banksel TRISA
        clrf    TRISA           ; Park spare outputs low
        clrf    TRISB
        banksel PORTA
idle    sleep
        nop                     ; Resume here after a watchdog wake
        goto    idle
        end
